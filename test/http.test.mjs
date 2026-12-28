import { useWindowsCatalog } from './windows-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const indexFile = join(root, 'lib', 'index.js');
const missing = !existsSync(indexFile)
  ? 'lib/index.js is not implemented yet; the HTTP routes are tested once core lands'
  : false;

/** A fake http res that records status, headers and the JSON body. */
function makeResponse() {
  return {
    statusCode: 0,
    headers: {},
    chunks: [],
    finished: false,
    setHeader(name, value) {
      this.headers[String(name).toLowerCase()] = value;
    },
    getHeader(name) {
      return this.headers[String(name).toLowerCase()];
    },
    writeHead(code, headers) {
      this.statusCode = code;
      if (headers && typeof headers === 'object') {
        for (const [name, value] of Object.entries(headers)) this.setHeader(name, value);
      }
      return this;
    },
    write(chunk) {
      this.chunks.push(Buffer.from(String(chunk)));
      return true;
    },
    end(chunk) {
      if (chunk !== undefined) this.chunks.push(Buffer.from(String(chunk)));
      this.finished = true;
      return this;
    },
    get body() {
      return Buffer.concat(this.chunks).toString('utf8');
    },
    get json() {
      return JSON.parse(this.body);
    },
  };
}

/** A fake http req backed by a Readable so both events and for-await work. */
function makeRequest(method, url, options = {}) {
  const body = options.body === undefined ? '' : String(options.body);
  const stream = Readable.from(body === '' ? [] : [Buffer.from(body)]);
  stream.method = method;
  stream.url = url;
  stream.headers = Object.assign(
    {
      host: '127.0.0.1:59739',
      'content-type': options.contentType || 'application/json',
      'content-length': String(Buffer.byteLength(body)),
    },
    options.headers || {},
  );
  stream.socket = {
    remoteAddress: options.remoteAddress || '127.0.0.1',
    localAddress: '127.0.0.1',
  };
  stream.connection = stream.socket;
  return stream;
}

async function loadPlugin() {
  const module = await import(pathToFileURL(indexFile).href);
  return module;
}

/**
 * Boot the plugin host half against a throwaway powerpack home and hand back
 * the registered prepare function. Everything the test creates is disposed.
 */
async function boot(t, options = {}) {
  const home = await mkdtemp(join(tmpdir(), 'rea-powerpack-http-'));
  const previousHome = process.env.REA_POWERPACK_HOME;
  const previousDshHome = process.env.DSH_HOME;
  const previousProfile = process.env.DSH_PROFILE;
  process.env.REA_POWERPACK_HOME = home;
  // Keep the profile lookup inside the throwaway directory as well. Without
  // this the tests silently use the developer's real ~/.dsh profile, so a
  // machine with REA installed passes while a clean CI runner fails.
  process.env.DSH_HOME = home;
  process.env.DSH_PROFILE = 'desktop';
  const registration = { spec: null };
  const disposers = [];
  const ctx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    on() {
      return () => {};
    },
    logger: {
      info() {},
      warn() {},
      error() {},
      debug() {},
    },
    webServer: {
      register(spec) {
        registration.spec = spec;
        return () => {};
      },
    },
    loader: options.loader || {
      entries() {
        return [];
      },
      async update() {},
    },
    get(name) {
      return this[name];
    },
    set() {},
  };

  t.after(async () => {
    for (const dispose of disposers.reverse()) {
      try {
        await dispose();
      } catch {
        /* best effort */
      }
    }
    if (previousHome === undefined) delete process.env.REA_POWERPACK_HOME;
    else process.env.REA_POWERPACK_HOME = previousHome;
    if (previousDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousDshHome;
    if (previousProfile === undefined) delete process.env.DSH_PROFILE;
    else process.env.DSH_PROFILE = previousProfile;
    await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  });

  const plugin = await loadPlugin();
  assert.equal(plugin.name, 'dsh-rea-powerpack');
  assert.ok(Array.isArray(plugin.inject));
  plugin.apply(ctx);
  return { home, registration, ctx, plugin };
}

