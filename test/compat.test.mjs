// Compatibility audit: the host preflight disables profile plugins whose peer
// requirements do not match the running DSH runtime. These tests pin the
// replicated rule set, the profile audit and the Loader row explanation.

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  COMPAT_VERSION,
  auditProfile,
  auditRows,
  compatSnapshot,
  compareVersions,
  detectRuntimeInfo,
  evaluateCompat,
  formatVersion,
  isExactVersion,
  parseVersion,
  readVersionExemptions,
  satisfies,
} from '../lib/compat.js'

const RUNTIME = '0.2.2-rc.1'

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'rea-powerpack-compat-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return dir
}

async function writeJson(file, value) {
  await mkdir(join(file, '..'), { recursive: true })
  await writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

/** profile/package.json + profile/node_modules/<name>/package.json */
async function writePackage(profile, manifest, dependencies) {
  if (dependencies) await writeJson(join(profile, 'package.json'), { name: 'profile', dependencies: dependencies })
  if (manifest) await writeJson(join(profile, 'node_modules', manifest.name, 'package.json'), manifest)
}

// ------------------------------------------------------------------ versions --

test('versions: parse, format and order including prereleases', () => {
  const parsed = parseVersion('0.2.2-rc.1')
  assert.equal(parsed.major, 0)
  assert.equal(parsed.minor, 2)
  assert.equal(parsed.patch, 2)
  assert.deepEqual(parsed.prerelease, ['rc', 1])
  assert.equal(formatVersion(parsed), '0.2.2-rc.1')
  assert.equal(parseVersion('1.2').text, '1.2.0')
  assert.equal(parseVersion('nope'), null)

  assert.ok(compareVersions('0.2.2-rc.1', '0.2.2') < 0)
  assert.ok(compareVersions('0.2.2-rc.2', '0.2.2-rc.1') > 0)
  assert.ok(compareVersions('0.2.2-rc.10', '0.2.2-rc.9') > 0)
  assert.equal(compareVersions('0.2.2-rc.1', '0.2.2-rc.1'), 0)
  assert.ok(compareVersions('1.0.0', '0.9.9') > 0)
})

test('satisfies: prereleases participate in every range form', () => {
  const cases = [
    ['0.2.2-rc.1', '0.2.2-rc.1', true],
    ['0.2.2-rc.1', '0.2.1-rc.3', false],
    ['0.2.2-rc.1', '>=0.2.1-rc.3', true],
    ['0.2.2-rc.1', '^0.2.1-rc.3', true],
    ['0.2.2-rc.1', '~0.2.1-rc.3', true],
    ['0.2.2-rc.1', '*', true],
    ['0.2.2-rc.1', '0.2.x', true],
    ['0.2.1-rc.3', '0.2.1', false],
    ['0.2.2-rc.1', '>0.2.1-rc.3 <0.3.0', true],
    ['0.2.2-rc.1', '>=0.2.1-rc.3 || >=9', true],
    ['2.0.0', '^1.2.3', false],
    ['1.9.0', '^1.2.3', true],
  ]
  for (const [version, range, expected] of cases) {
    assert.equal(satisfies(version, range), expected, version + ' vs ' + range)
  }
})

test('satisfies: invalid ranges are unmet instead of throwing', () => {
  assert.equal(satisfies(RUNTIME, 'not a range'), false)
  assert.equal(satisfies(RUNTIME, ''), false)
  assert.equal(satisfies(RUNTIME, '   '), false)
  assert.equal(satisfies(RUNTIME, null), false)
  assert.equal(satisfies('garbage', '*'), false)
})

test('satisfies: standard prerelease exclusion when includePrerelease is false', () => {
  assert.equal(satisfies('1.2.3-rc.1', '>=1.0.0', { includePrerelease: false }), false)
  assert.equal(satisfies('1.2.3-rc.1', '>=1.0.0'), true)
  assert.equal(satisfies('1.2.3-rc.1', '>=1.2.3-rc.0', { includePrerelease: false }), true)
})

// --------------------------------------------------------------- host rules --

test('evaluateCompat: an own engines.dsh range decides alone', () => {
  // semver reads '^0.2.2' as >=0.2.2 <0.3.0, so the 0.2.2-rc.1 runtime is below
  // it even with prereleases enabled. The peers must not be consulted at all.
  const unmet = evaluateCompat(
    {
      name: '@deepseek-ai/dsh-mcp-client',
      version: '0.2.2-rc.1',
      engines: { dsh: '^0.2.2' },
      peerDependencies: { '@deepseek-ai/dsh-tools': RUNTIME },
    },
    RUNTIME,
  )
  assert.equal(unmet.ok, false)
  assert.deepEqual(unmet.requirements, { 'engines.dsh': '^0.2.2' })

  const met = evaluateCompat(
    {
      name: '@deepseek-ai/dsh-mcp-client',
      version: '0.2.2-rc.1',
      engines: { dsh: '>=0.2.1-rc.3' },
      peerDependencies: { '@deepseek-ai/dsh-tools': '0.0.1' },
    },
    RUNTIME,
  )
  assert.equal(met.ok, true)
  assert.deepEqual(met.requirements, {})
  assert.equal(met.runtimeVersion, RUNTIME)
})

test('evaluateCompat: an unmet engines.dsh is the only requirement', () => {
  const result = evaluateCompat(
    { name: 'x', version: '1.0.0', engines: { dsh: '>=0.3.0' }, peerDependencies: { '@deepseek-ai/dsh-tools': RUNTIME } },
    RUNTIME,
  )
  assert.equal(result.ok, false)
  assert.deepEqual(result.requirements, { 'engines.dsh': '>=0.3.0' })
})

test('evaluateCompat: peers restricted to the DSH runtime', () => {
  const manifest = {
    name: '@deepseek-ai/dsh-mcp-client',
    version: '0.2.2-rc.1',
    peerDependencies: {
      '@deepseek-ai/dsh': '^0.2.1',
      '@deepseek-ai/dsh-tools': '0.2.2-rc.1',
      '@deepseek-ai/cordis': '~4.1.0',
      react: '^18.0.0',
    },
  }
  assert.equal(evaluateCompat(manifest, RUNTIME).ok, true)
  assert.deepEqual(evaluateCompat(manifest, RUNTIME).requirements, {})
})

test('evaluateCompat: one mismatched peer is reported by name', () => {
  const manifest = {
    name: '@deepseek-ai/dsh-mcp-client',
    version: '0.2.2-rc.1',
    peerDependencies: {
      '@deepseek-ai/dsh-tools': RUNTIME,
      '@deepseek-ai/dsh-llm': '0.2.1-rc.3',
    },
  }
  const result = evaluateCompat(manifest, RUNTIME)
  assert.equal(result.ok, false)
  assert.deepEqual(result.requirements, { '@deepseek-ai/dsh-llm': '0.2.1-rc.3' })
})

test('evaluateCompat: the 0.2.1-rc.3 profile is incompatible with 0.2.2-rc.1', () => {
  const old = {
    name: '@deepseek-ai/dsh-mcp-client',
    version: '0.2.1-rc.3',
    peerDependencies: {
      '@deepseek-ai/dsh-attachment': '0.2.1-rc.3',
      '@deepseek-ai/dsh-tools': '0.2.1-rc.3',
      '@deepseek-ai/cordis': '~4.1.0',
    },
  }
  const result = evaluateCompat(old, RUNTIME)
  assert.equal(result.ok, false)
  assert.deepEqual(Object.keys(result.requirements).sort(), [
    '@deepseek-ai/dsh-attachment',
    '@deepseek-ai/dsh-tools',
  ])
})

test('evaluateCompat: workspace ranges mean the running runtime', () => {
  for (const range of ['workspace:*', 'workspace:^', 'workspace:~']) {
    const result = evaluateCompat({ peerDependencies: { '@deepseek-ai/dsh-tools': range } }, RUNTIME)
    assert.equal(result.ok, true, range)
  }
})

test('evaluateCompat: invalid requirement ranges are unmet, never fatal', () => {
  const result = evaluateCompat({ peerDependencies: { '@deepseek-ai/dsh-tools': 'not a range' } }, RUNTIME)
  assert.equal(result.ok, false)
  assert.deepEqual(result.requirements, { '@deepseek-ai/dsh-tools': 'not a range' })
})

test('evaluateCompat: malformed requirement fields throw like the host', () => {
  assert.throws(() => evaluateCompat({ peerDependencies: { '@deepseek-ai/dsh': 5 } }, RUNTIME), TypeError)
  assert.throws(() => evaluateCompat({ engines: 'nope' }, RUNTIME), TypeError)
  assert.throws(() => evaluateCompat({ engines: { dsh: 5 } }, RUNTIME), TypeError)
  assert.throws(() => evaluateCompat({}, 'not-semver'), TypeError)
})

// ------------------------------------------------------------ profile audit --

test('auditProfile: only installed packages with unmet requirements are issues', async (t) => {
  const profile = await tempDir(t)
  await writePackage(profile, null, {
    '@deepseek-ai/dsh-mcp-client': '0.2.2-rc.1',
    '@deepseek-ai/dsh-tools': RUNTIME,
    '@deepseek-ai/dsh-not-installed': '0.2.2-rc.1',
  })
  await writePackage(profile, {
    name: '@deepseek-ai/dsh-mcp-client',
    version: '0.2.2-rc.1',
    peerDependencies: { '@deepseek-ai/dsh-tools': '0.2.1-rc.3' },
  })
  await writePackage(profile, {
    name: '@deepseek-ai/dsh-tools',
    version: RUNTIME,
    peerDependencies: { '@deepseek-ai/dsh-llm': RUNTIME },
  })

  const audit = await auditProfile(profile, RUNTIME)
  assert.equal(audit.ok, false)
  assert.equal(audit.runtime, RUNTIME)
  assert.equal(audit.dependencies, 3)
  assert.equal(audit.issues.length, 1)
  const issue = audit.issues[0]
  assert.equal(issue.name, '@deepseek-ai/dsh-mcp-client')
  assert.equal(issue.version, '0.2.2-rc.1')
  assert.deepEqual(issue.requirements, { '@deepseek-ai/dsh-tools': '0.2.1-rc.3' })
  assert.match(issue.remedy, /^pnpm add --save-exact --config\.auto-install-peers=false /)
  assert.ok(issue.remedy.includes('--config.auto-install-peers=false'))
  assert.ok(issue.remedy.includes('@deepseek-ai/dsh-mcp-client@' + RUNTIME))
  assert.ok(typeof audit.checkedAt === 'string' && !Number.isNaN(Date.parse(audit.checkedAt)))
})

test('auditProfile: third-party dependencies are read but never reported', async (t) => {
  const profile = await tempDir(t)
  await writePackage(profile, null, { 'some-plugin': '^1.0.0' })
  await writePackage(profile, {
    name: 'some-plugin',
    version: '1.0.0',
    peerDependencies: { react: '^18.0.0' },
  })
  const audit = await auditProfile(profile, RUNTIME)
  assert.equal(audit.ok, true)
  assert.deepEqual(audit.issues, [])
})

test('auditProfile: a profile without package.json is compatible', async (t) => {
  const profile = await tempDir(t)
  const audit = await auditProfile(profile, RUNTIME)
  assert.equal(audit.ok, true)
  assert.deepEqual(audit.issues, [])
  assert.equal(audit.dependencies, 0)
})

test('auditProfile: an unknown runtime reports ok null instead of failing', async (t) => {
  const profile = await tempDir(t)
  await writePackage(profile, null, { '@deepseek-ai/dsh-tools': RUNTIME })
  await writePackage(profile, {
    name: '@deepseek-ai/dsh-tools',
    version: RUNTIME,
    peerDependencies: { '@deepseek-ai/dsh-llm': '99.0.0' },
  })
  const audit = await auditProfile(profile, null)
  assert.equal(audit.ok, null)
  assert.equal(audit.runtime, null)
  assert.deepEqual(audit.issues, [])
})

test('auditProfile: the remedy can name the pnpm store from .npmrc', async (t) => {
  const profile = await tempDir(t)
  await writePackage(profile, null, { '@deepseek-ai/dsh-mcp-client': '0.2.2-rc.1' })
  await writePackage(profile, {
    name: '@deepseek-ai/dsh-mcp-client',
    version: '0.2.2-rc.1',
    peerDependencies: { '@deepseek-ai/dsh-tools': '0.2.1-rc.3' },
  })
  await writeFile(join(profile, '.npmrc'), 'registry=https://example.test/\nstore-dir=D:/pnpm-store/v10\n', 'utf8')
  const audit = await auditProfile(profile, RUNTIME)
  assert.equal(audit.issues.length, 1)
  assert.ok(audit.issues[0].remedy.includes('--store-dir "D:/pnpm-store/v10"'))
})

test('auditProfile: the remedy prefers the newest pnpm store layout', async (t) => {
  const profile = await tempDir(t)
  const fakeHome = await tempDir(t)
  const dataRoot = await tempDir(t)
  await writePackage(profile, null, { '@deepseek-ai/dsh-mcp-client': '0.2.2-rc.1' })
  await writePackage(profile, {
    name: '@deepseek-ai/dsh-mcp-client',
    version: '0.2.2-rc.1',
    peerDependencies: { '@deepseek-ai/dsh-tools': '0.2.1-rc.3' },
  })
  // pnpm keeps introducing layouts (v11 on the dev machine); the newest v* wins
  // over a hard-coded list, otherwise --store-dir is wrong and pnpm fails with
  // ERR_PNPM_UNEXPECTED_STORE.
  const storeBase = join(dataRoot, 'pnpm', 'store')
  await mkdir(join(storeBase, 'v9'), { recursive: true })
  await mkdir(join(storeBase, 'v11'), { recursive: true })

  const keys = ['LOCALAPPDATA', 'XDG_DATA_HOME', 'USERPROFILE', 'HOME', 'PNPM_STORE_DIR']
  const saved = {}
  for (const key of keys) saved[key] = process.env[key]
  process.env.LOCALAPPDATA = dataRoot
  process.env.XDG_DATA_HOME = dataRoot
  process.env.USERPROFILE = fakeHome
  process.env.HOME = fakeHome
  delete process.env.PNPM_STORE_DIR
  t.after(() => {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  })

  const audit = await auditProfile(profile, RUNTIME)
  assert.equal(audit.issues.length, 1)
  assert.ok(
    audit.issues[0].remedy.includes('--store-dir "' + join(storeBase, 'v11') + '"'),
    audit.issues[0].remedy,
  )
})

// ------------------------------------------------------------- loader rows --

test('auditRows: only matched disabled rows are compatibility findings', () => {
  const issues = [
    {
      name: '@deepseek-ai/dsh-mcp-client',
      version: '0.2.1-rc.3',
      requirements: { '@deepseek-ai/dsh-tools': '0.2.1-rc.3' },
    },
  ]
  const rows = [
    {
      id: 'include:rea-powerpack-mcp',
      options: { name: '@deepseek-ai/dsh-mcp-client', disabled: true },
    },
    { id: 'preset', options: { name: '@deepseek-ai/dsh-tool-bash', disabled: true } },
    { id: 'enabled', options: { name: '@deepseek-ai/dsh-mcp-client', disabled: false } },
    { id: 'plain', options: { name: 'dsh-rea-powerpack' } },
  ]
  const audited = auditRows(rows, { issues: issues })
  assert.equal(audited.length, 2)
  assert.equal(audited[0].id, 'include:rea-powerpack-mcp')
  assert.equal(audited[0].disabled, true)
  assert.equal(audited[0].reason, 'incompatible_requirements')
  assert.deepEqual(audited[0].requirements, { '@deepseek-ai/dsh-tools': '0.2.1-rc.3' })
  assert.equal(audited[1].id, 'enabled')
  assert.equal(audited[1].disabled, false)
  assert.equal(audited[1].reason, 'requirements_unmet')
  assert.deepEqual(audited[1].requirements, issues[0].requirements)
})

test('auditRows: legacy entry.disabled and generators are accepted', () => {
  function* entries() {
    yield { id: 'legacy', name: '@deepseek-ai/dsh-tools', disabled: true }
  }
  const audited = auditRows(entries(), {})
  assert.deepEqual(audited, [])
  const matched = auditRows(entries(), { issues: [{ name: '@deepseek-ai/dsh-tools', requirements: { dsh: '0.1.0' } }] })
  assert.equal(matched[0].reason, 'incompatible_requirements')
})

test('compatSnapshot: combines the runtime, the audit and the rows', async (t) => {
  const profile = await tempDir(t)
  const snapshot = await compatSnapshot(
    {},
    profile,
    {
      runtimeVersion: RUNTIME,
      rows: [{ id: 'include:rea-powerpack-mcp', options: { name: '@deepseek-ai/dsh-mcp-client', disabled: true } }],
    },
  )
  assert.equal(snapshot.version, COMPAT_VERSION)
  assert.equal(snapshot.runtime, RUNTIME)
  assert.equal(snapshot.runtimeSource, 'explicit')
  assert.equal(snapshot.ok, true)
  assert.deepEqual(snapshot.issues, [])
  assert.equal(typeof snapshot.checkedAt, 'string')
  assert.deepEqual(snapshot.rows, [])
  // A restart is not the first remedy: reload re-runs the host preflight.
  assert.equal(snapshot.reloadFirst, true)
  assert.match(snapshot.advice, /POST \/rea-powerpack\/reload/)
})

test('detectRuntimeInfo: an explicit version wins and is reported as such', async () => {
  const info = await detectRuntimeInfo({}, RUNTIME)
  assert.deepEqual(info, { version: RUNTIME, source: 'explicit' })
})

test('detectRuntimeInfo: an explicit invalid version falls through instead of throwing', async () => {
  const info = await detectRuntimeInfo({}, 'not-a-version')
  assert.ok(info && typeof info === 'object')
  assert.ok(info.version === null || typeof info.version === 'string')
  assert.ok(info.source === null || typeof info.source === 'string')
})

test('detectRuntimeInfo: the desktop runtime manifest wins over other candidates', async (t) => {
  const resources = await tempDir(t)
  await writeJson(join(resources, 'app.asar', 'dsh', 'package.json'), {
    name: '@deepseek-ai/dsh-desktop-runtime',
    version: '9.9.9',
  })
  const descriptor = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
  Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true })
  t.after(() => {
    if (descriptor) Object.defineProperty(process, 'resourcesPath', descriptor)
    else delete process.resourcesPath
  })
  const info = await detectRuntimeInfo({})
  assert.equal(info.version, '9.9.9')
  assert.ok(info.source.endsWith(join('app.asar', 'dsh', 'package.json')), info.source)
})

