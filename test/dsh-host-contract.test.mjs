import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateCompat, satisfies } from '../lib/compat.js';
import { profileDir, readService } from '../lib/reload.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const manifest = JSON.parse(read('package.json'));

test('DSH host contract: 0.3.0-rc.2 through 0.4.1-alpha.2 are supported without a version exemption', () => {
  for (const version of ['0.3.0-rc.2', '0.3.0-rc.5', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.2']) {
    const result = evaluateCompat(manifest, version);
    assert.equal(result.ok, true, version + ' ' + JSON.stringify(result.requirements));
    assert.deepEqual(result.requirements, {}, version + ' satisfies the peer range directly');
  }
});

test('DSH host contract: the peer range covers 0.3 and 0.4 and excludes other hosts', () => {
  for (const version of ['0.3.0-rc.2', '0.3.0-rc.5', '0.3.0', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.2']) {
    assert.equal(evaluateCompat(manifest, version).ok, true, version);
  }
  for (const version of ['0.1.9', '0.2.2-rc.5', '0.3.0-rc.1', '0.4.0-alpha.1', '0.4.0-beta.1', '0.5.0-rc.1', '0.5.0']) {
    assert.equal(evaluateCompat(manifest, version).ok, false, version);
  }
});

test('DSH host contract: stdio startup and tool timeouts are explicit', () => {
  const patch = read('cordis.patch.yml');
  assert.match(patch, /^\s+startupTimeoutMs: 900000$/m);
  assert.match(patch, /^\s+toolCallTimeoutMs: 900000$/m);
  assert.match(patch, /^\s+failOnStartupError: false$/m);
});

test('DSH host contract: the client uses the 0.3+ Settings section slot', () => {
  const client = read('lib/client.js');
  assert.match(client, /var SLOT_NAME = 'settings\.section';/);
  assert.doesNotMatch(client, /settings\.plugins\.tab/);
});

test('DSH host contract: optional host services use the Cordis-safe read path', () => {
  const index = read('lib/index.js');
  const reload = read('lib/reload.js');
  assert.doesNotMatch(index, /ctx\?\.loader|ctx\.loader/);
  assert.doesNotMatch(reload, /ctx\?\.profileContext|ctx\.profileContext|ctx\?\.loader|ctx\.loader/);
  assert.match(index, /readService\(ctx, 'loader'\)/);
  assert.match(reload, /readService\(ctx, 'profileContext'\)/);
  assert.match(reload, /readService\(ctx, 'loader'\)/);
});

test('DSH host contract: readService supports Cordis contexts and plain fixtures', () => {
  const loader = { entries() {} };
  const profileContext = { dir: 'C:\\profile' };
  assert.equal(readService({ get: (name) => name === 'loader' ? loader : profileContext }, 'loader'), loader);
  assert.equal(readService({ loader, profileContext }, 'loader'), loader);
  assert.equal(readService({ get: () => undefined }, 'profileContext'), undefined);
  assert.equal(profileDir({ get: (name) => name === 'profileContext' ? profileContext : undefined }), 'C:\\profile');
});

test('DSH host contract: npm peer resolution explicitly admits current alpha without broad prerelease opt-in', () => {
  const range = manifest.peerDependencies['@deepseek-ai/dsh'];
  for (const version of ['0.3.0-rc.2', '0.3.0-rc.5', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.2']) {
    assert.equal(satisfies(version, range, { includePrerelease: false }), true, version);
  }
  for (const version of ['0.4.0-alpha.3', '0.4.1-alpha.1', '0.4.1-alpha.3', '0.5.0-rc.1']) {
    assert.equal(satisfies(version, range, { includePrerelease: false }), false, version);
  }
});
