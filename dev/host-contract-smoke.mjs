/**
 * Optional integration smoke using real, version-pinned DSH/Cordis packages.
 * Usage: node dev/host-contract-smoke.mjs <isolated npm install directory> <DSH version>
 * No real profile, model, session, or external analysis engine is used.
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readService, profileDir, reloadMcpRow } from '../lib/reload.js'

const fixture = resolve(process.argv[2] || '.')
const version = process.argv[3]
assert.ok(version, 'provide the expected DSH version')
const require = createRequire(join(fixture, 'package.json'))
const load = name => import(pathToFileURL(require.resolve(name)).href)
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const { Context } = await load('@deepseek-ai/cordis')
const { default: Loader } = await load('@deepseek-ai/cordis-plugin-loader')
const { evaluatePluginCompatibility, getDshRuntimeVersion } = await load('@deepseek-ai/dsh-app-boot')
assert.equal(getDshRuntimeVersion(), version)
assert.equal(evaluatePluginCompatibility(manifest, version), undefined, 'real host preflight accepts candidate without an exemption')
const semver = require('semver')
assert.equal(semver.satisfies(version, manifest.peerDependencies['@deepseek-ai/dsh']), true, 'ordinary npm peer resolution also accepts it')

const scratch = await mkdtemp(join(tmpdir(), 'powerpack-real-host-'))
const profile = join(scratch, 'profile')
await mkdir(profile)
const patch = join(profile, 'cordis.patch.yml')
await writeFile(patch, 'original')
process.env.DSH_HOME = scratch
process.env.DSH_PROFILE_DIR = profile
process.env.REA_POWERPACK_HOME = join(scratch, 'rea')
const ctx = new Context()
ctx.baseUrl = pathToFileURL(scratch).href + '/'
const rows = []
let disposed = 0
ctx.provide('profileContext', { dir: profile })
ctx.provide('webServer', { register(route) {
  rows.push(route)
  return () => { disposed++ }
} })
try {
  const mount = typeof ctx.use === 'function' ? ctx.use(Loader) : ctx.plugin(Loader)
  await mount
  const loader = ctx.loader
  loader.builtins['powerpack-fixture'] = (await import('../lib/index.js')).default
  await loader.create({ id: 'powerpack-host', name: 'cordis:powerpack-fixture' })
  await loader.await()
  const host = loader.resolve('powerpack-host')
  assert.ok(host.fiber, 'actual loader mounted the Powerpack host plugin')
  assert.equal(host.fiber.isReady ?? (host.fiber.state === 2), true)
  assert.equal(rows.length, 1, 'real Cordis effect registered one management prefix')
  assert.equal(rows[0].path, '/rea-powerpack')
  assert.ok(readService(host.fiber.ctx, 'loader'), 'loader service visible')
  assert.equal(profileDir(host.fiber.ctx), profile)

  loader.builtins['powerpack-dummy'] = { apply() {} }
  await loader.create({ id: 'rea-powerpack-mcp', name: 'cordis:powerpack-dummy' })
  await loader.await()
  const before = loader.resolve('rea-powerpack-mcp').fiber
  const result = await reloadMcpRow(host.fiber.ctx, 'rea-powerpack-mcp', { patchFile: patch, timeoutMs: 2000 })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.notEqual(loader.resolve('rea-powerpack-mcp').fiber, before)
  assert.equal(await readFile(patch, 'utf8'), 'original')

  loader.builtins['powerpack-pending'] = { inject: ['powerpackMissingFixtureService'], apply() {} }
  await loader.create({ id: 'pending-mcp', name: 'cordis:powerpack-pending' })
  await loader.await()
  const failure = await reloadMcpRow(host.fiber.ctx, 'pending-mcp', { patchFile: patch, timeoutMs: 100 })
  assert.equal(failure.ok, false)
  assert.equal(failure.mode, 'restart-required')
  console.log(JSON.stringify({ dsh: version, cordis: require('@deepseek-ai/cordis/package.json').version, loader: require('@deepseek-ai/cordis-plugin-loader/package.json').version, preflight: 'pass', npmPeer: 'pass', mountedManagementRoute: 'pass', readyReload: 'pass', pendingReload: 'pass', patchPreserved: 'pass' }))
} finally {
  await ctx.fiber.dispose()
  await rm(scratch, { recursive: true, force: true })
}
assert.equal(disposed, 1, 'route disposer called by real Cordis')