/** A Cordis host context: reading an undeclared service throws instead of returning undefined. */
function cordisContext(declared = {}) {
  return new Proxy(declared, {
    get(target, key) {
      if (key in target) return target[key]
      if (key === 'then' || key === 'toJSON') return undefined
      throw new Error('cannot get property "' + String(key) + '" without inject')
    },
  })
}

test('compatSnapshot: a Cordis context that throws on undeclared services still audits', async (t) => {
  // Regression: runtimeCandidates() read ctx.profileDir directly, which throws on a
  // real host, so /state.compat was null and /compat crashed with an internal error.
  const profile = await tempDir(t)
  await writePackage(
    profile,
    { name: '@deepseek-ai/dsh-mcp-client', version: '0.2.1-rc.3', peerDependencies: { '@deepseek-ai/dsh': '0.2.1-rc.3' } },
    { '@deepseek-ai/dsh-mcp-client': '0.2.1-rc.3' },
  )
  const snapshot = await compatSnapshot(cordisContext({}), profile, { runtimeVersion: RUNTIME })
  assert.equal(snapshot.runtime, RUNTIME)
  assert.equal(snapshot.ok, false)
  assert.equal(snapshot.issues.length, 1)
  assert.equal(snapshot.issues[0].name, '@deepseek-ai/dsh-mcp-client')
})