async function call(registration, method, url, options = {}) {
  const handler = registration.spec.handler;
  const req = makeRequest(method, url, options);
  const res = makeResponse();
  await handler(req, res);
  return res;
}

test('http: apply registers one prefix route at /rea-powerpack', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  assert.ok(registration.spec !== null, 'webServer.register was called');
  assert.equal(registration.spec.kind, 'prefix');
  assert.equal(registration.spec.path, '/rea-powerpack');
  assert.equal(typeof registration.spec.handler, 'function');
});

test('http: /compat, /doctor and /report expose the exemption split', { skip: missing }, async (t) => {
  // DSH 0.2.2-rc.5 makes "incompatible" and "blocked" different states, so the
  // routes must carry exempted/blocking rather than leaving the card to infer it
  // from issues.length. The shape holds for ok:true (this machine) and for the
  // degraded ok:null snapshot alike.
  const { registration } = await boot(t);

  const compat = await call(registration, 'GET', '/rea-powerpack/compat');
  assert.equal(compat.statusCode, 200);
  const body = compat.json;
  assert.ok(body.runtime === null || typeof body.runtime === 'string');
  assert.ok(body.ok === true || body.ok === false || body.ok === null);
  assert.ok(Array.isArray(body.issues));
  assert.equal(typeof body.exempted, 'number');
  assert.equal(typeof body.blocking, 'number');
  assert.equal(body.blocking, body.issues.length - body.exempted);
  assert.ok(body.exemptions === null || typeof body.exemptions === 'object');
  assert.equal(typeof body.advice, 'string');

  const doctor = await call(registration, 'GET', '/rea-powerpack/doctor');
  // The doctor spawns the pinned REA MCP, so it only answers 200 when this
  // throwaway profile actually has REA installed. Fresh profiles (CI, a new
  // machine) answer with a coded 502 instead; both shapes must stay stable.
  if (doctor.statusCode === 200) {
    const summary = doctor.json;
    assert.equal(typeof summary.compatExempted, 'number');
    assert.equal(typeof summary.compatBlocking, 'number');
  } else {
    assert.equal(doctor.statusCode, 502);
    assert.match(String(doctor.json.error.code), /^(rea_missing|verify_failed|profile_unwritable)$/);
  }

  const report = await call(registration, 'GET', '/rea-powerpack/report');
  assert.equal(report.statusCode, 200);
  assert.match(report.body, /## DSH compatibility/);
});

test('http: GET /state returns the documented snapshot', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  const res = await call(registration, 'GET', '/rea-powerpack/state');
  assert.equal(res.statusCode, 200);
  assert.match(String(res.getHeader('content-type')), /application\/json/);
  const body = res.json;
  assert.ok(body && typeof body === 'object');
  assert.ok(body.self && typeof body.self === 'object', 'self describes the plugin');
  assert.equal(typeof body.profileDir, 'string');
  assert.equal(typeof body.writable, 'boolean');
  assert.ok(body.rea && typeof body.rea === 'object');
  assert.ok(Array.isArray(body.engines), 'engines is an array');
  assert.ok(body.settings && typeof body.settings === 'object');
  assert.ok(body.mcp && typeof body.mcp === 'object');
  assert.equal(typeof body.mcp.present, 'boolean');
  assert.ok(body.doctor && typeof body.doctor === 'object');
  assert.ok(body.host && typeof body.host === 'object');
  assert.equal(body.host.platform, process.platform);
  assert.equal(body.settings.updatePolicy, 'notify');
});

