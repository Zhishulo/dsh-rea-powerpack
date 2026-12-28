// dsh-rea-powerpack — DSH compatibility audit.
//
// DSH 0.2.2 introduced a profile preflight (dsh-app-boot): a Loader row whose
// plugin manifest declares an 'engines.dsh' range, or '@deepseek-ai/dsh*' peer
// dependencies, that the running runtime does not satisfy is disabled
// silently. The row stops loading, so the MCP server behind it never starts and
// every mcp__rea__* tool disappears while the plugin itself still loads fine.
//
// This module reproduces the host's rule set (evaluatePluginCompatibility in
// @deepseek-ai/dsh-app-boot) closely enough to explain such an outage in the UI
// and in the diagnostic report: which dependency is incompatible, which range
// it demands, and the exact command that upgrades it.
//
// Pure ESM, no third-party dependencies. The plugin is resolved from the user's
// profile, where 'semver' is not guaranteed to be resolvable, so the subset the
// preflight needs is implemented here: exact, caret, tilde, x-ranges, comparators,
// hyphen ranges, '||' alternatives, and prerelease comparison.

import { readFileSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Version of the audit payload; bump when the response shape changes. */
export const COMPAT_VERSION = 1

const VERSION_RE = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

/**
 * Parse a semantic version. Missing minor/patch components default to 0 so that
 * range bodies such as '<25' or '0.2' compare correctly; build metadata is
 * dropped (it never participates in precedence).
 */
export function parseVersion(text) {
  if (typeof text !== 'string') return null
  const raw = text.trim().replace(/^[v=]\s*/, '')
  const match = VERSION_RE.exec(raw)
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2] || 0)
  const patch = Number(match[3] || 0)
  const prereleaseText = match[4] || ''
  const prerelease = prereleaseText
    ? prereleaseText.split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : []
  return {
    major: major,
    minor: minor,
    patch: patch,
    prerelease: prerelease,
    text: major + '.' + minor + '.' + patch + (prereleaseText ? '-' + prereleaseText : ''),
    raw: raw,
  }
}

export function formatVersion(version) {
  if (typeof version === 'string') return version
  if (!version || typeof version.major !== 'number') return null
  const core = version.major + '.' + (version.minor || 0) + '.' + (version.patch || 0)
  return version.prerelease && version.prerelease.length > 0 ? core + '-' + version.prerelease.join('.') : core
}

function compareIdentifiers(left, right) {
  const leftNumeric = typeof left === 'number'
  const rightNumeric = typeof right === 'number'
  if (leftNumeric && rightNumeric) return left < right ? -1 : left > right ? 1 : 0
  if (leftNumeric) return -1
  if (rightNumeric) return 1
  return left < right ? -1 : left > right ? 1 : 0
}

function comparePrerelease(left, right) {
  if (left.length === 0 && right.length === 0) return 0
  if (left.length === 0) return 1
  if (right.length === 0) return -1
  const count = Math.max(left.length, right.length)
  for (let index = 0; index < count; index += 1) {
    if (index >= left.length) return -1
    if (index >= right.length) return 1
    const order = compareIdentifiers(left[index], right[index])
    if (order !== 0) return order
  }
  return 0
}