test('compatSnapshot: a Cordis context with a matching profile reports ok', async (t) => {
  const profile = await tempDir(t)
  await writePackage(
    profile,
    { name: '@deepseek-ai/dsh-mcp-client', version: '0.2.2-rc.1', peerDependencies: { '@deepseek-ai/dsh': '0.2.2-rc.1' } },
    { '@deepseek-ai/dsh-mcp-client': '0.2.2-rc.1' },
  )
  const snapshot = await compatSnapshot(cordisContext({}), profile, { runtimeVersion: RUNTIME })
  assert.equal(snapshot.ok, true)
  assert.deepEqual(snapshot.issues, [])
})

// ---------------------------------------------------------------- exemptions --
// DSH 0.2.2-rc.5 lets the user accept an incompatible package for an exact
// runtime by listing it in <profile>/compatibility.json. The host then stops
// disabling the row, so "incompatible" and "blocked" are no longer the same
// thing and the audit has to tell them apart.

/** A profile whose one DSH dependency is incompatible with RUNTIME. */
async function incompatibleProfile(t, extra) {
  const profile = await tempDir(t)
  await writePackage(
    profile,
    { name: '@deepseek-ai/dsh-mcp-client', version: '0.2.1-rc.3', peerDependencies: { '@deepseek-ai/dsh': '0.2.1-rc.3' } },
    { '@deepseek-ai/dsh-mcp-client': '0.2.1-rc.3' },
  )
  if (extra) await writeJson(join(profile, 'compatibility.json'), extra)
  return profile
}