test('http: /state sees a loader row exposed as a generator', { skip: missing }, async (t) => {
  // cordis-plugin-loader's EntryTree.entries() is a generator; treating the
  // iterator as an array made every install report mcp.present === false.
  const loader = {
    *entries() {
      yield {
        id: 'rea-powerpack-mcp',
        options: { id: 'rea-powerpack-mcp', name: '@deepseek-ai/dsh-mcp-client', config: { serverName: 'rea' } },
        disabled: false,
        fiber: {},
      };
    },
    async update() {},
    async await() {},
  };
  const { registration } = await boot(t, { loader });
  const res = await call(registration, 'GET', '/rea-powerpack/state');
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.mcp.rowId, 'rea-powerpack-mcp', 'the loaded row is reported by id');
  assert.equal(res.json.mcp.present, true);
  assert.equal(res.json.mcp.disabled, false);
});

test('http: a non-loopback request is refused with loopback_only', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  for (const remoteAddress of ['10.1.2.3', '192.168.1.9', '::ffff:10.0.0.7', 'fe80::1']) {
    const res = await call(registration, 'GET', '/rea-powerpack/state', { remoteAddress });
    assert.equal(res.statusCode, 403, 'remote ' + remoteAddress + ' is refused');
    const body = res.json;
    assert.equal(body.ok, false);
    assert.equal(body.error.code, 'loopback_only');
    assert.equal(typeof body.error.message, 'string');
  }
});

test('http: IPv6 and IPv4-mapped loopback are allowed', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  for (const remoteAddress of ['::1', '::ffff:127.0.0.1']) {
    const res = await call(registration, 'GET', '/rea-powerpack/state', { remoteAddress });
    assert.equal(res.statusCode, 200, 'loopback ' + remoteAddress + ' is allowed');
  }
});

test('http: an unknown route is a stable 404', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  const res = await call(registration, 'GET', '/rea-powerpack/nope');
  assert.equal(res.statusCode, 404);
  const body = res.json;
  assert.equal(body.ok, false);
  assert.equal(body.error.code, 'not_found');
});

test('http: a request outside the prefix is not answered', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  const res = await call(registration, 'GET', '/other/state');
  assert.ok([404, 400].includes(res.statusCode), 'a foreign path is refused, got ' + res.statusCode);
  if (res.body !== '') {
    assert.equal(res.json.ok, false);
    assert.equal(typeof res.json.error.code, 'string');
  }
});

test('http: malformed JSON is bad_json', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  const res = await call(registration, 'POST', '/rea-powerpack/settings', { body: '{ nope' });
  assert.ok(res.statusCode >= 400 && res.statusCode < 500, 'client error, got ' + res.statusCode);
  assert.equal(res.json.ok, false);
  assert.equal(res.json.error.code, 'bad_json');
});

test('http: a bad pin version is rejected with a stable code', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  const res = await call(registration, 'POST', '/rea-powerpack/pin', { body: JSON.stringify({ version: 'latest' }) });
  assert.ok(res.statusCode >= 400 && res.statusCode < 500, 'client error, got ' + res.statusCode);
  assert.equal(res.json.ok, false);
  assert.ok(['bad_request', 'no_such_version', 'registry_timeout', 'registry_unreachable', 'rea_missing'].includes(res.json.error.code), 'stable error code, got ' + res.json.error.code);
});

test('http: settings accepts a valid partial patch', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  const res = await call(registration, 'POST', '/rea-powerpack/settings', { body: JSON.stringify({ updatePolicy: 'manual' }) });
  assert.equal(res.statusCode, 200);
  const body = res.json;
  assert.equal(body.ok, true);
  const settings = body.settings || body.data || body.value;
  assert.ok(settings && typeof settings === 'object', 'the response carries the settings');
  assert.equal(settings.updatePolicy, 'manual');

  const state = await call(registration, 'GET', '/rea-powerpack/state');
  assert.equal(state.json.settings.updatePolicy, 'manual', 'the change is persisted and visible');
});

