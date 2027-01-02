import { useWindowsCatalog } from './windows-fixture.mjs';
// State-file and environment tests. Every path lives under os.tmpdir(); the
// real profile and the user's home are never touched, and no child process is
// started.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_SETTINGS,
  clearImportedEngine,
  composeEnv,
  detect,
  engineRoot,
  engineStatus,
  importEngine,
  installEngine,
  isWritable,
  powerpackHome,
  readManifest,
  readSettings,
  readState,
  settingsPath,
  uninstallEngine,
  verifyAll,
  writeManifest,
  writeSettings,
  writeState,
} from '../lib/engines.js';

const saved = {
  home: process.env.REA_POWERPACK_HOME,
  localAppData: process.env.LOCALAPPDATA,
  adb: process.env.REA_ADB_PATH,
  jadx: process.env.REA_JADX_MCP_JAR,
  ghidra: process.env.REA_GHIDRA_DIR,
};

function restoreEnv() {
  for (const [key, value] of [
    ['REA_POWERPACK_HOME', saved.home],
    ['LOCALAPPDATA', saved.localAppData],
    ['REA_ADB_PATH', saved.adb],
    ['REA_JADX_MCP_JAR', saved.jadx],
    ['REA_GHIDRA_DIR', saved.ghidra],
  ]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function tempHome() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rpp-home-'));
  return dir;
}

/** A manifest record with the normalised shape readManifest returns. */
function record(overrides) {
  return Object.assign(
    {
      id: 'x',
      name: 'x',
      tier: 1,
      version: null,
      path: null,
      envVar: null,
      pathPrepend: false,
      sha256: null,
      verified: false,
      rawVersionOutput: null,
      installedAt: null,
      source: 'test',
    },
    overrides,
  );
}

test.after(function afterAll() {
  restoreEnv();
});

test('powerpackHome honours REA_POWERPACK_HOME and resolves every target platform', async function () {
  const configured = await tempHome();
  assert.equal(powerpackHome('C:\\profile', 'win32', { REA_POWERPACK_HOME: configured }), path.resolve(configured));
  assert.ok(
    powerpackHome('C:\\profile', 'win32', { REA_POWERPACK_HOME: '   ' }).endsWith(path.join('AppData', 'Local', 'rea-powerpack')),
    'a blank override falls through to the platform default',
  );
  const local = await tempHome();
  assert.equal(powerpackHome('C:\\profile', 'win32', { LOCALAPPDATA: local }), path.join(local, 'rea-powerpack'));
  assert.equal(
    powerpackHome('C:\\profile', 'darwin', {}),
    path.join(os.homedir(), 'Library', 'Application Support', 'rea-powerpack'),
  );
  const state = await tempHome();
  assert.equal(powerpackHome('C:\\profile', 'linux', { XDG_STATE_HOME: state }), path.join(state, 'rea-powerpack'));
  assert.equal(
    powerpackHome('C:\\profile', 'linux', {}),
    path.join(os.homedir(), '.local', 'state', 'rea-powerpack'),
  );
});
test('engineRoot defaults under the home and accepts an absolute override', async function () {
  const home = await tempHome();
  const custom = await tempHome();
  assert.equal(engineRoot(home, {}), path.join(home, 'engines'));
  assert.equal(engineRoot(home, { engineRoot: custom }), path.resolve(custom));
  assert.equal(engineRoot(home, { engineRoot: 'relative/engines' }), path.join(home, 'engines'));
  assert.equal(engineRoot(home, { engineRoot: null }), path.join(home, 'engines'));
});

test('manifest: absent file yields the documented empty shape', async function () {
  const home = await tempHome();
  const manifest = await readManifest(home);
  assert.deepEqual(manifest, {
    version: 1,
    root: path.join(home, 'engines'),
    updatedAt: null,
    engines: [],
  });
});

test('manifest: round-trips records and normalises unknown fields', async function () {
  const home = await tempHome();
  const written = await writeManifest(home, {
    root: path.join(home, 'engines'),
    engines: [
      record({ id: 'adb', name: 'Android Platform Tools', path: 'C:\\engines\\adb.exe', verified: true, version: '35.0.1' }),
      record({ id: 'python', tier: 1, pathPrepend: true, extraEnv: { REA_X: '1' }, source: 'winget' }),
      { id: 'junk' },
    ],
  });
  assert.equal(written.version, 1);
  assert.equal(written.engines.length, 3, 'any record with a string id is kept');
  assert.match(written.updatedAt, /^\d{4}-\d{2}-\d{2}T/);

  const reread = await readManifest(home);
  assert.equal(reread.version, 1);
  assert.equal(reread.updatedAt, written.updatedAt);
  assert.deepEqual(
    reread.engines.map(function id(item) {
      return item.id;
    }),
    ['adb', 'python', 'junk'],
  );
  const adb = reread.engines[0];
  assert.equal(adb.path, 'C:\\engines\\adb.exe');
  assert.equal(adb.verified, true);
  assert.equal(adb.version, '35.0.1');
  assert.equal(adb.extraEnv, undefined);
  const python = reread.engines[1];
  assert.equal(python.pathPrepend, true);
  assert.equal(python.source, 'winget');
  assert.equal(python.tier, 1);
  assert.equal(python.name, 'x', 'the provided name is preserved');
  const junk = reread.engines[2];
  assert.equal(junk.tier, 2, 'a missing tier defaults to two');
  assert.equal(junk.verified, false);
  assert.equal(junk.name, 'junk');
});

test('manifest: a corrupt file reads as empty instead of throwing', async function () {
  const home = await tempHome();
  await fs.writeFile(path.join(home, 'engines.json'), '{not json', 'utf8');
  const manifest = await readManifest(home);
  assert.equal(manifest.version, 1);
  assert.deepEqual(manifest.engines, []);
});

test('state files: settings merge over defaults and clamp out-of-range values', async function () {
  const home = await tempHome();
  assert.deepEqual(await readSettings(home), DEFAULT_SETTINGS);
  const merged = await writeSettings(home, {
    updatePolicy: 'auto-idle',
    toolTimeoutMs: 10,
    checkIntervalHours: 9999,
    engineRoot: path.join(home, 'custom'),
  });
  assert.equal(merged.updatePolicy, 'auto-idle');
  assert.equal(merged.toolTimeoutMs, DEFAULT_SETTINGS.toolTimeoutMs, 'too-small timeout is ignored');
  assert.equal(merged.checkIntervalHours, 24 * 7, 'interval clamps to one week');
  assert.equal(merged.engineRoot, path.join(home, 'custom'));
  assert.equal(merged.locale, 'auto');

  const reread = await readSettings(home);
  assert.deepEqual(reread, merged);

  const rejected = await writeSettings(home, { updatePolicy: 'always', locale: 'fr', engineRoot: null });
  assert.equal(rejected.updatePolicy, 'auto-idle', 'unknown policy is ignored');
  assert.equal(rejected.locale, 'auto', 'unknown locale is ignored');
  assert.equal(rejected.engineRoot, null, 'null clears the override');
});

test('state files: state.json merges lastDoctor and lastReload', async function () {
  const home = await tempHome();
  assert.deepEqual(await readState(home), { lastDoctor: null, lastReload: null });
  const doctor = { at: '2026-10-01T00:00:00.000Z', toolCount: 200, availableGroups: 6, totalGroups: 6 };
  await writeState(home, { lastDoctor: doctor });
  const afterDoctor = await writeState(home, { lastReload: { at: '2026-10-02T00:00:00.000Z', ok: true, mode: 'hot' } });
  assert.deepEqual(afterDoctor.lastDoctor, doctor);
  assert.equal(afterDoctor.lastReload.mode, 'hot');
  const reread = await readState(home);
  assert.deepEqual(reread.lastDoctor, doctor);
  assert.equal(reread.lastReload.ok, true);
});

test('isWritable reports a writable directory and a blocked one', async function () {
  const home = await tempHome();
  assert.equal(await isWritable(home), true);
  const file = path.join(home, 'not-a-directory');
  await fs.writeFile(file, 'x', 'utf8');
  const blocked = await isWritable(file);
  assert.equal(typeof blocked, 'boolean');
});

test('composeEnv: an empty manifest reports every tier 0/1 engine as missing', async function () {
  const home = await tempHome();
  for (const key of ['REA_ADB_PATH', 'REA_JADX_MCP_JAR', 'REA_GHIDRA_DIR']) delete process.env[key];
  const composed = await composeEnv(home, {}, 'win32');
  assert.deepEqual(composed.env, {});
  assert.deepEqual(composed.pathPrepend, []);
  assert.deepEqual(composed.missing, ['java', 'ghidra', 'adb', 'apktool', 'jadx', 'wabt', 'python', 'frida']);
  assert.equal(composed.root, path.join(home, 'engines'));
  assert.deepEqual(composed.warnings, []);
});

test('composeEnv: verified records publish env vars in manifest order', async function () {
  const home = await tempHome();
  const jars = path.join(home, 'engines', 'jadx');
  const tools = path.join(home, 'engines', 'platform-tools');
  const scripts = path.join(home, 'engines', 'python', 'Scripts');
  const jdk = path.join(home, 'engines', 'jdk');
  for (const dir of [jars, tools, scripts, jdk]) await fs.mkdir(dir, { recursive: true });
  const jar = path.join(jars, 'jadx.jar');
  const adbExe = path.join(tools, 'adb.exe');
  const pythonExe = path.join(home, 'engines', 'python', 'python.exe');
  await fs.writeFile(jar, 'jar', 'utf8');
  await fs.writeFile(adbExe, 'exe', 'utf8');
  await fs.writeFile(pythonExe, 'exe', 'utf8');

  await writeManifest(home, {
    engines: [
      record({ id: 'jadx', envVar: 'REA_JADX_MCP_JAR', path: jar, verified: true }),
      record({ id: 'adb', envVar: 'REA_ADB_PATH', path: adbExe, verified: true }),
      record({ id: 'python', pathPrepend: true, path: pythonExe, verified: true }),
      record({ id: 'java', envVar: 'JAVA_HOME', path: jdk, verified: true }),
      record({ id: 'frida', pathPrepend: true, path: path.join(scripts, 'frida-ps.exe'), verified: true }),
    ],
  });
  for (const key of ['REA_ADB_PATH', 'REA_JADX_MCP_JAR', 'JAVA_HOME']) delete process.env[key];

  const composed = await composeEnv(home, {}, 'win32');
  assert.equal(composed.env.REA_JADX_MCP_JAR, jar);
  assert.equal(composed.env.REA_ADB_PATH, adbExe);
  assert.equal(composed.env.JAVA_HOME, jdk, 'a directory envKind exports the directory');
  assert.deepEqual(composed.pathPrepend, [
    path.dirname(pythonExe),
    path.join(home, 'engines', 'python', 'Scripts'),
  ]);
  assert.ok(!composed.missing.includes('jadx'));
  assert.ok(!composed.missing.includes('adb'));
  assert.ok(!composed.missing.includes('python'));
  assert.ok(composed.missing.includes('ghidra'), 'unverified engines stay missing');
});

test('composeEnv: pathPrepend dedupes case-insensitively and keeps first order', async function () {
  const home = await tempHome();
  const scripts = path.join(home, 'engines', 'python', 'Scripts');
  await fs.mkdir(scripts, { recursive: true });
  await writeManifest(home, {
    engines: [
      record({ id: 'python', pathPrepend: true, path: path.join(home, 'engines', 'python', 'python.exe'), verified: true }),
      record({ id: 'frida', pathPrepend: true, path: path.join(scripts, 'frida-ps.exe'), verified: true }),
      record({ id: 'mitmproxy', pathPrepend: true, path: path.join(scripts, 'mitmdump.exe'), verified: true }),
    ],
  });
  const composed = await composeEnv(home, {}, 'win32');
  assert.equal(composed.pathPrepend.length, 2, 'the Scripts directory appears once');
  assert.equal(composed.pathPrepend[0], path.join(home, 'engines', 'python'));
  assert.equal(composed.pathPrepend[1], scripts);
});

test('composeEnv: a user-set env var wins and is reported instead of overwritten', async function () {
  const home = await tempHome();
  const jar = path.join(home, 'jadx.jar');
  await fs.writeFile(jar, 'jar', 'utf8');
  await writeManifest(home, {
    engines: [record({ id: 'jadx', envVar: 'REA_JADX_MCP_JAR', path: jar, verified: true })],
  });
  const mine = path.join(home, 'my-jadx.jar');
  process.env.REA_JADX_MCP_JAR = mine;
  try {
    const composed = await composeEnv(home, {}, 'win32');
    assert.equal(composed.env.REA_JADX_MCP_JAR, undefined, 'the composed env does not shadow the user');
    assert.equal(process.env.REA_JADX_MCP_JAR, mine, 'the process environment is untouched');
    assert.equal(composed.env.REA_POWERPACK_OVERRIDES, 'REA_JADX_MCP_JAR');
  } finally {
    delete process.env.REA_JADX_MCP_JAR;
  }
});

test('composeEnv: a manual path overrides user-set environment variables', async function () {
  const home = await tempHome();
  const jdk = path.join(home, 'manual-jdk');
  const jar = path.join(home, 'manual-jadx.jar');
  const adbExe = path.join(home, 'manual-adb.exe');
  for (const file of [jar, adbExe]) await fs.writeFile(file, 'x', 'utf8');
  await fs.mkdir(jdk, { recursive: true });
  await writeManifest(home, {
    engines: [
      record({ id: 'java', envVar: 'JAVA_HOME', path: jdk, verified: true, source: 'manual' }),
      record({ id: 'jadx', envVar: 'REA_JADX_MCP_JAR', path: jar, verified: true, source: 'manual' }),
      record({ id: 'adb', envVar: 'REA_ADB_PATH', path: adbExe, verified: true, source: 'manual' }),
    ],
  });
  const previous = {
    JAVA_HOME: process.env.JAVA_HOME,
    REA_JADX_MCP_JAR: process.env.REA_JADX_MCP_JAR,
    REA_ADB_PATH: process.env.REA_ADB_PATH,
  };
  process.env.JAVA_HOME = path.join(home, 'user-jdk');
  process.env.REA_JADX_MCP_JAR = path.join(home, 'user-jadx.jar');
  process.env.REA_ADB_PATH = path.join(home, 'user-adb.exe');
  try {
    const composed = await composeEnv(home, {}, 'win32');
    assert.equal(composed.env.JAVA_HOME, jdk, 'a manual directory path wins over JAVA_HOME');
    assert.equal(composed.env.REA_JADX_MCP_JAR, jar, 'a manual file path wins over REA_*');
    assert.equal(composed.env.REA_ADB_PATH, adbExe);
    assert.equal(composed.env.REA_POWERPACK_OVERRIDES, undefined, 'nothing was kept from the user');
    assert.equal(process.env.JAVA_HOME, path.join(home, 'user-jdk'), 'the process environment is untouched');
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('composeEnv: extraEnv is honoured before verified env vars and never shadows the user', async function () {
  const home = await tempHome();
  process.env.REA_GHIDRA_DIR = 'C:\\user-ghidra';
  try {
    await writeManifest(home, {
      engines: [
        record({ id: 'ghidra', extraEnv: { REA_GHIDRA_DIR: 'C:\\managed-ghidra', REA_EXTRA: 'yes' } }),
      ],
    });
    const composed = await composeEnv(home, {}, 'win32');
    assert.equal(composed.env.REA_GHIDRA_DIR, undefined, 'the user variable wins');
    assert.equal(composed.env.REA_EXTRA, 'yes', 'unclaimed extraEnv keys are exported');
  } finally {
    delete process.env.REA_GHIDRA_DIR;
  }
});

test('composeEnv: a verified record without a path warns instead of guessing', async function () {
  const home = await tempHome();
  await writeManifest(home, {
    engines: [record({ id: 'wabt', envVar: 'REA_WABT_BIN_DIRECTORY', path: null, verified: true })],
  });
  delete process.env.REA_WABT_BIN_DIRECTORY;
  const composed = await composeEnv(home, {}, 'win32');
  assert.equal(composed.env.REA_WABT_BIN_DIRECTORY, undefined);
  assert.equal(composed.warnings.length, 1);
  assert.match(composed.warnings[0], /wabt/);
});
// ------------------------------------------------- manual engine paths --

const CLEAN_ENV_KEYS = [
  'PATH',
  'JAVA_HOME',
  'GHIDRA_INSTALL_DIR',
  'GHIDRA_DIR',
  'REA_GHIDRA_DIR',
  'REA_ADB_PATH',
  'REA_JADX_MCP_JAR',
  'REA_WABT_BIN_DIRECTORY',
  'REA_APKTOOL_COMMAND',
  'LOCALAPPDATA',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'REA_POWERPACK_HOME',
];

/** Run fn with every engine-discovery environment variable cleared. */
async function withCleanEnv(fn) {
  const previous = new Map(CLEAN_ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of CLEAN_ENV_KEYS) delete process.env[key];
  try {
    return await fn();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function withHome(fn) {
  const home = await tempHome();
  try {
    return await fn(home);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
}

async function touch(filePath, content = '') {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
  return filePath;
}

/** A fake java installation so jadx never flips to requires_dependency. */
async function fakeJava(home) {
  const jdk = path.join(home, 'jdk');
  await touch(path.join(jdk, 'bin', 'javac.exe'), 'MZ');
  process.env.JAVA_HOME = jdk;
  return jdk;
}

const adbPass = async function adbPass() {
  return { stdout: 'Android Debug Bridge version 1.0.41\n', stderr: '' };
};

const adbFail = async function adbFail() {
  throw new Error('adb probe exploded');
};

test('settings: engineRoot accepts absolute paths and env expansion, rejects relative and empty values', async function () {
  await withHome(async function (home) {
    const custom = path.join(home, 'custom-engines');
    const initial = await readSettings(home);
    assert.equal(initial.engineRoot, null, 'the default is the automatic root');
    assert.equal(engineRoot(home, initial), path.join(home, 'engines'));

    const written = await writeSettings(home, { engineRoot: custom });
    assert.equal(written.engineRoot, custom);
    assert.equal((await readSettings(home)).engineRoot, custom);
    assert.equal(engineRoot(home, await readSettings(home)), custom);
    assert.equal(existsSync(custom), false, 'configuring a root does not create it');

    process.env.RPP_TEST_ROOT = path.join(home, 'from-env');
    try {
      const expanded = await writeSettings(home, { engineRoot: '%RPP_TEST_ROOT%' });
      assert.equal(expanded.engineRoot, path.join(home, 'from-env'));
    } finally {
      delete process.env.RPP_TEST_ROOT;
    }

    await assert.rejects(
      () => writeSettings(home, { engineRoot: 'relative/engines' }),
      (error) => error.code === 'bad_request' && /absolute/.test(error.message),
    );
    await assert.rejects(
      () => writeSettings(home, { engineRoot: '   ' }),
      (error) => error.code === 'bad_request' && /absolute/.test(error.message),
    );
    assert.equal(
      (await readSettings(home)).engineRoot,
      path.join(home, 'from-env'),
      'a rejected patch leaves the previous root in place',
    );

    await writeSettings(home, { engineRoot: null });
    assert.equal((await readSettings(home)).engineRoot, null);
    assert.equal(engineRoot(home, await readSettings(home)), path.join(home, 'engines'));

    // A hand-edited relative value is ignored rather than resolved against cwd.
    await fs.writeFile(settingsPath(home), JSON.stringify({ engineRoot: 'relative/engines' }) + '\n');
    const handEdited = await readSettings(home);
    assert.equal(handEdited.engineRoot, null);
    assert.equal(engineRoot(home, handEdited), path.join(home, 'engines'));
  });
});

test('detect: a manual record is authoritative, never managed and never auto-installable', async function () {
  await withCleanEnv(async function () {
    await withHome(async function (home) {
      const jdk = await fakeJava(home);
      const root = path.join(home, 'engines');

      // Non-manual comparison: an absent installable engine is installable.
      const empty = await detect(home, {}, 'win32', { root, engines: [] });
      const emptyAdb = engineStatus(empty.statuses.find((entry) => entry.spec.id === 'adb'));
      assert.equal(emptyAdb.status, 'missing');
      assert.equal(emptyAdb.manual, false);
      assert.equal(emptyAdb.installable, true);
      assert.equal(emptyAdb.managed, false);
      const emptyJadx = engineStatus(empty.statuses.find((entry) => entry.spec.id === 'jadx'));
      assert.equal(emptyJadx.status, 'missing', 'java is present through JAVA_HOME');
      assert.equal(emptyJadx.manual, false);
      assert.equal(emptyJadx.installable, true);

      const manualGhidra = path.join(root, 'ghidra');
      await touch(path.join(manualGhidra, 'support', 'analyzeHeadless.bat'), '@echo off');
      const envGhidra = path.join(home, 'env-ghidra');
      await touch(path.join(envGhidra, 'support', 'analyzeHeadless.bat'), '@echo off');
      process.env.GHIDRA_INSTALL_DIR = envGhidra;
      const adbExe = await touch(path.join(root, 'platform-tools', 'adb.exe'), 'MZ');
      const managedJadx = await touch(path.join(root, 'jadx', 'jadx-headless-mcp-0.7.1-all.jar'), 'PK');

      const manualManifest = {
        root,
        engines: [
          record({ id: 'ghidra', name: 'Ghidra', tier: 2, path: manualGhidra, envVar: 'GHIDRA_INSTALL_DIR', verified: true, source: 'manual' }),
          record({ id: 'adb', name: 'Android Platform Tools (adb)', tier: 1, path: adbExe, envVar: 'REA_ADB_PATH', verified: true, source: 'manual' }),
          record({ id: 'jadx', name: 'JADX headless MCP', tier: 2, path: managedJadx, envVar: 'REA_JADX_MCP_JAR', verified: false, source: 'manual' }),
        ],
      };
      const manual = await detect(home, {}, 'win32', manualManifest);
      const row = (id) => engineStatus(manual.statuses.find((entry) => entry.spec.id === id));

      const gh = row('ghidra');
      assert.equal(gh.manual, true);
      assert.equal(gh.status, 'external_ok');
      assert.equal(gh.path, manualGhidra, 'the manual path wins over GHIDRA_INSTALL_DIR');
      assert.equal(gh.managed, false);
      assert.equal(gh.installable, false);

      const adb = row('adb');
      assert.equal(adb.manual, true);
      assert.equal(adb.status, 'ok');
      assert.equal(adb.path, adbExe);
      assert.equal(adb.managed, false, 'a manual path under the engine root is still not managed');
      assert.equal(adb.installable, false);

      const jadx = row('jadx');
      assert.equal(jadx.manual, true);
      assert.equal(jadx.status, 'broken', 'a manual record whose probe failed reports broken while it still exists');
      assert.equal(jadx.path, managedJadx);
      assert.equal(jadx.managed, false);
      assert.equal(jadx.installable, false);
      assert.equal(jadx.path, managedJadx);

      // A stale manual path never falls back to env vars or the managed root.
      process.env.REA_JADX_MCP_JAR = managedJadx;
      const staleManifest = {
        root,
        engines: [
          record({ id: 'ghidra', name: 'Ghidra', tier: 2, path: path.join(home, 'gone-ghidra'), envVar: 'GHIDRA_INSTALL_DIR', verified: true, source: 'manual' }),
          record({ id: 'jadx', name: 'JADX headless MCP', tier: 2, path: path.join(home, 'gone-jadx.jar'), envVar: 'REA_JADX_MCP_JAR', verified: true, source: 'manual' }),
        ],
      };
      const stale = await detect(home, {}, 'win32', staleManifest);
      const staleGh = engineStatus(stale.statuses.find((entry) => entry.spec.id === 'ghidra'));
      assert.equal(staleGh.path, null, 'a stale manual path never falls back to GHIDRA_INSTALL_DIR or the managed root');
      assert.equal(staleGh.status, 'external_missing');
      assert.equal(staleGh.manual, true);
      assert.equal(staleGh.installable, false);
      const staleJadx = engineStatus(stale.statuses.find((entry) => entry.spec.id === 'jadx'));
      assert.equal(staleJadx.path, null, 'a stale manual path never falls back to REA_JADX_MCP_JAR');
      assert.equal(staleJadx.status, 'broken');
      assert.equal(staleJadx.manual, true);
      assert.equal(staleJadx.installable, false);
      assert.equal(staleJadx.managed, false);

      // With no manual record the same managed files are reported as managed.
      delete process.env.GHIDRA_INSTALL_DIR;
      delete process.env.REA_JADX_MCP_JAR;
      delete process.env.JAVA_HOME;
      void jdk;
      const auto = await detect(home, {}, 'win32', { root, engines: [] });
      const autoAdb = engineStatus(auto.statuses.find((entry) => entry.spec.id === 'adb'));
      assert.equal(autoAdb.status, 'ok');
      assert.equal(autoAdb.manual, false);
      assert.equal(autoAdb.managed, true);
      assert.equal(autoAdb.installable, false);
      const autoJadx = engineStatus(auto.statuses.find((entry) => entry.spec.id === 'jadx'));
      assert.equal(autoJadx.status, 'ok');
      assert.equal(autoJadx.manual, false);
      assert.equal(autoJadx.managed, true);
    });
  });
});

test('verifyAll: probe-less engines persist verified records and composeEnv exports them', async function () {
  await withCleanEnv(async function () {
    await withHome(async function (home) {
      const root = path.join(home, 'engines');
      const ghidraDir = path.join(home, 'ghidra-install');
      await touch(path.join(ghidraDir, 'support', 'analyzeHeadless.bat'), '@echo off');
      const jar = await touch(path.join(root, 'jadx', 'jadx-headless-mcp-0.7.1-all.jar'), 'PK');
      process.env.GHIDRA_INSTALL_DIR = ghidraDir;

      const verified = await verifyAll(home, {}, { platform: 'win32' });
      assert.equal(verified.ok, true);
      assert.equal(verified.root, root);
      const manifest = await readManifest(home);
      assert.equal(manifest.root, root);
      const ghidraRec = manifest.engines.find((item) => item.id === 'ghidra');
      const jadxRec = manifest.engines.find((item) => item.id === 'jadx');
      assert.equal(ghidraRec.source, 'detected');
      assert.equal(ghidraRec.verified, true);
      assert.equal(ghidraRec.path, ghidraDir);
      assert.equal(jadxRec.source, 'detected');
      assert.equal(jadxRec.verified, true);
      assert.equal(jadxRec.path, jar);
      const results = new Map(verified.results.map((item) => [item.id, item]));
      assert.equal(results.get('ghidra').verified, true);
      assert.equal(results.get('ghidra').path, ghidraDir);
      assert.equal(results.get('jadx').verified, true);
      assert.equal(results.get('jadx').path, jar);

      delete process.env.GHIDRA_INSTALL_DIR;
      const composed = await composeEnv(home, {}, 'win32');
      assert.equal(composed.env.GHIDRA_INSTALL_DIR, ghidraDir);
      assert.equal(composed.env.REA_JADX_MCP_JAR, jar);

      // Removing the jar unverifies only jadx; ghidra is left exported.
      await fs.rm(jar);
      const partial = await verifyAll(home, {}, { platform: 'win32', ids: ['jadx'] });
      const partialResults = new Map(partial.results.map((item) => [item.id, item]));
      assert.equal(partialResults.get('jadx').verified, false);
      assert.equal(partialResults.get('jadx').path, null);
      assert.equal(partialResults.get('ghidra').skipped, true);
      const after = await readManifest(home);
      assert.equal(after.engines.find((item) => item.id === 'jadx').verified, false);
      assert.equal(after.engines.find((item) => item.id === 'ghidra').verified, true);
      const composedAfter = await composeEnv(home, {}, 'win32');
      assert.equal(composedAfter.env.REA_JADX_MCP_JAR, undefined);
      assert.equal(composedAfter.env.GHIDRA_INSTALL_DIR, ghidraDir);
    });
  });
});

test('importEngine: JADX imports are validated, recorded as manual and resolved from files, folders or auto-detection', async function (t) {
  useWindowsCatalog(t);
  await withCleanEnv(async function () {
    await withHome(async function (home) {
      await fakeJava(home);
      const jar = await touch(path.join(home, 'tools', 'jadx-headless-mcp-0.7.1-all.jar'), 'PK');

      const explicit = await importEngine(home, {}, { path: jar });
      assert.equal(explicit.ok, true);
      assert.equal(explicit.engine.id, 'jadx');
      assert.equal(explicit.engine.status, 'ok');
      assert.equal(explicit.engine.manual, true);
      assert.equal(explicit.engine.managed, false);
      assert.equal(explicit.engine.installable, false);
      assert.equal(explicit.engine.path, jar);
      assert.equal(explicit.engine.envVar, 'REA_JADX_MCP_JAR');
      let stored = (await readManifest(home)).engines.find((item) => item.id === 'jadx');
      assert.equal(stored.source, 'manual');
      assert.equal(stored.verified, true);
      assert.equal(stored.path, jar);

      const explicitId = await importEngine(home, {}, { path: jar, id: 'jadx' });
      assert.equal(explicitId.engine.path, jar);
      const folder = path.join(home, 'jadx-folder');
      await touch(path.join(folder, 'README.md'), '# jadx');
      const nestedJar = await touch(path.join(folder, 'lib', 'jadx-headless-mcp-0.7.1-all.jar'), 'PK');
      const fromFolder = await importEngine(home, {}, { path: folder });
      assert.equal(fromFolder.engine.id, 'jadx');
      assert.equal(fromFolder.engine.path, nestedJar, 'a folder resolves to the jar inside it');

      // A relative path, a missing path and an unknown id are rejected.
      await assert.rejects(
        () => importEngine(home, {}, { path: 'tools/jadx.jar' }),
        (error) => error.code === 'bad_request' && /absolute/.test(error.message),
      );
      await assert.rejects(
        () => importEngine(home, {}, { path: path.join(home, 'nope.jar') }),
        (error) => error.code === 'no_engine' && /does not exist/i.test(error.message),
      );
      await assert.rejects(
        () => importEngine(home, {}, { path: jar, id: 'no-such-engine' }),
        (error) => error.code === 'unknown_engine',
      );
      await assert.rejects(
        () => importEngine(home, {}, { path: '' }),
        (error) => error.code === 'bad_request',
      );

      // Anything that is not a .jar named after jadx is refused instead of
      // being registered as a verified jar path, even with an explicit id.
      const wrongNotes = await touch(path.join(home, 'wrong', 'notes.txt'), 'hello');
      const wrongRandomJar = await touch(path.join(home, 'wrong', 'random.jar'), 'PK');
      const wrongExe = await touch(path.join(home, 'wrong', 'jadx.exe'), 'MZ');
      const wrongText = await touch(path.join(home, 'wrong', 'jadx-headless.jar.txt'), 'PK');
      for (const badPath of [wrongNotes, wrongRandomJar, wrongExe, wrongText]) {
        await assert.rejects(
          () => importEngine(home, {}, { path: badPath, id: 'jadx' }),
          (error) => error.code === 'bad_request' && /expects a \.jar file whose name contains "jadx"/.test(error.message),
          'rejects ' + path.basename(badPath),
        );
      }
      const wrongDir = path.join(home, 'not-jadx');
      await touch(path.join(wrongDir, 'README.md'), '# nothing here');
      await assert.rejects(
        () => importEngine(home, {}, { path: wrongDir, id: 'jadx' }),
        (error) => error.code === 'bad_request' && /Could not find JADX headless MCP/.test(error.message),
      );
      await assert.rejects(
        () => importEngine(home, {}, { path: wrongDir }),
        (error) => error.code === 'no_engine' && /No catalog engine matches/.test(error.message),
      );

      stored = (await readManifest(home)).engines.find((item) => item.id === 'jadx');
      assert.equal(stored.path, nestedJar, 'rejected imports leave the manifest untouched');
      assert.equal(stored.verified, true);
    });
  });
});

test('importEngine: directory engines resolve root, marker child and parent folders; ambiguity and mismatches are rejected', async function (t) {
  useWindowsCatalog(t);
  await withCleanEnv(async function () {
    await withHome(async function (home) {
      await fakeJava(home);
      const ghidraRoot = path.join(home, 'ghidra_11.0_PUBLIC');
      const bat = await touch(path.join(ghidraRoot, 'support', 'analyzeHeadless.bat'), '@echo off');

      // 1. the engine root folder itself
      const direct = await importEngine(home, {}, { path: ghidraRoot, id: 'ghidra' });
      assert.equal(direct.engine.id, 'ghidra');
      assert.equal(direct.engine.path, ghidraRoot);
      assert.equal(direct.engine.status, 'external_ok');
      assert.equal(direct.engine.manual, true);
      assert.equal(direct.engine.managed, false);
      assert.equal(direct.engine.installable, false);
      assert.equal(direct.engine.envVar, 'GHIDRA_INSTALL_DIR');
      let stored = (await readManifest(home)).engines.find((item) => item.id === 'ghidra');
      assert.equal(stored.source, 'manual');
      assert.equal(stored.verified, true);
      assert.equal(stored.path, ghidraRoot);

      // 2. a file inside the installation walks up to its root
      const fromBat = await importEngine(home, {}, { path: bat });
      assert.equal(fromBat.engine.id, 'ghidra');
      assert.equal(fromBat.engine.path, ghidraRoot);

      // 3. a parent folder that contains exactly one installation resolves to it
      const parent = path.join(home, 'toolchains');
      const nestedRoot = path.join(parent, 'ghidra_11.0_PUBLIC');
      await touch(path.join(nestedRoot, 'support', 'analyzeHeadless.bat'), '@echo off');
      const fromParent = await importEngine(home, {}, { path: parent });
      assert.equal(fromParent.engine.id, 'ghidra');
      assert.equal(fromParent.engine.path, nestedRoot);

      // A parent hosting two installations is ambiguous.
      const ambiguous = path.join(home, 'two-ghidras');
      await touch(path.join(ambiguous, 'one', 'support', 'analyzeHeadless.bat'), '@echo off');
      await touch(path.join(ambiguous, 'two', 'support', 'analyzeHeadless.bat'), '@echo off');
      await assert.rejects(
        () => importEngine(home, {}, { path: ambiguous, id: 'ghidra' }),
        (error) => error.code === 'bad_request' && /more than one Ghidra/i.test(error.message),
        'two installations under one parent are ambiguous',
      );

      // Asking for a different directory engine does not reinterpret a ghidra folder.
      await assert.rejects(
        () => importEngine(home, {}, { path: ghidraRoot, id: 'java' }),
        (error) => error.code === 'bad_request' && /Could not find a Java \(JDK\)/.test(error.message),
      );

      // An empty directory matches nothing when auto-detecting.
      const emptyDir = path.join(home, 'empty-dir');
      await fs.mkdir(emptyDir, { recursive: true });
      await assert.rejects(
        () => importEngine(home, {}, { path: emptyDir }),
        (error) => error.code === 'no_engine',
      );
      stored = (await readManifest(home)).engines.find((item) => item.id === 'ghidra');
      assert.equal(stored.path, nestedRoot, 'rejected imports leave the previous record intact');
    });
  });
});

test('clearImportedEngine: manual paths are dropped; clear restores automatic detection or reports no change', async function (t) {
  useWindowsCatalog(t);
  await withCleanEnv(async function () {
    await withHome(async function (home) {
      await fakeJava(home);

      // A manual JADX jar with no managed or env installation: clear drops the
      // record entirely, so the jar is not exported and no manual flag remains.
      const jar = await touch(path.join(home, 'tools', 'jadx-headless-mcp-0.7.1-all.jar'), 'PK');
      await importEngine(home, {}, { path: jar });
      const before = await composeEnv(home, {}, 'win32');
      assert.equal(before.env.REA_JADX_MCP_JAR, jar);
      const clearedJadx = await clearImportedEngine(home, {}, { id: 'jadx' });
      assert.equal(clearedJadx.ok, true);
      assert.equal(clearedJadx.cleared, true);
      assert.equal(clearedJadx.engine.manual, false);
      assert.equal(clearedJadx.engine.path, null);
      assert.equal(['missing', 'requires_dependency'].includes(clearedJadx.engine.status), true);
      let manifest = await readManifest(home);
      assert.equal(manifest.engines.some((item) => item.id === 'jadx'), false, 'the manual record is removed');
      assert.equal((await composeEnv(home, {}, 'win32')).env.REA_JADX_MCP_JAR, undefined);

      // A manual ghidra folder becomes an ordinary detected record when
      // GHIDRA_INSTALL_DIR points at it; without the env var it is not exported.
      const ghidraDir = path.join(home, 'ghidra_11.0_PUBLIC');
      await touch(path.join(ghidraDir, 'support', 'analyzeHeadless.bat'), '@echo off');
      await importEngine(home, {}, { path: ghidraDir });
      process.env.GHIDRA_INSTALL_DIR = ghidraDir;
      const clearedGhidra = await clearImportedEngine(home, {}, { id: 'ghidra' });
      assert.equal(clearedGhidra.cleared, true);
      assert.equal(clearedGhidra.engine.manual, false);
      assert.equal(clearedGhidra.engine.status, 'external_ok');
      assert.equal(clearedGhidra.engine.path, ghidraDir);
      manifest = await readManifest(home);
      const ghidraRecord = manifest.engines.find((item) => item.id === 'ghidra');
      assert.equal(ghidraRecord.source, 'detected');
      assert.equal(ghidraRecord.verified, true);
      assert.equal(ghidraRecord.path, ghidraDir);

      delete process.env.GHIDRA_INSTALL_DIR;
      const afterGhidra = await composeEnv(home, {}, 'win32');
      assert.equal(afterGhidra.env.GHIDRA_INSTALL_DIR, ghidraDir, 'the detected ghidra installation is still exported');

      // Clearing again is a no-op and leaves the detected record alone.
      const second = await clearImportedEngine(home, {}, { id: 'ghidra' });
      assert.equal(second.cleared, false);
      assert.equal(second.engine.manual, false);
      assert.equal(second.engine.path, ghidraDir);
      const unchanged = (await readManifest(home)).engines.find((item) => item.id === 'ghidra');
      assert.equal(unchanged.source, 'detected');
      assert.equal(unchanged.path, ghidraDir);
    });
  });
});

test('importEngine: probe engines record the probe version; a failed probe stays manual and is never exported', async function (t) {
  useWindowsCatalog(t);
  await withCleanEnv(async function () {
    await withHome(async function (home) {
      const root = path.join(home, 'engines');
      const adbDir = path.join(root, 'platform-tools');
      const adbExe = await touch(path.join(adbDir, 'adb.exe'), 'MZ');
      const calls = [];
      const exec = async function (command, args) {
        calls.push({ command, args });
        return adbPass(command, args);
      };
      const imported = await importEngine(home, {}, { path: adbDir }, { exec });
      assert.equal(imported.ok, true);
      assert.equal(imported.engine.id, 'adb');
      assert.equal(imported.engine.status, 'ok');
      assert.equal(imported.engine.version, '1.0.41');
      assert.equal(imported.engine.path, adbExe, 'a platform-tools folder resolves to adb.exe');
      assert.equal(imported.engine.manual, true);
      assert.equal(imported.engine.managed, false);
      assert.equal(imported.engine.installable, false);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].command, adbExe);
      assert.deepEqual(calls[0].args, ['version']);
      let stored = (await readManifest(home)).engines.find((item) => item.id === 'adb');
      assert.equal(stored.source, 'manual');
      assert.equal(stored.verified, true);
      assert.equal(stored.version, '1.0.41');
      assert.equal((await composeEnv(home, {}, 'win32')).env.REA_ADB_PATH, adbExe);

      // A manual path that exists but fails its probe is recorded as broken,
      // not installable and not exported.
      const badDir = path.join(home, 'bad-adb');
      const badExe = await touch(path.join(badDir, 'adb.exe'), 'MZ');
      const broken = await importEngine(home, {}, { path: badDir }, { exec: adbFail });
      assert.equal(broken.ok, true);
      assert.equal(broken.engine.id, 'adb');
      assert.equal(broken.engine.status, 'broken');
      assert.equal(broken.engine.manual, true);
      assert.equal(broken.engine.managed, false);
      assert.equal(broken.engine.installable, false);
      assert.equal(broken.engine.path, badExe);
      stored = (await readManifest(home)).engines.find((item) => item.id === 'adb');
      assert.equal(stored.source, 'manual');
      assert.equal(stored.verified, false);
      assert.equal((await composeEnv(home, {}, 'win32')).env.REA_ADB_PATH, undefined, 'a broken manual path is not exported');
      const detection = await detect(home, {}, 'win32');
      const adbRow = engineStatus(detection.statuses.find((entry) => entry.spec.id === 'adb'));
      assert.equal(adbRow.status, 'broken');
      assert.equal(adbRow.manual, true);
      assert.equal(adbRow.installable, false);
      assert.equal(adbRow.path, badExe);
    });
  });
});

test('uninstallEngine and installEngine refuse manual paths; clear probes an existing automatic copy', async function (t) {
  useWindowsCatalog(t);
  await withCleanEnv(async function () {
    await withHome(async function (home) {
      const root = path.join(home, 'engines');
      const adbDir = path.join(root, 'platform-tools');
      const adbExe = await touch(path.join(adbDir, 'adb.exe'), 'MZ');
      await writeManifest(home, {
        root,
        engines: [record({ id: 'adb', name: 'Android Platform Tools (adb)', tier: 1, path: adbDir, envVar: 'REA_ADB_PATH', verified: true, source: 'manual' })],
      });

      // Neither uninstall nor install may delete or overwrite a manual path,
      // even one that sits under the managed root.
      await assert.rejects(
        () => uninstallEngine(home, 'adb'),
        (error) => error.code === 'bad_request' && /manual path/.test(error.message),
      );
      assert.equal(existsSync(adbExe), true, 'uninstall left the manual directory intact');
      let stored = (await readManifest(home)).engines.find((item) => item.id === 'adb');
      assert.equal(stored.path, adbDir);
      assert.equal(stored.source, 'manual');

      await assert.rejects(
        () => installEngine(home, {}, 'adb'),
        (error) => error.code === 'bad_request' && /manual path/.test(error.message),
      );
      stored = (await readManifest(home)).engines.find((item) => item.id === 'adb');
      assert.equal(stored.path, adbDir, 'install did not replace the manual record');
      assert.equal(stored.source, 'manual');
      assert.equal(existsSync(adbExe), true);

      // Legacy source "import" is treated the same way.
      await writeManifest(home, {
        root,
        engines: [record({ id: 'adb', name: 'Android Platform Tools (adb)', tier: 1, path: adbDir, envVar: 'REA_ADB_PATH', verified: true, source: 'import' })],
      });
      await assert.rejects(
        () => uninstallEngine(home, 'adb'),
        (error) => error.code === 'bad_request' && /manual path/.test(error.message),
      );
      await assert.rejects(
        () => installEngine(home, {}, 'adb'),
        (error) => error.code === 'bad_request' && /manual path/.test(error.message),
      );
      assert.equal(existsSync(adbExe), true);

      // Restoring the automatic path re-probes the managed copy.
      const imported = await importEngine(home, {}, { path: adbExe }, { exec: adbPass });
      assert.equal(imported.engine.manual, true);
      const cleared = await clearImportedEngine(home, {}, { id: 'adb' }, { exec: adbPass });
      assert.equal(cleared.cleared, true);
      assert.equal(cleared.engine.manual, false);
      assert.equal(cleared.engine.managed, true);
      assert.equal(cleared.engine.status, 'ok');
      assert.equal(cleared.engine.version, '1.0.41');
      assert.equal(cleared.engine.path, adbExe);
      stored = (await readManifest(home)).engines.find((item) => item.id === 'adb');
      assert.equal(stored.source, 'detected');
      assert.equal(stored.verified, true);
      assert.equal(stored.path, adbExe);
      assert.equal((await composeEnv(home, {}, 'win32')).env.REA_ADB_PATH, adbExe);

      // Importing the same managed copy again marks it manual; restoring it
      // with a failing probe keeps the path but withholds its export.
      await importEngine(home, {}, { path: adbExe }, { exec: adbPass });
      const broken = await clearImportedEngine(home, {}, { id: 'adb' }, { exec: adbFail });
      assert.equal(broken.cleared, true);
      assert.equal(broken.engine.manual, false);
      assert.equal(broken.engine.managed, true);
      stored = (await readManifest(home)).engines.find((item) => item.id === 'adb');
      assert.equal(stored.source, 'detected');
      assert.equal(stored.verified, false);
      assert.equal((await composeEnv(home, {}, 'win32')).env.REA_ADB_PATH, undefined, 'a failed probe is not exported');
      const detection = await detect(home, {}, 'win32');
      const adbRow = engineStatus(detection.statuses.find((entry) => entry.spec.id === 'adb'));
      assert.equal(adbRow.manual, false);
      assert.equal(adbRow.managed, true);
      assert.equal(adbRow.installable, false);
    });
  });
});

test('clearImportedEngine leaves non-manual records alone; uninstall refuses paths outside the managed root', async function (t) {
  useWindowsCatalog(t);
  await withCleanEnv(async function () {
    await withHome(async function (home) {
      const root = path.join(home, 'engines');
      const externalAdb = await touch(path.join(home, 'external', 'adb.exe'), 'MZ');
      await writeManifest(home, {
        root,
        engines: [record({ id: 'adb', name: 'Android Platform Tools (adb)', tier: 1, path: externalAdb, envVar: 'REA_ADB_PATH', verified: true, source: 'detected' })],
      });

      const unchanged = await clearImportedEngine(home, {}, { id: 'adb' });
      assert.equal(unchanged.ok, true);
      assert.equal(unchanged.cleared, false);
      assert.equal(unchanged.engine.manual, false);
      assert.equal(unchanged.engine.path, externalAdb);
      let stored = (await readManifest(home)).engines;
      assert.equal(stored.length, 1);
      assert.equal(stored[0].id, 'adb');
      assert.equal(stored[0].path, externalAdb);
      assert.equal(stored[0].source, 'detected');

      await assert.rejects(
        () => clearImportedEngine(home, {}, { id: 'nope' }),
        (error) => error.code === 'unknown_engine',
      );
      await assert.rejects(
        () => clearImportedEngine(home, {}, {}),
        (error) => error.code === 'bad_request' && /requires an id/.test(error.message),
      );
      await assert.rejects(
        () => clearImportedEngine(home, {}, '   '),
        (error) => error.code === 'bad_request' && /requires an id/.test(error.message),
      );

      await assert.rejects(
        () => uninstallEngine(home, 'adb'),
        (error) => error.code === 'bad_request' && /was not installed by rea-powerpack/.test(error.message),
      );
      assert.equal(existsSync(externalAdb), true);
      stored = (await readManifest(home)).engines;
      assert.equal(stored.length, 1, 'rejected uninstall leaves the record alone');
      await assert.rejects(
        () => uninstallEngine(home, 'nope'),
        (error) => error.code === 'unknown_engine',
      );
    });
  });
});

// ------------------------------------------------ install path regressions --
// Both defects were found by running a real install: an engine that declares an
// installer but no probe could never be installed, and a zip engine whose
// `binary` sits beside `install` (rather than inside it) was recorded one
// directory too high. Download and extraction are injectable, so these run
// without the network or a real archive.

test('installEngine verifies a probe-less engine by presence instead of failing with no_probe', async function () {
  const home = await tempHome();
  await fakeJava(home);
  // jadx declares an installer and no probe: no side-effect-free version check
  // exists for a bare jar, so runProbe answered no_probe and every install threw.
  const download = async function download(url, target) {
    await touch(target, 'JAR');
    return { bytes: 3, sha256: null };
  };
  const installed = await installEngine(home, {}, 'jadx', null, { download, exec: adbPass });
  assert.equal(installed.ok, true, 'a probe-less engine must be installable');
  assert.equal(installed.engine.status, 'ok');
  const stored = (await readManifest(home)).engines.find((item) => item.id === 'jadx');
  assert.equal(stored.verified, true, 'presence plus the recorded digest is the verification rule');
  assert.equal(stored.path, path.join(home, 'engines', 'jadx', 'jadx-headless-mcp-0.7.1-all.jar'));
});

test('installEngine records a zip engine under spec.binary, matching managedPath', async function () {
  const home = await tempHome();
  // adb declares `binary` beside `install`; reading only install.binary recorded
  // the archive root, so the probe and REA_ADB_PATH pointed at a missing file.
  const download = async function download() {
    return { bytes: 0, sha256: null };
  };
  const extract = async function extract(archive, unpacked) {
    await touch(path.join(unpacked, 'platform-tools', 'adb.exe'), 'MZ');
    return { ok: true, tool: 'tar' };
  };
  const installed = await installEngine(home, {}, 'adb', null, { download, extract, exec: adbPass });
  assert.equal(installed.ok, true);
  assert.equal(
    installed.engine.path,
    path.join(home, 'engines', 'platform-tools', 'adb.exe'),
    'the record points at the executable directory spec.binary names',
  );
  assert.equal((await composeEnv(home, {}, 'win32')).env.REA_ADB_PATH, path.join(home, 'engines', 'platform-tools', 'adb.exe'));
});

// ------------------------------------------- portability regressions --
// Found by running the real import and install paths on Linux: a POSIX engine
// carries no file extension, and an engine that reads another engine's variable
// cannot verify against the ambient environment.

test('installEngine probes with the composed engine environment, not the ambient one', async function () {
  const home = await tempHome();
  const jdk = await fakeJava(home);
  const javac = async function javac() {
    return { stdout: 'javac 25.0.1\n', stderr: '' };
  };
  await importEngine(home, {}, { id: 'java', path: jdk }, { exec: javac });
  // Drop the ambient variable so only the manifest can supply it: apktool's
  // launcher reads JAVA_HOME, and a plugin-managed JDK is never exported to the
  // harness process.
  const saved = process.env.JAVA_HOME;
  delete process.env.JAVA_HOME;
  try {
    let probeEnv = null;
    const exec = async function exec(command, args, options) {
      probeEnv = options && options.env ? options.env : null;
      return { stdout: 'Android Debug Bridge version 1.0.41\n', stderr: '' };
    };
    const download = async function download() {
      return { bytes: 0, sha256: null };
    };
    const extract = async function extract(archive, unpacked) {
      await touch(path.join(unpacked, 'platform-tools', 'adb.exe'), 'MZ');
      return { ok: true, tool: 'tar' };
    };
    await installEngine(home, {}, 'adb', null, { download, extract, exec });
    assert.ok(probeEnv, 'the probe received an environment');
    assert.equal(probeEnv.JAVA_HOME, jdk, 'the composed JAVA_HOME reached the probe');
  } finally {
    if (saved === undefined) delete process.env.JAVA_HOME;
    else process.env.JAVA_HOME = saved;
  }
});

test('importEngine accepts a POSIX engine that carries no file extension', { skip: process.platform === 'win32' }, async function () {
  const home = await tempHome();
  const directory = await tempHome();
  const binary = path.join(directory, 'wakaru');
  await touch(binary, '#!/bin/sh\n');
  await fs.chmod(binary, 0o755);
  const imported = await importEngine(home, {}, { id: 'wakaru', path: binary }, {});
  assert.equal(imported.ok, true, 'a bare executable is a valid engine on POSIX');
  assert.equal(imported.engine.path, binary);
});

test('importEngine still rejects a bare file that is not executable', { skip: process.platform === 'win32' }, async function () {
  const home = await tempHome();
  const directory = await tempHome();
  const binary = path.join(directory, 'wakaru');
  await touch(binary, 'not executable\n');
  await fs.chmod(binary, 0o644);
  await assert.rejects(
    () => importEngine(home, {}, { id: 'wakaru', path: binary }, {}),
    /expects/,
    'a bare non-executable file is not an engine',
  );
});

test('importEngine finds a bare executable inside a directory on POSIX', { skip: process.platform === 'win32' }, async function () {
  const home = await tempHome();
  const directory = await tempHome();
  const binary = path.join(directory, 'bin', 'wakaru');
  await touch(binary, '#!/bin/sh\n');
  await fs.chmod(binary, 0o755);
  const imported = await importEngine(home, {}, { id: 'wakaru', path: directory }, {});
  assert.equal(imported.ok, true);
  assert.equal(imported.engine.path, binary, 'the scan resolves a bare executable one level down');
});

// Wakaru is deliberately not offered on Windows; don't make the POSIX test
// skip appear to have verified that host-specific rejection.
test('importEngine preserves the Windows host restriction on Wakaru', { skip: process.platform !== 'win32' }, async function () {
  await withHome(async function (home) {
    const binary = await touch(path.join(home, 'wakaru.exe'), 'MZ');
    await assert.rejects(
      () => importEngine(home, {}, { id: 'wakaru', path: binary }, {}),
      /not supported on this host/,
    );
    assert.equal((await readManifest(home)).engines.some((item) => item.id === 'wakaru'), false);
  });
});