test('readVersionExemptions: a missing file authorizes nothing', async (t) => {
  const profile = await tempDir(t)
  const read = await readVersionExemptions(profile)
  assert.equal(read.present, false)
  assert.deepEqual(read.exemptions, {})
  assert.deepEqual(read.warnings, [])
  assert.ok(read.file.endsWith('compatibility.json'))
})

test('readVersionExemptions: exact package@version keys and version lists are kept', async (t) => {
  const profile = await tempDir(t)
  await writeJson(join(profile, 'compatibility.json'), {
    '@deepseek-ai/dsh-mcp-client@0.2.1-rc.3': [RUNTIME, '0.2.2-rc.6'],
    'some-plugin@1.2.3': ['0.2.2-rc.5'],
  })
  const read = await readVersionExemptions(profile)
  assert.equal(read.present, true)
  assert.deepEqual(read.warnings, [])
  assert.deepEqual(read.exemptions['@deepseek-ai/dsh-mcp-client@0.2.1-rc.3'], [RUNTIME, '0.2.2-rc.6'])
  assert.deepEqual(read.exemptions['some-plugin@1.2.3'], ['0.2.2-rc.5'])
})

test('readVersionExemptions: a malformed file warns instead of failing', async (t) => {
  const profile = await tempDir(t)
  await writeFile(join(profile, 'compatibility.json'), '{ not json', 'utf8')
  const broken = await readVersionExemptions(profile)
  assert.equal(broken.present, true)
  assert.deepEqual(broken.exemptions, {})
  assert.equal(broken.warnings.length, 1)
  assert.match(broken.warnings[0], /not valid JSON/)

  // Keys must be exact package@version pairs, values exact version lists; the
  // host ignores anything else, so the audit must ignore it too.
  await writeJson(join(profile, 'compatibility.json'), {
    '@deepseek-ai/dsh-mcp-client': [RUNTIME],
    '@deepseek-ai/dsh-mcp-client@0.2.1-rc.3': [RUNTIME, 42],
  })
  const loose = await readVersionExemptions(profile)
  assert.deepEqual(loose.exemptions, {})
  assert.equal(loose.warnings.length, 2)
})