/** Semver precedence: -1, 0 or 1. Accepts parsed versions or version strings. */
export function compareVersions(left, right) {
  const a = typeof left === 'string' ? parseVersion(left) : left
  const b = typeof right === 'string' ? parseVersion(right) : right
  if (!a || !b) throw new TypeError('compareVersions needs two valid semantic versions')
  if (a.major !== b.major) return a.major < b.major ? -1 : 1
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1
  return comparePrerelease(a.prerelease, b.prerelease)
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Read one property from a host context, or undefined.
 *
 * A Cordis context is a proxy that THROWS on services it did not declare as
 * injected ('cannot get property "profileDir" without inject'), so a plain
 * `ctx.profileDir` crashed version detection on every real host while working
 * in tests that pass plain objects. Every host-context read goes through here.
 */
function readContext(ctx, key) {
  try {
    return ctx !== null && typeof ctx === 'object' ? ctx[key] : undefined
  } catch {
    return undefined
  }
}

const PARTIAL_RE = /^[v=]?\s*(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

function numericPart(text) {
  if (text === undefined) return null
  if (text === 'x' || text === 'X' || text === '*') return null
  return Number(text)
}

function parsePartial(text) {
  const match = PARTIAL_RE.exec(String(text).trim())
  if (!match) return null
  const major = numericPart(match[1])
  const minor = numericPart(match[2])
  const patch = numericPart(match[3])
  // '1.x.3' and friends: once a component is a wildcard every later one must be.
  if (major === null && minor !== null) return null
  if (minor === null && patch !== null) return null
  const prerelease = match[4]
    ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : []
  return {
    major: major,
    minor: minor,
    patch: patch,
    prerelease: prerelease,
    any: major === null,
    wildcard: minor === null || patch === null,
  }
}

function makeVersion(major, minor, patch, prerelease) {
  const version = {
    major: major,
    minor: minor,
    patch: patch,
    prerelease: prerelease || [],
  }
  version.text = formatVersion(version)
  return version
}

function lowerVersion(partial) {
  return makeVersion(partial.major || 0, partial.minor || 0, partial.patch || 0, partial.prerelease)
}

function nextBoundary(partial) {
  if (partial.major === null) return null
  if (partial.minor === null) return makeVersion(partial.major + 1, 0, 0, [])
  if (partial.patch === null) return makeVersion(partial.major, partial.minor + 1, 0, [])
  return makeVersion(partial.major, partial.minor, partial.patch + 1, [])
}

function caretUpper(partial) {
  if (partial.major === null) return null
  if (partial.major > 0) return makeVersion(partial.major + 1, 0, 0, [])
  if (partial.minor === null) return makeVersion(1, 0, 0, [])
  if (partial.minor > 0) return makeVersion(0, partial.minor + 1, 0, [])
  if (partial.patch === null) return makeVersion(0, 1, 0, [])
  return makeVersion(0, 0, partial.patch + 1, [])
}

function tildeUpper(partial) {
  if (partial.major === null) return null
  if (partial.minor === null) return makeVersion(partial.major + 1, 0, 0, [])
  return makeVersion(partial.major, partial.minor + 1, 0, [])
}

function comparator(op, version) {
  return { op: op, version: version }
}

function expandComparator(token) {
  const match = /^(>=|<=|>|<|=|\^|~)?\s*(.*)$/.exec(token)
  const op = match[1] || ''
  const body = match[2].trim()
  if (!body) return null
  const partial = parsePartial(body)
  if (!partial) return null
  if (partial.any) {
    // '*', 'x', and every comparison that accepts any version keep the whole set
    // unconstrained; the strict relational forms are invalid in semver.
    if (op === '' || op === '=' || op === '^' || op === '~' || op === '>=') return []
    return null
  }
  const lower = lowerVersion(partial)
  if (op === '^') {
    const upper = caretUpper(partial)
    return upper ? [comparator('>=', lower), comparator('<', upper)] : null
  }
  if (op === '~') {
    const upper = tildeUpper(partial)
    return upper ? [comparator('>=', lower), comparator('<', upper)] : null
  }
  if (op === '' || op === '=') {
    if (!partial.wildcard) return [comparator('=', lower)]
    const upper = nextBoundary(partial)
    return upper ? [comparator('>=', lower), comparator('<', upper)] : []
  }
  if (op === '>=') return [comparator('>=', lower)]
  if (op === '>') {
    if (!partial.wildcard) return [comparator('>', lower)]
    const upper = nextBoundary(partial)
    return upper ? [comparator('>=', upper)] : []
  }
  if (op === '<') return [comparator('<', lower)]
  if (op === '<=') {
    if (!partial.wildcard) return [comparator('<=', lower)]
    const upper = nextBoundary(partial)
    return upper ? [comparator('<', upper)] : []
  }
  return null
}

function parseHyphen(lowText, highText) {
  const low = parsePartial(lowText)
  const high = parsePartial(highText)
  if (!low || !high || low.any || high.any) return null
  const set = [comparator('>=', lowerVersion(low))]
  if (high.wildcard) {
    const upper = nextBoundary(high)
    if (!upper) return null
    set.push(comparator('<', upper))
  } else {
    set.push(comparator('<=', lowerVersion(high)))
  }
  return set
}

function parseComparatorSet(text) {
  const trimmed = text.trim()
  if (!trimmed) return []
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(trimmed)
  if (hyphen) return parseHyphen(hyphen[1], hyphen[2])
  const tokens = trimmed.split(/\s+/)
  const set = []
  for (let index = 0; index < tokens.length; index += 1) {
    let token = tokens[index]
    // Operators may be separated from their version ('>= 1.2.3').
    if (/^(>=|<=|>|<|=|\^|~)$/.test(token) && index + 1 < tokens.length) {
      token += tokens[index + 1]
      index += 1
    }
    const expanded = expandComparator(token)
    if (expanded === null) return null
    for (const entry of expanded) set.push(entry)
  }
  return set
}

/** Parse a range into an OR-list of AND-comparator sets, or null when invalid. */
export function parseRange(range) {
  if (typeof range !== 'string') return null
  const text = range.trim()
  if (!text) return null
  const sets = []
  for (const alternative of text.split('||')) {
    const set = parseComparatorSet(alternative)
    if (set === null) return null
    sets.push(set)
  }
  return sets
}

function testComparator(version, entry) {
  const order = compareVersions(version, entry.version)
  if (entry.op === '=') return order === 0
  if (entry.op === '>') return order > 0
  if (entry.op === '>=') return order >= 0
  if (entry.op === '<') return order < 0
  if (entry.op === '<=') return order <= 0
  return false
}

function satisfiesSet(version, set, includePrerelease) {
  // Standard semver excludes prereleases unless the same [major,minor,patch]
  // tuple is named with a prerelease in the range. DSH's preflight passes
  // includePrerelease: true, which lifts that rule; both are supported here.
  if (!includePrerelease && version.prerelease.length > 0) {
    const named = set.some((entry) => {
      const target = entry.version
      return (
        target.prerelease.length > 0 &&
        target.major === version.major &&
        target.minor === version.minor &&
        target.patch === version.patch
      )
    })
    if (!named) return false
  }
  return set.every((entry) => testComparator(version, entry))
}

/**
 * Whether a version satisfies a range. Invalid versions and invalid ranges are
 * unmet (false), which is what the host preflight does: semver.satisfies
 * swallows malformed ranges and the row stays denied.
 */
export function satisfies(version, range, options = {}) {
  const includePrerelease = options.includePrerelease !== false
  const parsed = typeof version === 'string' ? parseVersion(version) : version
  if (!parsed) return false
  const sets = parseRange(range)
  if (sets === null) return false
  return sets.some((set) => satisfiesSet(parsed, set, includePrerelease))
}

// ------------------------------------------------------ host compatibility --

const WORKSPACE_RANGES = new Set(['workspace:^', 'workspace:~', 'workspace:*'])

function requirementObject(value, label) {
  if (value === undefined) return {}
  if (!isObject(value)) throw new TypeError('plugin manifest ' + label + ' must be an object')
  return value
}

function runtimeVersionOf(runtimeVersion) {
  const parsed = typeof runtimeVersion === 'string' ? parseVersion(runtimeVersion) : null
  if (!parsed) throw new TypeError('runtime version must be a valid semantic version: ' + String(runtimeVersion))
  return parsed
}

/**
 * Reproduce dsh-app-boot's evaluatePluginCompatibility rule set.
 *
 * An own engines.dsh range decides alone (peerDependencies are then ignored);
 * otherwise every '@deepseek-ai/dsh' or '@deepseek-ai/dsh-*' peer must match,
 * with workspace:^ / workspace:~ / workspace:* meaning "the running runtime".
 * Prereleases take part in ranges, exactly like the host's
 * semver.satisfies(version, range, { includePrerelease: true }).
 *
 * Returns { name, version, runtimeVersion, ok, requirements }; requirements maps
 * every unmet requirement to its declared range and is empty when ok. The host
 * returns undefined when compatible; a stable object is easier to serialise and
 * to test, and the ok flag carries the same information.
 */
export function evaluateCompat(manifest, runtimeVersion) {
  const runtime = runtimeVersionOf(runtimeVersion)
  const fields = isObject(manifest) ? manifest : {}
  const requirements = unmetRequirements(fields, runtime)
  return {
    name: typeof fields.name === 'string' ? fields.name : null,
    version: typeof fields.version === 'string' ? fields.version : null,
    runtimeVersion: runtime.text,
    ok: Object.keys(requirements).length === 0,
    requirements: requirements,
  }
}

function unmetRequirements(fields, runtime) {
  if (Object.hasOwn(fields, 'engines')) {
    const engines = requirementObject(fields.engines, 'engines')
    if (Object.hasOwn(engines, 'dsh')) {
      const range = engines.dsh
      if (typeof range !== 'string') throw new TypeError('plugin manifest engines.dsh must be a string')
      return satisfies(runtime, range) ? {} : { 'engines.dsh': range }
    }
  }
  if (!Object.hasOwn(fields, 'peerDependencies')) return {}
  const peers = requirementObject(fields.peerDependencies, 'peerDependencies')
  const unmet = {}
  for (const peer of Object.keys(peers)) {
    const range = peers[peer]
    if (typeof range !== 'string') {
      throw new TypeError('plugin manifest peerDependencies[' + JSON.stringify(peer) + '] must be a string')
    }
    if (peer !== '@deepseek-ai/dsh' && !peer.startsWith('@deepseek-ai/dsh-')) continue
    if (WORKSPACE_RANGES.has(range)) continue
    if (!satisfies(runtime, range)) unmet[peer] = range
  }
  return unmet
}

// -------------------------------------------------------- profile auditing --

function stripBom(text) {
  return typeof text === 'string' && text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

async function readJsonFile(path) {
  try {
    return JSON.parse(stripBom(await readFile(path, 'utf8')))
  } catch {
    return null
  }
}

/** Package manifests live under node_modules; a missing one has no compat opinion. */
async function readPackageManifest(profileDir, name) {
  if (typeof name !== 'string' || name === '') return null
  const segments = name.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return null
  if (name.includes('\\')) return null
  const manifest = await readJsonFile(join(profileDir, 'node_modules', name, 'package.json'))
  return isObject(manifest) ? manifest : null
}

function npmrcStoreDir(text) {
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const match = /^store-dir\s*=\s*(.+)$/i.exec(line)
    if (match) return match[1].trim().replace(/^["']|["']$/g, '')
  }
  return null
}

/** Versioned store directories under a pnpm store base, newest layout first. */
async function storeLayouts(base) {
  let names = []
  try {
    names = (await readdir(base, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && /^v\d+$/.test(entry.name))
      .map((entry) => entry.name)
  } catch {
    return []
  }
  return names
    .sort((left, right) => Number(right.slice(1)) - Number(left.slice(1)))
    .map((name) => join(base, name))
}

/**
 * pnpm store used by the profile, when it can be determined without running
 * pnpm. A wrong --store-dir is worse than none (pnpm refuses to reuse a store
 * from another layout with ERR_PNPM_UNEXPECTED_STORE), so the explicit
 * configuration wins and the newest 'v*' layout is preferred over a hard-coded
 * list: pnpm keeps adding layouts (the dev machine already has v11).
 */
async function detectPnpmStore(profileDir) {
  for (const file of [join(profileDir, '.npmrc'), join(homedir(), '.npmrc')]) {
    let text = null
    try {
      text = await readFile(file, 'utf8')
    } catch {
      text = null
    }
    const fromFile = text ? npmrcStoreDir(text) : null
    if (fromFile) return fromFile
  }
  if (process.env.PNPM_STORE_DIR) return process.env.PNPM_STORE_DIR
  const base =
    process.platform === 'win32'
      ? join(process.env.LOCALAPPDATA || homedir(), 'pnpm', 'store')
      : join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'pnpm', 'store')
  const layouts = await storeLayouts(base)
  if (layouts.length > 0) return layouts[0]
  // Older pnpm builds kept the store directly at <base> without a v* layer.
  try {
    const info = await stat(base)
    if (info.isDirectory()) return base
  } catch {
    /* no store at all: omit the flag rather than guess */
  }
  return null
}

// Exact identities, validated the way dsh-app-boot validates an exemption: the
// package name must be an npm name, and the version must be an exact SemVer that
// is already in canonical form (no 'v' prefix, no '1.2' shorthand, no leading
// zeros, no range, no surrounding whitespace). Build metadata is allowed: the
// host compares against `${parsed.version}+${parsed.build.join('.')}`, so a build
// suffix survives, while anything semver would re-serialise differently does not.
const PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const EXACT_VERSION_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/

/**
 * Whether a string is an exact, canonical SemVer (with optional build metadata).
 *
 * The host rejects ranges, prefixes and shorthands for both the exemption key and
 * every runtime version it lists, so a looser check here would report a grant the
 * Loader ignores.
 */
export function isExactVersion(value) {
  if (typeof value !== 'string') return false
  const match = EXACT_VERSION_RE.exec(value)
  if (!match) return false
  // semver re-serialises numeric components through Number, so a component that
  // loses precision (> 2^53) can never compare equal either.
  for (const part of match.slice(1, 4)) {
    if (String(Number(part)) !== part) return false
  }
  return true
}

/**
 * Read the profile's compatibility permissions.
 *
 * DSH 0.2.2-rc.5 added `<profile>/compatibility.json`: exact `package@version` keys mapped to
 * the exact DSH runtimes on which the user explicitly accepted the risk (granted with
 * `dsh plugin allow-version`). The host still disables an incompatible row unless the
 * running runtime is listed there, so the audit reports both states instead of treating
 * every mismatch as an outage. A missing file authorizes nothing; a malformed one is
 * reported and ignored, exactly like the host does.
 *
 * The host never strips a BOM before JSON.parse, so a BOM-ed file is unreadable to it;
 * stripping one here would claim a grant the Loader never saw. `rewritable` mirrors the
 * host's own flag: false means a tool must not rewrite the file, because it holds content
 * the host rejected and only the user can repair it.
 */
export async function readVersionExemptions(profileDir) {
  const file = join(profileDir, 'compatibility.json')
  const result = { file: file, present: false, exemptions: {}, warnings: [], rewritable: true }
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (!error || error.code !== 'ENOENT') {
      result.warnings.push(file + ' cannot be read (' + String(error) + '); treating the profile as having no exemptions')
      result.rewritable = false
    }
    return result
  }
  result.present = true
  let value
  try {
    value = JSON.parse(text)
  } catch (error) {
    result.warnings.push(file + ' is not valid JSON (' + String(error) + '); treating the profile as having no exemptions')
    result.rewritable = false
    return result
  }
  if (!isObject(value)) {
    result.warnings.push(file + ' must map exact package@version keys to DSH version lists')
    result.rewritable = false
    return result
  }
  for (const key of Object.keys(value)) {
    const separator = key.lastIndexOf('@')
    if (separator <= 0 || !PACKAGE_NAME_RE.test(key.slice(0, separator)) || !isExactVersion(key.slice(separator + 1))) {
      result.warnings.push(file + ': ' + JSON.stringify(key) + ' is not an exact package@version key; the record is ignored')
      continue
    }
    const versions = value[key]
    if (!Array.isArray(versions) || !versions.every((version) => isExactVersion(version))) {
      result.warnings.push(file + ': ' + key + ' must contain a list of exact DSH versions; the record is ignored')
      continue
    }
    result.exemptions[key] = versions.slice()
  }
  result.rewritable = result.warnings.length === 0
  return result
}

/**
 * Official DSH packages track the host version. Independently versioned
 * packages do not: without verified release metadata we cannot offer a command.
 *
 * --config.auto-install-peers=false is required: the host provides the DSH peers,
 * and letting pnpm auto-install them tries to resolve an unpublished stable
 * @deepseek-ai/dsh@0.3.0 (No matching version found for @deepseek-ai/dsh@>=0.3.0 <0.4.0).
 */
function isHostPackage(name) {
  return name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')
}

function remedyCommand(name, runtime, storeDir) {
  if (!isHostPackage(name)) return null
  return (
    'pnpm add --save-exact --config.auto-install-peers=false ' +
    (storeDir ? '--store-dir "' + storeDir + '" ' : '') +
    name +
    '@' +
    runtime
  )
}

/**
 * Audit every profile dependency against the running runtime.
 *
 * Only packages whose manifest actually declares unmet DSH requirements can
 * produce an issue, including independently versioned third-party plugins. A package
 * that is listed but not installed is skipped: the Loader already explains that
 * case and guessing here would produce noise.
 */
export async function auditProfile(profileDir, runtimeVersion, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date()
  const parsedRuntime = typeof runtimeVersion === 'string' ? parseVersion(runtimeVersion) : null
  const result = {
    profileDir: profileDir,
    runtime: parsedRuntime ? parsedRuntime.text : null,
    ok: null,
    issues: [],
    checkedAt: now.toISOString(),
    dependencies: 0,
  }
  if (!parsedRuntime) return result
  const exemptions = await readVersionExemptions(profileDir)
  result.exemptions = {
    file: exemptions.file,
    present: exemptions.present,
    count: Object.keys(exemptions.exemptions).length,
    warnings: exemptions.warnings,
    // false: the file holds something the host rejected, so it must be repaired by
    // hand; rewriting it automatically would discard the user's own content.
    rewritable: exemptions.rewritable !== false,
  }
  result.exempted = 0
  const manifest = await readJsonFile(join(profileDir, 'package.json'))
  const dependencies = manifest && isObject(manifest.dependencies) ? manifest.dependencies : null
  if (!dependencies) {
    result.ok = true
    return result
  }
  const names = Object.keys(dependencies)
  result.dependencies = names.length
  const storeDir = await detectPnpmStore(profileDir)
  for (const name of names) {
    const dependency = await readPackageManifest(profileDir, name)
    if (!dependency) continue
    let evaluation
    try {
      evaluation = evaluateCompat(dependency, result.runtime)
    } catch {
      // A malformed manifest is the Loader's diagnosis, not a compatibility one.
      continue
    }
    if (evaluation.ok) continue
    const issueName = typeof dependency.name === 'string' ? dependency.name : name
    const issueVersion = typeof dependency.version === 'string' ? dependency.version : null
    const allowed = issueVersion === null ? null : exemptions.exemptions[issueName + '@' + issueVersion]
    result.issues.push({
      name: issueName,
      version: issueVersion,
      requirements: evaluation.requirements,
      // Do not infer a third-party (or aliased package) release from the host.
      remedy: name === issueName ? remedyCommand(name, result.runtime, storeDir) : null,
      // The host re-enables the row when compatibility.json names this exact
      // package@version and the running runtime; the upgrade is still advised.
      exempted: Array.isArray(allowed) && allowed.includes(result.runtime),
    })
  }
  result.exempted = result.issues.filter((issue) => issue.exempted === true).length
  result.ok = result.issues.every((issue) => issue.exempted === true)
  return result
}

// ------------------------------------------------------------- loader rows --

function safeGet(object, key) {
  try {
    return object === null || object === undefined ? undefined : object[key]
  } catch {
    return undefined
  }
}

/**
 * Normalise one Loader entry. Older hosts expose 'entry.disabled'; the newer
 * EntryTree keeps the flag on 'entry.options.disabled'. Row proxies can throw on
 * property access, so every read is guarded.
 */
function rowShape(entry) {
  const options = isObject(safeGet(entry, 'options')) ? safeGet(entry, 'options') : {}
  const name =
    typeof safeGet(options, 'name') === 'string'
      ? safeGet(options, 'name')
      : typeof safeGet(entry, 'name') === 'string'
        ? safeGet(entry, 'name')
        : null
  const id =
    typeof safeGet(entry, 'id') === 'string'
      ? safeGet(entry, 'id')
      : typeof safeGet(options, 'id') === 'string'
        ? safeGet(options, 'id')
        : null
  const version =
    typeof safeGet(options, 'version') === 'string'
      ? safeGet(options, 'version')
      : typeof safeGet(entry, 'version') === 'string'
        ? safeGet(entry, 'version')
        : null
  const disabled = safeGet(entry, 'disabled') === true || safeGet(options, 'disabled') === true
  return { id: id, name: name, version: version, disabled: disabled }
}

/**
 * Explain Loader rows with evidence of a manifest mismatch. A disabled flag
 * alone can come from a preset, platform selection or manual configuration;
 * it cannot establish a compatibility failure. The actual MCP row status is
 * reported independently by /state.mcp.
 */
export function auditRows(rows, options = {}) {
  const issues = Array.isArray(options.issues) ? options.issues : []
  const byName = new Map()
  for (const issue of issues) {
    if (isObject(issue) && typeof issue.name === 'string') byName.set(issue.name, issue)
  }
  let entries = []
  if (Array.isArray(rows)) {
    entries = rows
  } else if (rows && typeof rows[Symbol.iterator] === 'function') {
    try {
      entries = Array.from(rows)
    } catch {
      entries = []
    }
  }
  const out = []
  for (const entry of entries) {
    const row = rowShape(entry)
    if (!row.name) continue
    const issue = byName.get(row.name) || null
    if (row.disabled && !issue) continue
    if (!issue && !isHostPackage(row.name)) continue
    out.push({
      id: row.id,
      name: row.name,
      version: row.version,
      disabled: row.disabled,
      reason: issue ? (row.disabled ? 'incompatible_requirements' : 'requirements_unmet') : null,
      requirements: issue ? issue.requirements : null,
    })
  }
  return out
}

// ------------------------------------------------------- runtime detection --

const RUNTIME_MANIFEST_NAMES = new Set([
  '@deepseek-ai/dsh',
  '@deepseek-ai/dsh-app-boot',
  '@deepseek-ai/dsh-desktop-runtime',
])

function versionFromManifestFile(file) {
  try {
    const manifest = JSON.parse(stripBom(readFileSync(file, 'utf8')))
    if (!isObject(manifest)) return null
    if (typeof manifest.name === 'string' && !RUNTIME_MANIFEST_NAMES.has(manifest.name)) return null
    const parsed = parseVersion(manifest.version)
    return parsed ? parsed.text : null
  } catch {
    return null
  }
}

function resourcesDir() {
  if (typeof process.resourcesPath === 'string' && process.resourcesPath !== '') return process.resourcesPath
  if (process.versions && process.versions.electron && process.execPath) return join(dirname(process.execPath), 'resources')
  return null
}

function resolvePackageManifest(base, name) {
  try {
    const fromFile = /\.(?:js|mjs|cjs|json)$/.test(base) ? base : join(base, 'package.json')
    const require = createRequire(fromFile)
    return require.resolve(name + '/package.json')
  } catch {
    return null
  }
}

/**
 * Where the running DSH runtime version can be read from, most authoritative
 * first. Every probe is defensive: the plugin must keep loading in a plain Node
 * process, in a source checkout, and in the packaged desktop app.
 */
export function runtimeCandidates(ctx, profileDir) {
  const candidates = []
  const resources = resourcesDir()
  if (resources) {
    candidates.push(join(resources, 'app.asar', 'dsh', 'package.json'))
    candidates.push(join(resources, 'app.asar.unpacked', 'dsh', 'package.json'))
  }
  const bases = [dirname(fileURLToPath(import.meta.url))]
  if (typeof profileDir === 'string' && profileDir !== '') bases.push(profileDir)
  const contextDir = readContext(ctx, 'profileDir')
  if (typeof contextDir === 'string' && contextDir !== '') bases.push(contextDir)
  const profileContext = readContext(ctx, 'profileContext')
  const nestedDir = profileContext && typeof profileContext === 'object' ? profileContext.dir : undefined
  if (typeof nestedDir === 'string' && nestedDir !== '') bases.push(nestedDir)
  if (typeof process.cwd === 'function') bases.push(process.cwd())
  for (const base of bases) {
    const resolved = resolvePackageManifest(base, '@deepseek-ai/dsh-app-boot')
    if (resolved) candidates.push(resolved)
  }
  return candidates
}

/**
 * Detect the running DSH version.
 *
 * Order: an explicit version, the desktop runtime manifest inside
 * resources/app.asar (the manifest name is checked, so an unrelated
 * package.json can never be mistaken for the runtime), a resolvable
 * @deepseek-ai/dsh-app-boot package.json, and finally electron.app.getVersion().
 * Returns { version: null, source: null } when nothing is readable; callers then
 * report 'compat unknown' instead of failing.
 */
export async function detectRuntimeInfo(ctx, explicit, profileDir) {
  if (typeof explicit === 'string') {
    const parsed = parseVersion(explicit)
    if (parsed) return { version: parsed.text, source: 'explicit' }
  }
  for (const file of runtimeCandidates(ctx, profileDir)) {
    const version = versionFromManifestFile(file)
    if (version) return { version: version, source: file }
  }
  try {
    const electron = await import('electron')
    const app = electron && electron.app
    if (app && typeof app.getVersion === 'function') {
      const parsed = parseVersion(String(app.getVersion()))
      if (parsed) return { version: parsed.text, source: 'electron.app.getVersion' }
    }
  } catch {
    // Not running under Electron, or the module is unavailable: stay null.
  }
  return { version: null, source: null }
}

/** Runtime version only; null when unknown. */
export async function detectRuntimeVersion(ctx, explicit) {
  const info = await detectRuntimeInfo(ctx, explicit)
  return info.version
}

/**
 * One audit pass for the HTTP layer: runtime version, profile issues and the
 * matching Loader rows. options.rows is the raw ctx.loader.entries() value.
 */
export async function compatSnapshot(ctx, profileDir, options = {}) {
  const info = await detectRuntimeInfo(ctx, options.runtimeVersion, profileDir)
  const audit = await auditProfile(profileDir, info.version, { now: options.now })
  const rows = auditRows(options.rows, { issues: audit.issues })
  const runtimeText = audit.runtime || 'the running DSH version'
  // Re-running the preflight is what re-enables a denied row, and it happens on
  // compose/reload, so a hot reload is the first remedy: verified on a live host,
  // POST /rea-powerpack/reload flipped mcp.disabled back to false and the 229
  // mcp__rea__* tools reappeared without a restart.
  const exempted = audit.exempted || 0
  const blocking = audit.issues.length - exempted
  const hasCommands = audit.issues.some((issue) => issue.remedy)
  const hasUnverified = audit.issues.some((issue) => !issue.remedy)
  const upgradeAdvice = [
    hasCommands ? 'For host-aligned packages, review the supplied exact-version remedies.' : '',
    hasUnverified ? 'For packages without a command, check upstream for a release declaring support for this runtime; no compatible release has been verified by this audit.' : '',
  ].filter(Boolean).join(' ')
  let advice
  if (audit.issues.length === 0) {
    advice =
      'No compatibility issue found. If the REA MCP row is still disabled, POST /rea-powerpack/reload first; restart only when the row stays disabled afterwards.'
  } else if (blocking === 0) {
    advice =
      'Every incompatible package (' +
      exempted +
      ' of ' +
      audit.issues.length +
      ') is exempted for ' +
      runtimeText +
      ' in compatibility.json, so the host allows those versions. Upgrading is still recommended when a compatible release is available. ' +
      upgradeAdvice +
      ' Existing exact exemptions can remain while waiting for upstream support if you accept the risk. After a dependency change, POST /rea-powerpack/reload. `dsh plugin version-exemptions` lists the grants that are active.'
  } else {
    // Name the exact grant for the first blocking package: the host only honours an
    // exact package@version keyed to this one runtime, so the generic hint was not
    // copyable and users could not tell why a looser entry did nothing.
    const first = audit.issues.find((issue) => issue.exempted !== true)
    const grantCommand =
      first && first.version
        ? '`dsh plugin allow-version ' +
          first.name +
          '@' +
          first.version +
          ' --dsh-version ' +
          runtimeText +
          ' --accept-risk`'
        : null
    advice =
      upgradeAdvice +
      ' After a dependency change, POST /rea-powerpack/reload. The host preflight re-runs on compose/reload, so try reload before restarting. If a blocking package cannot be upgraded yet and you accept the risk, grant that exact version for this exact runtime only with ' +
      (grantCommand || '`dsh plugin allow-version <package@version> --dsh-version ' + runtimeText + ' --accept-risk`') +
      '; the host then records it in compatibility.json. Grants are exact, so a newer runtime needs a new grant.'
  }
  return {
    version: COMPAT_VERSION,
    runtime: audit.runtime,
    runtimeSource: info.source,
    ok: audit.ok,
    issues: audit.issues,
    exempted: exempted,
    blocking: blocking,
    exemptions: audit.exemptions || null,
    checkedAt: audit.checkedAt,
    dependencies: audit.dependencies,
    reloadFirst: true,
    advice: advice,
    rows: rows,
  }
}
