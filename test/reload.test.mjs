import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { reloadMcpRow } from '../lib/reload.js';

async function fixture(t, before, after) {
  const dir = await mkdtemp(join(tmpdir(), 'powerpack-reload-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const patchFile = join(dir, 'cordis.patch.yml');
  await writeFile(patchFile, 'original');
  let row = { id: 'rea-powerpack-mcp', disabled: false, fiber: before };
  const calls = [];
  const loader = {
    *entries() { yield row; },
    async update(id, opts) {
      assert.equal(id, row.id);
      calls.push(opts.disabled);
      await writeFile(patchFile, 'loader changed patch');
      if (opts.disabled) row.disabled = true;
      else row = { id, disabled: false, fiber: after };
    },
  };
  const ctx = { get: name => name === 'loader' ? loader : undefined };
  return { ctx, patchFile, calls };
}

test('reload: Cordis alpha requires a fresh ready fiber and restores patch', async t => {
  const before = { isReady: true, isDisposed: false };
  const after = { isReady: false, isDisposed: false, state: 2 };
  const f = await fixture(t, before, after);
  const timer = setTimeout(() => { after.isReady = true; }, 30);
  t.after(() => clearTimeout(timer));
  const r = await reloadMcpRow(f.ctx, 'rea-powerpack-mcp', { patchFile: f.patchFile, timeoutMs: 250 });
  assert.deepEqual(r, { ok: true, mode: 'hot', restoredPatch: true });
  assert.deepEqual(f.calls, [true, false]);
  assert.equal(await readFile(f.patchFile, 'utf8'), 'original');
});

test('reload: same fiber cannot report hot success even if it looks ready', async t => {
  const before = { isReady: true };
  const f = await fixture(t, before, before);
  const r = await reloadMcpRow(f.ctx, 'rea-powerpack-mcp', { patchFile: f.patchFile, timeoutMs: 20 });
  assert.equal(r.ok, false);
  assert.equal(r.mode, 'restart-required');
  assert.equal(r.restoredPatch, true);
});

test('reload: pending or disposed new fiber cannot report hot success', async t => {
  for (const after of [{ isReady: false, state: 2 }, { isReady: true, isDisposed: true }, { state: 3 }]) {
    const f = await fixture(t, { isReady: true }, after);
    const r = await reloadMcpRow(f.ctx, 'rea-powerpack-mcp', { patchFile: f.patchFile, timeoutMs: 15 });
    assert.equal(r.ok, false);
    assert.equal(r.mode, 'restart-required');
    assert.equal(await readFile(f.patchFile, 'utf8'), 'original');
  }
});

test('reload: legacy Cordis ACTIVE state continues to work', async t => {
  const f = await fixture(t, { state: 2 }, { state: 2 });
  const r = await reloadMcpRow(f.ctx, 'rea-powerpack-mcp', { patchFile: f.patchFile, timeoutMs: 40 });
  assert.deepEqual(r, { ok: true, mode: 'hot', restoredPatch: true });
});