test('http: every error uses the shared {ok:false,error:{code,message}} envelope', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  const responses = [
    await call(registration, 'GET', '/rea-powerpack/state', { remoteAddress: '8.8.8.8' }),
    await call(registration, 'GET', '/rea-powerpack/unknown-route'),
    await call(registration, 'POST', '/rea-powerpack/settings', { body: '[' }),
  ];
  for (const res of responses) {
    const body = res.json;
    assert.equal(body.ok, false);
    assert.equal(typeof body.error.code, 'string');
    assert.equal(typeof body.error.message, 'string');
    assert.ok(body.error.message.length > 0);
  }
});

test('http: GET /report answers markdown or a stable error', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  const res = await call(registration, 'GET', '/rea-powerpack/report');
  if (res.statusCode === 200) {
    assert.match(String(res.getHeader('content-type')), /text\/markdown/);
    assert.match(res.body, /dsh-rea-powerpack|REA/i);
  } else {
    assert.ok(res.statusCode >= 400, 'a failure is an error status');
    assert.equal(res.json.ok, false);
    assert.equal(typeof res.json.error.code, 'string');
  }
});

test('http: POST /update without a version is rejected before any install', { skip: missing }, async (t) => {
  const { registration } = await boot(t);
  const res = await call(registration, 'POST', '/rea-powerpack/update', { body: JSON.stringify({ version: 'not-semver' }) });
  assert.ok(res.statusCode >= 400 && res.statusCode < 500, 'client error, got ' + res.statusCode);
  assert.equal(res.json.ok, false);
  assert.ok(['bad_request', 'pin_conflict', 'rea_missing', 'no_such_version', 'preflight_failed'].includes(res.json.error.code), 'stable code, got ' + res.json.error.code);
});

// ------------------------------------------------- capability group shapes --
// REA 6.10 answers binary_session with coarse groups by default and with the real
// per-surface groups only for detail:'complete'. Both shapes are normalised, and
// target_required / jeb-provider must not be reported as fixable gaps.

test('index: capability groups are counted from either binary_session shape', { skip: missing }, async () => {
  const mod = await import(pathToFileURL(indexFile).href);
  assert.equal(typeof mod.summarizeAvailability, 'function');
  const nested = {
    result: {
      tool_availability: {
        groups: [
          { names: ['a'], available: true },
          { names: ['b', 'c'], available: false, reason: 'provider_missing', remediation: 'Install x', surface: null },
          { names: ['d'], available: false, reason: 'target_required', surface: 'official' },
          { names: ['e'], available: false, reason: 'provider_missing', remediation: 'JEB', surface: 'jeb-provider' },
        ],
      },
    },
  };
  const summary = mod.summarizeAvailability(nested);
  assert.equal(summary.totalGroups, 4);
  assert.equal(summary.availableGroups, 1);
  assert.deepEqual(summary.byReason, { provider_missing: 2, target_required: 1 });
  assert.equal(summary.gaps.length, 1);
  assert.equal(summary.gaps[0].reason, 'provider_missing');
  assert.equal(summary.gaps[0].remedy, 'Install x');
  assert.equal(summary.gaps[0].count, 2);
  assert.deepEqual(summary.gaps[0].tools, ['b', 'c']);

  const flat = mod.summarizeAvailability({ tool_availability: { groups: [{ available: true }] } });
  assert.equal(flat.totalGroups, 1);
  assert.equal(flat.availableGroups, 1);
  assert.deepEqual(flat.gaps, []);
});

test('index: the complete report scales to the 90-group / 60-available shape', { skip: missing }, async () => {
  const mod = await import(pathToFileURL(indexFile).href);
  const groups = [];
  for (let index = 0; index < 90; index += 1) {
    groups.push(
      index < 60
        ? { names: ['tool-' + index], available: true }
        : { names: ['tool-' + index], available: false, reason: 'target_required', surface: 'group-' + index },
    );
  }
  const summary = mod.summarizeAvailability({ result: { tool_availability: { groups: groups } } });
  assert.equal(summary.totalGroups, 90);
  assert.equal(summary.availableGroups, 60);
  assert.deepEqual(summary.byReason, { target_required: 30 });
  assert.deepEqual(summary.gaps, [], 'a target_required lane is not a broken engine');
});