test('auditProfile: an exemption for the running runtime unblocks the row', async (t) => {
  const profile = await incompatibleProfile(t, { '@deepseek-ai/dsh-mcp-client@0.2.1-rc.3': [RUNTIME] })
  const audit = await auditProfile(profile, RUNTIME)
  assert.equal(audit.issues.length, 1)
  assert.equal(audit.issues[0].exempted, true)
  assert.equal(audit.exempted, 1)
  assert.equal(audit.ok, true)
  assert.equal(audit.exemptions.present, true)
  assert.equal(audit.exemptions.count, 1)
  assert.deepEqual(audit.exemptions.warnings, [])
})

test('auditProfile: an exemption for another runtime still blocks', async (t) => {
  const profile = await incompatibleProfile(t, { '@deepseek-ai/dsh-mcp-client@0.2.1-rc.3': ['0.2.2-rc.6'] })
  const audit = await auditProfile(profile, RUNTIME)
  assert.equal(audit.issues.length, 1)
  assert.equal(audit.issues[0].exempted, false)
  assert.equal(audit.exempted, 0)
  assert.equal(audit.ok, false)
})

test('auditProfile: a bad compatibility.json warns and blocks like no exemptions', async (t) => {
  const profile = await tempDir(t)
  await writePackage(
    profile,
    { name: '@deepseek-ai/dsh-mcp-client', version: '0.2.1-rc.3', peerDependencies: { '@deepseek-ai/dsh': '0.2.1-rc.3' } },
    { '@deepseek-ai/dsh-mcp-client': '0.2.1-rc.3' },
  )
  await writeFile(join(profile, 'compatibility.json'), '[]', 'utf8')
  const audit = await auditProfile(profile, RUNTIME)
  assert.equal(audit.ok, false)
  assert.equal(audit.exempted, 0)
  assert.equal(audit.exemptions.warnings.length, 1)
})