// Engine routes read the developer machine environment when auto-detecting or
// probing. Clear the engine pointers so each HTTP test starts from the same
// catalog state, and restore whatever was there before.
const ENGINE_ENV_KEYS = [
  'REA_ADB_PATH',
  'REA_JADX_MCP_JAR',
  'GHIDRA_INSTALL_DIR',
  'GHIDRA_DIR',
  'REA_GHIDRA_DIR',
  'REA_WABT_BIN_DIRECTORY',
  'REA_APKTOOL_COMMAND',
];

function cleanEngineEnv(t) {
  const saved = new Map();
  for (const key of ENGINE_ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('http: POST /engines/import registers a manual path and /engines/import/clear restores the automatic path', { skip: missing }, async (t) => {
  useWindowsCatalog(t);
  cleanEngineEnv(t);
  const { home, registration } = await boot(t);
  const tools = join(home, 'tools');
  await mkdir(tools, { recursive: true });
  const jar = join(tools, 'jadx-headless-mcp-0.7.1-all.jar');
  await writeFile(jar, 'placeholder jar');

  const imported = await call(registration, 'POST', '/rea-powerpack/engines/import', {
    body: JSON.stringify({ path: jar }),
  });
  assert.equal(imported.statusCode, 200, imported.body);
  const body = imported.json;
  assert.deepEqual(Object.keys(body).sort(), ['engine', 'ok'], 'import responds with {ok, engine} only');
  assert.equal(body.ok, true);
  assert.equal(body.engine.id, 'jadx');
  assert.equal(body.engine.manual, true);
  assert.equal(body.engine.managed, false);
  assert.equal(body.engine.installable, false);
  assert.equal(body.engine.status, 'ok');
  assert.equal(body.engine.path, jar);
  assert.equal(body.engine.envVar, 'REA_JADX_MCP_JAR');

  const state = await call(registration, 'GET', '/rea-powerpack/state');
  assert.equal(state.statusCode, 200);
  assert.deepEqual(state.json.settings, {
    updatePolicy: 'notify',
    engineRoot: join(home, 'engines'),
    engineRootConfigured: false,
  });
  const jadxRow = state.json.engines.find((engine) => engine.id === 'jadx');
  assert.ok(jadxRow, 'jadx is part of the catalog snapshot');
  assert.equal(jadxRow.manual, true);
  assert.equal(jadxRow.managed, false);
  assert.equal(jadxRow.path, jar);

  const cleared = await call(registration, 'POST', '/rea-powerpack/engines/import/clear', {
    body: JSON.stringify({ id: 'jadx' }),
  });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.equal(cleared.json.ok, true);
  assert.equal(cleared.json.cleared, true);
  assert.equal(cleared.json.engine.id, 'jadx');
  assert.equal(cleared.json.engine.manual, false);
  assert.equal(cleared.json.engine.path, null);
  assert.ok(
    ['missing', 'requires_dependency'].includes(cleared.json.engine.status),
    'after clearing, jadx is back to automatic detection: ' + cleared.json.engine.status,
  );

  const afterClear = await call(registration, 'GET', '/rea-powerpack/state');
  const jadxAfter = afterClear.json.engines.find((engine) => engine.id === 'jadx');
  assert.equal(jadxAfter.manual, false);
  assert.equal(jadxAfter.path, null);

  const again = await call(registration, 'POST', '/rea-powerpack/engines/import/clear', {
    body: JSON.stringify({ id: 'jadx' }),
  });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.json.ok, true);
  assert.equal(again.json.cleared, false, 'clearing an automatically detected engine is a no-op');
  assert.equal(again.json.engine.manual, false);

  const ghidra = join(home, 'ghidra_11.0_PUBLIC');
  await mkdir(join(ghidra, 'support'), { recursive: true });
  await writeFile(join(ghidra, 'support', 'analyzeHeadless.bat'), '@echo off');
  const ghidraImport = await call(registration, 'POST', '/rea-powerpack/engines/import', {
    body: JSON.stringify({ path: ghidra }),
  });
  assert.equal(ghidraImport.statusCode, 200, ghidraImport.body);
  assert.equal(ghidraImport.json.engine.id, 'ghidra');
  assert.equal(ghidraImport.json.engine.manual, true);
  assert.equal(ghidraImport.json.engine.managed, false);
  assert.equal(ghidraImport.json.engine.status, 'external_ok');
  assert.equal(ghidraImport.json.engine.path, ghidra);
  assert.equal(ghidraImport.json.engine.envVar, 'GHIDRA_INSTALL_DIR');

  // With GHIDRA_INSTALL_DIR pointing at the folder, clearing drops the manual
  // record and automatic detection picks the same folder up as detected.
  process.env.GHIDRA_INSTALL_DIR = ghidra;
  const ghidraClear = await call(registration, 'POST', '/rea-powerpack/engines/import/clear', {
    body: JSON.stringify({ id: 'ghidra' }),
  });
  assert.equal(ghidraClear.statusCode, 200, ghidraClear.body);
  assert.equal(ghidraClear.json.cleared, true);
  assert.equal(ghidraClear.json.engine.manual, false);
  assert.equal(ghidraClear.json.engine.status, 'external_ok');
  assert.equal(ghidraClear.json.engine.path, ghidra);

  delete process.env.GHIDRA_INSTALL_DIR;
  const ghidraState = await call(registration, 'GET', '/rea-powerpack/state');
  const ghidraRow = ghidraState.json.engines.find((engine) => engine.id === 'ghidra');
  assert.equal(ghidraRow.manual, false);
  assert.equal(ghidraRow.status, 'external_ok');
  assert.equal(ghidraRow.path, ghidra, 'the detected record keeps the resolved path after the env var is removed');
});

test('http: manual import errors map to coded 400s and uninstall/install protect manual paths', { skip: missing }, async (t) => {
  useWindowsCatalog(t);
  cleanEngineEnv(t);
  const { home, registration } = await boot(t);
  const post = (route, body) => call(registration, 'POST', '/rea-powerpack' + route, { body: JSON.stringify(body) });
  const tools = join(home, 'tools');
  await mkdir(tools, { recursive: true });
  const jar = join(tools, 'jadx-headless-mcp-0.7.1-all.jar');
  await writeFile(jar, 'placeholder jar');
  const notes = join(tools, 'notes.txt');
  await writeFile(notes, 'not a jar');

  const missingPath = await post('/engines/import', {});
  assert.equal(missingPath.statusCode, 400);
  assert.equal(missingPath.json.ok, false);
  assert.equal(missingPath.json.error.code, 'bad_request');
  assert.match(missingPath.json.error.message, /requires a path/);

  const unknownId = await post('/engines/import', { path: jar, id: 'nope' });
  assert.equal(unknownId.statusCode, 400);
  assert.equal(unknownId.json.error.code, 'unknown_engine');

  const nonexistent = await post('/engines/import', { path: join(home, 'missing.jar') });
  assert.equal(nonexistent.statusCode, 400);
  assert.equal(nonexistent.json.error.code, 'no_engine');
  assert.match(nonexistent.json.error.message, /does not exist/);

  const wrongFile = await post('/engines/import', { path: notes, id: 'jadx' });
  assert.equal(wrongFile.statusCode, 400);
  assert.equal(wrongFile.json.error.code, 'bad_request');
  assert.match(wrongFile.json.error.message, /expects a \.jar file/);

  const stillEmpty = await call(registration, 'GET', '/rea-powerpack/state');
  assert.equal(stillEmpty.json.engines.some((engine) => engine.manual), false, 'rejected imports leave no manual record behind');

  const imported = await post('/engines/import', { path: jar });
  assert.equal(imported.statusCode, 200, imported.body);
  assert.equal(imported.json.engine.manual, true);

  const uninstall = await post('/engines/uninstall', { id: 'jadx' });
  assert.equal(uninstall.statusCode, 400);
  assert.equal(uninstall.json.error.code, 'bad_request');
  assert.match(uninstall.json.error.message, /manual path/);
  assert.equal(existsSync(jar), true, 'uninstall never deletes a manually imported file');

  const install = await post('/engines/install', { id: 'jadx' });
  assert.equal(install.statusCode, 400);
  assert.equal(install.json.error.code, 'bad_request');
  assert.match(install.json.error.message, /manual path/);
  assert.equal(existsSync(jar), true, 'install never replaces a manually imported file');

  const afterProtection = await call(registration, 'GET', '/rea-powerpack/state');
  const jadxRow = afterProtection.json.engines.find((engine) => engine.id === 'jadx');
  assert.equal(jadxRow.manual, true);
  assert.equal(jadxRow.path, jar);

  const clearUnknown = await post('/engines/import/clear', { id: 'nope' });
  assert.equal(clearUnknown.statusCode, 400);
  assert.equal(clearUnknown.json.error.code, 'unknown_engine');

  const clearMissing = await post('/engines/import/clear', {});
  assert.equal(clearMissing.statusCode, 400);
  assert.equal(clearMissing.json.error.code, 'bad_request');
  assert.match(clearMissing.json.error.message, /requires an id/);
});

test('http: POST /settings validates engineRoot and /state reports the effective root', { skip: missing }, async (t) => {
  useWindowsCatalog(t);
  cleanEngineEnv(t);
  const { home, registration } = await boot(t);
  const setSettings = (body) => call(registration, 'POST', '/rea-powerpack/settings', { body: JSON.stringify(body) });
  const readState = async () => (await call(registration, 'GET', '/rea-powerpack/state')).json;
  const defaultRoot = join(home, 'engines');

  const relative = await setSettings({ engineRoot: 'relative/path' });
  assert.equal(relative.statusCode, 400);
  assert.equal(relative.json.error.code, 'bad_request');
  assert.match(relative.json.error.message, /absolute directory path/);
  let current = await readState();
  assert.equal(current.settings.engineRoot, defaultRoot);
  assert.equal(current.settings.engineRootConfigured, false);

  const blank = await setSettings({ engineRoot: '   ' });
  assert.equal(blank.statusCode, 400);
  assert.equal(blank.json.error.code, 'bad_request');
  assert.match(blank.json.error.message, /absolute directory path/);

  const numeric = await setSettings({ engineRoot: 123 });
  assert.equal(numeric.statusCode, 400);
  assert.equal(numeric.json.error.code, 'bad_request');
  assert.match(numeric.json.error.message, /absolute directory path or null/);

  const custom = join(home, 'custom-engines');
  const customRes = await setSettings({ engineRoot: custom });
  assert.equal(customRes.statusCode, 200, customRes.body);
  assert.equal(customRes.json.ok, true);
  assert.equal(customRes.json.settings.engineRoot, custom);
  assert.equal(customRes.json.settings.updatePolicy, 'notify');
  current = await readState();
  assert.equal(current.settings.engineRoot, custom);
  assert.equal(current.settings.engineRootConfigured, true);

  // A manual import still works while a custom engine root is configured.
  const tools = join(home, 'tools');
  await mkdir(tools, { recursive: true });
  const jar = join(tools, 'jadx-headless-mcp-0.7.1-all.jar');
  await writeFile(jar, 'placeholder jar');
  const imported = await call(registration, 'POST', '/rea-powerpack/engines/import', {
    body: JSON.stringify({ path: jar }),
  });
  assert.equal(imported.statusCode, 200, imported.body);
  current = await readState();
  assert.equal(current.settings.engineRoot, custom);
  assert.equal(current.engines.find((engine) => engine.id === 'jadx').manual, true);

  const reset = await setSettings({ engineRoot: null });
  assert.equal(reset.statusCode, 200, reset.body);
  assert.equal(reset.json.ok, true);
  assert.equal(reset.json.settings.engineRoot, null);
  current = await readState();
  assert.deepEqual(current.settings, {
    updatePolicy: 'notify',
    engineRoot: defaultRoot,
    engineRootConfigured: false,
  });
});


test('http: issue #2 preserves true exemptions, hides preset rows and reports actual MCP status', { skip: missing }, async (t) => {
  const runtime = '0.4.0-rc.1';
  const rows = [
    { id: 'preset-bash', options: { name: '@deepseek-ai/dsh-tool-bash', disabled: true } },
    { id: 'rea-powerpack-mcp', options: { name: '@deepseek-ai/dsh-mcp-client', config: { serverName: 'rea' } }, fiber: {} },
  ];
  const { home, registration } = await boot(t, { loader: { entries: () => rows } });
  const profile = join(home, 'profiles', 'desktop');
  const resources = join(home, 'resources');
  const runtimeDir = join(resources, 'app.asar', 'dsh');
  await mkdir(runtimeDir, { recursive: true });
  await writeFile(join(runtimeDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: runtime }));
  const descriptor = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
  Object.defineProperty(process, 'resourcesPath', { value: resources, configurable: true });
  t.after(() => {
    if (descriptor) Object.defineProperty(process, 'resourcesPath', descriptor);
    else delete process.resourcesPath;
  });
  const dependencies = { 'dsh-bili-watch': '0.4.24', 'dsh-scout': '0.9.6' };
  for (const [name, version] of Object.entries(dependencies)) {
    const directory = join(profile, 'node_modules', name);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'package.json'), JSON.stringify({ name, version, engines: { dsh: '<0.4.0-0' } }));
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify({ dependencies }));
  await writeFile(join(profile, 'compatibility.json'), JSON.stringify({
    'dsh-bili-watch@0.4.24': [runtime], 'dsh-scout@0.9.6': [runtime],
  }));
  const compat = await call(registration, 'GET', '/rea-powerpack/compat');
  assert.equal(compat.statusCode, 200);
  const body = compat.json;
  assert.equal(body.ok, true);
  assert.equal(body.exempted, 2);
  assert.equal(body.blocking, 0);
  assert.equal(body.rows.some(row => row.id === 'preset-bash'), false);
  assert.ok(body.issues.every(issue => issue.remedy === null));
  assert.doesNotMatch(body.advice, /apply each remedy/);
  const state = await call(registration, 'GET', '/rea-powerpack/state');
  assert.equal(state.statusCode, 200);
  assert.deepEqual(state.json.compat.issues, body.issues);
  assert.equal(state.json.mcp.disabled, false);
  const report = await call(registration, 'GET', '/rea-powerpack/report');
  assert.equal(report.statusCode, 200);
  assert.match(report.body, /dsh-bili-watch 0\.4\.24.*exempted.*check upstream/);
  assert.match(report.body, /dsh-scout 0\.9\.6.*exempted.*check upstream/);
  assert.doesNotMatch(report.body, /preset-bash|dsh-bili-watch@0\.4\.0-rc\.1|dsh-scout@0\.4\.0-rc\.1/);

  rows[1].options.disabled = true;
  const disabledState = await call(registration, 'GET', '/rea-powerpack/state');
  assert.equal(disabledState.json.mcp.disabled, true);
  assert.equal(disabledState.json.compat.ok, true);
  const disabledReport = await call(registration, 'GET', '/rea-powerpack/report');
  assert.match(disabledReport.body, /mcp row disabled: cause unknown/);
});