test('compatSnapshot: exempted issues report blocking 0 and advise the upgrade', async (t) => {
  const profile = await incompatibleProfile(t, { '@deepseek-ai/dsh-mcp-client@0.2.1-rc.3': [RUNTIME] })
  const snapshot = await compatSnapshot(cordisContext({}), profile, { runtimeVersion: RUNTIME })
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.exempted, 1)
  assert.equal(snapshot.blocking, 0)
  assert.equal(snapshot.exemptions.count, 1)
  assert.match(snapshot.advice, /exempted/)
  assert.match(snapshot.advice, /Upgrading is still recommended/)

  const blockedProfile = await incompatibleProfile(t)
  const blocked = await compatSnapshot(cordisContext({}), blockedProfile, { runtimeVersion: RUNTIME })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.exempted, 0)
  assert.equal(blocked.blocking, 1)
  assert.match(blocked.advice, /allow-version/)
})

// ------------------------------------------------- strict exemption syntax --
// The host compares the raw file text with what semver re-serialises, so only an
// exact canonical version is a usable grant. Reporting a looser record as an
// exemption would promise a pass the Loader never applies.

test('isExactVersion: only canonical exact SemVer qualifies', () => {
  for (const value of ['1.2.3', '0.2.2-rc.5', '1.2.3+build.7', '0.0.1-0']) {
    assert.equal(isExactVersion(value), true, value);
  }
  for (const value of ['1.2', 'v1.2.3', '01.2.3', '1.2.3-', '^1.2.3', ' 1.2.3', '1.2.3-01', '1.2.3.4', 42, null]) {
    assert.equal(isExactVersion(value), false, String(value));
  }
});

test('readVersionExemptions: a BOM makes the file unreadable to the host, so it grants nothing', async (t) => {
  const profile = await tempDir(t);
  await writeFile(join(profile, 'compatibility.json'), '\uFEFF' + JSON.stringify({ 'some-plugin@1.2.3': [RUNTIME] }), 'utf8');
  const read = await readVersionExemptions(profile);
  assert.equal(read.present, true);
  assert.deepEqual(read.exemptions, {});
  assert.equal(read.warnings.length, 1);
  assert.match(read.warnings[0], /not valid JSON/);
  assert.equal(read.rewritable, false);
});

test('readVersionExemptions: shorthand keys and versions are rejected like the host does', async (t) => {
  const profile = await tempDir(t);
  await writeJson(join(profile, 'compatibility.json'), {
    'some-plugin@1.2': [RUNTIME],
    'some-plugin@v1.2.3': [RUNTIME],
    'some-plugin@01.2.3': [RUNTIME],
    '@scope/name@1.2.3': ['0.2'],
    'some-plugin@1.2.3+build.7': [RUNTIME],
    'other-plugin@2.0.0': [RUNTIME, 42],
  });
  const read = await readVersionExemptions(profile);
  assert.deepEqual(Object.keys(read.exemptions), ['some-plugin@1.2.3+build.7']);
  assert.equal(read.warnings.length, 5);
  assert.equal(read.rewritable, false);
});

test('readVersionExemptions: rewritable mirrors the host flag in every branch', async (t) => {
  const missingProfile = await tempDir(t);
  assert.equal((await readVersionExemptions(missingProfile)).rewritable, true);

  const good = await tempDir(t);
  await writeJson(join(good, 'compatibility.json'), { 'some-plugin@1.2.3': [RUNTIME] });
  assert.equal((await readVersionExemptions(good)).rewritable, true);

  const rejected = await tempDir(t);
  await writeJson(join(rejected, 'compatibility.json'), { 'some-plugin': [RUNTIME] });
  assert.equal((await readVersionExemptions(rejected)).rewritable, false);

  const notAnObject = await tempDir(t);
  await writeFile(join(notAnObject, 'compatibility.json'), '[]', 'utf8');
  const list = await readVersionExemptions(notAnObject);
  assert.equal(list.rewritable, false);
  assert.equal(list.exemptions && Object.keys(list.exemptions).length, 0);
});

test('compatSnapshot: the blocking advice carries the exact grant command', async (t) => {
  const profile = await incompatibleProfile(t);
  const snapshot = await compatSnapshot(cordisContext({}), profile, { runtimeVersion: RUNTIME });
  assert.equal(snapshot.ok, false);
  assert.equal(snapshot.blocking, 1);
  assert.match(
    snapshot.advice,
    /dsh plugin allow-version @deepseek-ai\/dsh-mcp-client@0\.2\.1-rc\.3 --dsh-version 0\.2\.2-rc\.1 --accept-risk/,
  );
  assert.match(snapshot.advice, /exact/);
  assert.equal(snapshot.exemptions.rewritable, true);
});

// Issue #2: use the reported versions in a disposable profile; no registry calls.
test('compatSnapshot: preset disabled rows and third-party exemptions do not invent fixes', async (t) => {
  const runtime = '0.4.0-rc.1'
  const profile = await tempDir(t)
  const versions = { 'dsh-bili-watch': '0.4.24', 'dsh-scout': '0.9.6' }
  await writePackage(profile, null, versions)
  for (const [name, version] of Object.entries(versions)) {
    await writePackage(profile, { name, version, engines: { dsh: '<0.4.0-0' } })
  }
  await writeJson(join(profile, 'compatibility.json'), Object.fromEntries(
    Object.entries(versions).map(([name, version]) => [name + '@' + version, [runtime]]),
  ))
  const rows = [
    { id: 'preset-bash', options: { name: '@deepseek-ai/dsh-tool-bash', disabled: true } },
    { id: 'preset-other', name: '@deepseek-ai/dsh-market', disabled: true },
    { id: 'scout', options: { name: 'dsh-scout', disabled: false } },
  ]
  const snapshot = await compatSnapshot({}, profile, { runtimeVersion: runtime, rows })
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.exempted, 2)
  assert.equal(snapshot.blocking, 0)
  assert.deepEqual(snapshot.issues.map(({ name, remedy, exempted }) => ({ name, remedy, exempted })),
    Object.keys(versions).map(name => ({ name, remedy: null, exempted: true })))
  assert.equal(snapshot.rows.length, 1)
  assert.equal(snapshot.rows[0].reason, 'requirements_unmet')
  assert.doesNotMatch(snapshot.advice, /apply each remedy|dsh-scout@0\.4\.0-rc\.1|dsh-bili-watch@0\.4\.0-rc\.1/)
  assert.match(snapshot.advice, /upstream/i)

  // Revoke one exemption, not the underlying mismatch. The official version-aligned
  // package still gets its existing remedy; independent packages never do.
  await writeJson(join(profile, 'compatibility.json'), { 'dsh-bili-watch@0.4.24': [runtime] })
  await writePackage(profile, null, { ...versions, '@deepseek-ai/dsh-mcp-client': '0.3.0-rc.5' })
  await writePackage(profile, {
    name: '@deepseek-ai/dsh-mcp-client', version: '0.3.0-rc.5', peerDependencies: { '@deepseek-ai/dsh': '0.3.0-rc.5' },
  })
  rows[2].options.disabled = true
  const mixed = await compatSnapshot({}, profile, { runtimeVersion: runtime, rows })
  assert.equal(mixed.ok, false)
  assert.equal(mixed.exempted, 1)
  assert.equal(mixed.blocking, 2)
  assert.equal(mixed.issues.find(i => i.name === 'dsh-scout').remedy, null)
  assert.match(mixed.issues.find(i => i.name === '@deepseek-ai/dsh-mcp-client').remedy, /@deepseek-ai\/dsh-mcp-client@0\.4\.0-rc\.1/)
  assert.equal(mixed.rows[0].reason, 'incompatible_requirements')
  assert.doesNotMatch(mixed.advice, /Upgrade each listed package to|apply each remedy/)
  assert.match(mixed.advice, /dsh plugin allow-version dsh-scout@0\.9\.6 --dsh-version 0\.4\.0-rc\.1 --accept-risk/)
})
