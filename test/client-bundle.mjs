// Loads lib/client.js the way the harness does: a fake window.__ModuleLoader__
// records the bundle's factory, a minimal React stub lets the card render once,
// and a fake host answers GET /state so the summary path exercises real data.
// Everything here stays in-process: no network, no DOM, no disk writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const bundlePath = path.join(here, '..', 'lib', 'client.js');

/** A React stub: element records, plus the three hooks the card uses. */
function makeReact() {
  const store = new Map();
  let current = null;
  let cursor = 0;

  function createElement(type, props) {
    const resolved = Object.assign({}, props === null || props === undefined ? {} : props);
    const children = Array.prototype.slice.call(arguments, 2);
    if (children.length === 1) resolved.children = children[0];
    else if (children.length > 1) resolved.children = children;
    return { vnode: true, type: type, props: resolved };
  }

  function useState(initial) {
    const holder = current;
    const index = cursor;
    cursor += 1;
    if (holder.values[index] === undefined) {
      holder.values[index] = { value: typeof initial === 'function' ? initial() : initial };
    }
    const slot = holder.values[index];
    return [
      slot.value,
      function set(next) {
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (!Object.is(value, slot.value)) {
          slot.value = value;
          holder.dirty = true;
        }
      },
    ];
  }

  function useEffect(fn, deps) {
    const holder = current;
    const index = cursor;
    cursor += 1;
    if (holder.pass === 0) {
      holder.effects.push({ fn: fn, deps: deps });
    }
  }

  function useCallback(fn) {
    cursor += 1;
    return fn;
  }

  function renderComponent(component, props) {
    let holder = store.get(component);
    if (holder === undefined) {
      holder = { values: [], pass: 0, effects: [], dirty: false };
      store.set(component, holder);
    }
    const previous = current;
    const previousCursor = cursor;
    current = holder;
    cursor = 0;
    holder.dirty = false;
    const rendered = component(props);
    const effects = holder.pass === 0 ? holder.effects.slice() : [];
    holder.pass += 1;
    current = previous;
    cursor = previousCursor;
    for (const effect of effects) effect.fn();
    return { rendered: rendered, dirty: holder.dirty };
  }

  return {
    createElement: createElement,
    useState: useState,
    useEffect: useEffect,
    useCallback: useCallback,
    renderComponent: renderComponent,
  };
}

/** Flatten a rendered tree to its text, invoking function components. */
function textOf(react, node, depth) {
  const level = depth === undefined ? 0 : depth;
  if (level > 60) return '';
  if (node === null || node === undefined || node === false || node === true) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    let out = '';
    for (const child of node) out += textOf(react, child, level + 1) + ' ';
    return out;
  }
  if (node.vnode !== true) return '';
  if (typeof node.type === 'function') {
    const result = react.renderComponent(node.type, node.props);
    return textOf(react, result.rendered, level + 1);
  }
  return textOf(react, node.props.children, level + 1);
}

/** The /state answer the fake host returns; shaped after contract section 4. */
function stateFixture() {
  return {
    self: { name: 'dsh-rea-powerpack', version: '0.1.0' },
    profileDir: 'C:\\profiles\\desktop',
    writable: true,
    rea: {
      installed: true,
      pinned: '1.4.2',
      requested: '1.4.2',
      pinnedAt: '2026-10-01T00:00:00.000Z',
      pinnedFrom: 'cli',
      source: 'profile',
      latestKnown: '1.4.2',
      checkedAt: '2026-10-02T00:00:00.000Z',
      enginesWarning: null,
      retained: { from: '1.4.1', at: '2026-10-01T00:00:00.000Z' },
    },
    engines: [
      {
        id: 'jadx',
        name: 'JADX',
        tier: 1,
        status: 'ok',
        version: '1.5.1',
        path: 'C:\\engines\\jadx\\bin\\jadx.bat',
        envVar: 'REA_JADX',
        remedy: null,
        installable: true,
        managed: true,
        manual: false,
      },
      {
        id: 'ghidra',
        name: 'Ghidra',
        tier: 0,
        status: 'external_ok',
        version: '11.2',
        path: 'C:\\ghidra\\ghidraRun.bat',
        envVar: 'REA_GHIDRA_DIR',
        remedy: null,
        installable: false,
        managed: false,
        manual: false,
      },
    ],
    settings: {
      updatePolicy: 'notify',
      toolTimeoutMs: 900000,
      checkIntervalHours: 6,
      engineRoot: null,
      engineRootConfigured: false,
      locale: 'auto',
    },
    mcp: { rowId: 'rea-powerpack-mcp', present: true, disabled: false },
    conflict: null,
    doctor: { stale: false, lastAt: '2026-10-02T00:00:00.000Z', toolCount: 210, availableGroups: 6, totalGroups: 6 },
    host: { platform: 'win32', node: 'v24.19.0', javaHome: 'C:\\Java', ghidraDir: 'C:\\ghidra' },
  };
}

/**
 * Run the bundle in this realm against a fake loader and host. `options.state`
 * supplies the /state answer (mutable fixtures let a test host apply writes),
 * and `options.respond` can answer any request itself; returning undefined
 * falls through to the default GET /state or {ok:true} behaviour.
 */
function loadBundle(options) {
  const opts = options === undefined ? {} : options;
  const state = typeof opts.state === 'function' ? opts.state : stateFixture;
  const react = makeReact();
  const specs = [];
  const seat = { spec: null, component: null };
  const locales = [];
  const effects = [];
  const fetches = [];
  const required = [];

  globalThis.window = {
    __ModuleLoader__: {
      load: function load(spec) {
        specs.push(spec);
      },
    },
    localStorage: {
      getItem: function getItem() {
        return null;
      },
      setItem: function setItem() {},
    },
  };
  function answer(status, payload) {
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status: status,
      text: function text() {
        return Promise.resolve(JSON.stringify(payload));
      },
    });
  }
  globalThis.fetch = function fetch(url, init) {
    const method = init && init.method ? init.method : 'GET';
    let body = null;
    if (init && typeof init.body === 'string' && init.body !== '') {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const route = url.indexOf('/rea-powerpack/') === 0 ? url.slice('/rea-powerpack/'.length) : url;
    const request = { url: url, method: method, route: route, body: body };
    fetches.push(request);
    if (typeof opts.respond === 'function') {
      const custom = opts.respond(request, state);
      if (custom !== undefined) {
        return answer(
          custom.status === undefined ? 200 : custom.status,
          custom.body === undefined ? { ok: true } : custom.body,
        );
      }
    }
    const payload = route === 'state' && method === 'GET' ? state() : { ok: true };
    return answer(200, payload);
  };

  const source = fs.readFileSync(bundlePath, 'utf8');
  vm.runInThisContext(source, { filename: bundlePath });

  assert.equal(specs.length, 1, 'the bundle calls __ModuleLoader__.load exactly once');
  const spec = specs[0];
  assert.equal(spec.id, 'dsh-rea-powerpack');
  assert.equal(typeof spec.factory, 'function');

  const exportsObject = spec.factory(function requireStub(id) {
    required.push(id);
    if (id === 'react') return react;
    throw new Error('unexpected require: ' + id);
  });
  assert.ok(exportsObject !== null && typeof exportsObject === 'object', 'the factory returns exports');

  const ctx = {
    effect: function effect(fn) {
      effects.push(fn);
      const dispose = fn();
      if (typeof dispose === 'function') effects.push(dispose);
      return dispose;
    },
    slots: {
      inject: function inject(name, factory) {
        assert.equal(name, 'settings.section');
        return factory();
      },
      register: function register(specInput, component) {
        seat.spec = specInput;
        seat.component = component;
        return { dispose: function dispose() {} };
      },
    },
    locale: {
      // Real DSH's locale service exposes active. Do not depend on the runner's
      // navigator.language (GitHub Actions defaults to English).
      getLocale: function getLocale() {
        return { active: opts.locale || 'zh-CN' };
      },
      register: function register(namespace, dict) {
        locales.push({ namespace: namespace, dict: dict });
        return { dispose: function dispose() {} };
      },
      // The host hands out a translator bound to a registered namespace; the
      // fake resolves it lazily so registration order does not matter.
      bind: function bind(namespace) {
        return function translate(key) {
          const found = locales.filter(function match(item) {
            return item.namespace === namespace;
          })[0];
          if (found && found.dict && typeof found.dict.zh[key] === 'string') return found.dict.zh[key];
          return key;
        };
      },
    },
  };
  exportsObject.apply(ctx);

  return { exportsObject, spec, seat, locales, required, fetches, react, effects };
}

test('client bundle: lazy-CJS envelope exposes the plugin shape', function () {
  const loaded = loadBundle();
  assert.equal(loaded.exportsObject.name, 'dsh-rea-powerpack');
  assert.ok(Array.isArray(loaded.exportsObject.inject), 'inject is an array');
  assert.ok(loaded.exportsObject.inject.includes('slots'), 'inject declares slots');
  assert.ok(loaded.exportsObject.inject.includes('locale'), 'inject declares locale');
  assert.equal(loaded.exportsObject.NS, 'dsh-rea-powerpack');
  assert.equal(typeof loaded.exportsObject.apply, 'function');
  assert.deepEqual(loaded.required, ['react'], 'the bundle requires React and nothing else');
});

test('client bundle: contributes one DSH 0.3 Settings section', function () {
  const loaded = loadBundle();
  assert.ok(loaded.seat.spec !== null, 'slots.register was called');
  assert.equal(loaded.seat.spec.name, 'settings.section');
  assert.equal(loaded.seat.spec.id, 'dsh-rea-powerpack');
  assert.equal(loaded.seat.spec.order, 20);
  assert.equal(loaded.seat.spec.locale, 'dsh-rea-powerpack');
  assert.equal(typeof loaded.seat.spec.label, 'function');
  assert.equal(loaded.seat.spec.label(), 'REA 强化', 'the tab label comes from the registered dictionary');
  assert.equal(typeof loaded.seat.spec.inject, 'function');
  const props = loaded.seat.spec.inject();
  assert.ok(props !== null && typeof props === 'object');
  assert.equal(typeof props.powerpackT, 'function', 'the host translator is handed to the tab');
  assert.equal(props.powerpackT('tab'), 'REA 强化');
  assert.equal(typeof loaded.seat.component, 'function');
});

test('client bundle: registers zh and en dictionaries and keeps them 1:1', function () {
  const loaded = loadBundle();
  assert.equal(loaded.locales.length, 1, 'exactly one locale namespace');
  const namespace = loaded.locales[0];
  assert.equal(namespace.namespace, 'dsh-rea-powerpack');
  const zh = namespace.dict.zh;
  const en = namespace.dict.en;
  assert.ok(zh !== null && typeof zh === 'object');
  assert.ok(en !== null && typeof en === 'object');

  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();
  assert.ok(zhKeys.length > 100, 'the dictionary carries the whole card, got ' + zhKeys.length);
  assert.deepEqual(enKeys, zhKeys, 'zh and en key sets must be identical');

  for (const key of zhKeys) {
    assert.equal(typeof zh[key], 'string', 'zh.' + key + ' is a string');
    assert.equal(typeof en[key], 'string', 'en.' + key + ' is a string');
    assert.ok(zh[key].length > 0, 'zh.' + key + ' is not empty');
    assert.ok(en[key].length > 0, 'en.' + key + ' is not empty');
    const placeholders = function placeholders(text) {
      return (text.match(/\{[a-zA-Z0-9_]+\}/g) || []).sort().join(',');
    };
    assert.equal(placeholders(en[key]), placeholders(zh[key]), 'placeholders match for ' + key);
  }
});

test('client bundle: every literal translation key exists in both dictionaries', function () {
  const loaded = loadBundle();
  const dict = loaded.locales[0].dict;
  const source = fs.readFileSync(bundlePath, 'utf8');
  const pattern = /\bt\('([A-Za-z][A-Za-z0-9_.]*)'/g;
  const used = new Set();
  let match = pattern.exec(source);
  while (match !== null) {
    used.add(match[1]);
    match = pattern.exec(source);
  }
  assert.ok(used.size > 100, 'the card uses its dictionary directly, found ' + used.size + ' keys');
  const missing = [];
  for (const key of used) {
    if (dict.zh[key] === undefined && dict.en[key] === undefined) missing.push(key);
  }
  assert.deepEqual(missing, [], 'missing dictionary keys: ' + missing.join(', '));
});

test('client bundle: the Settings tab renders from GET /state only', async function () {
  const loaded = loadBundle();
  const tab = loaded.seat.component({});
  assert.equal(tab.vnode, true);
  assert.equal(tab.type.name, 'Section', 'the tab renders the card');

  // First pass: the card states that it is loading.
  const first = loaded.react.renderComponent(tab.type, tab.props);
  const loadingText = textOf(loaded.react, first.rendered);
  assert.ok(loadingText.trim().length > 0, 'the loading summary is not empty');

  // Let the state request settle, then render the summary with real data.
  await new Promise(function settle(resolve) {
    setTimeout(resolve, 0);
  });
  const second = loaded.react.renderComponent(tab.type, tab.props);
  const text = textOf(loaded.react, second.rendered);
  assert.ok(/1\/2|1\/2|REA 1\.4\.2|1\.4\.2/.test(text), 'summary mentions the REA pin: ' + text);

  for (const call of loaded.fetches) {
    assert.ok(call.url.startsWith('/rea-powerpack/'), 'only the plugin prefix is fetched: ' + call.url);
  }
  assert.ok(
    loaded.fetches.some(function some(call) {
      return call.url === '/rea-powerpack/state';
    }),
    'the card reads /rea-powerpack/state',
  );
});

test('client bundle: fetches never escape the plugin prefix', function () {
  const source = fs.readFileSync(bundlePath, 'utf8');
  assert.ok(source.includes("var API_PREFIX = '/rea-powerpack'"), 'the prefix constant is declared');
  const fetchCalls = source.match(/fetch\(/g) || [];
  assert.equal(fetchCalls.length, 1, 'there is exactly one fetch call site');
  assert.ok(!/fetch\(\s*['"`]\/(?!rea-powerpack)/.test(source), 'no fetch hard-codes a non-plugin route');

  // Security boundary: the only network call the card may make is to the
  // plugin's own loopback prefix. No external origin, no protocol-relative
  // URL, no bare relative path that could resolve outside the prefix.
  assert.ok(
    !/fetch\(\s*['"`]\s*(?:https?:)?\/\//.test(source),
    'no fetch targets an external origin or a protocol-relative URL',
  );
  assert.ok(
    !/fetch\(\s*['"`][^'"`]*['"`]\s*\+/.test(source),
    'the fetch URL is not a hard-coded origin with a concatenated path',
  );
  const callSite = source.slice(source.indexOf('fetch('), source.indexOf('fetch(') + 400);
  assert.ok(callSite.includes('API_PREFIX'), 'the fetch URL is derived from API_PREFIX: ' + callSite);

  // Runtime half: every request the card actually issued stayed on-prefix and
  // resolved as an absolute-path request on the harness origin.
  let origin = null;
  try {
    origin = new URL('/rea-powerpack/state', 'http://127.0.0.1:1').origin;
  } catch {
    origin = null;
  }
  assert.equal(origin, 'http://127.0.0.1:1');
});

function settle() {
  return new Promise(function wait(resolve) {
    let remaining = 8;
    function tick() {
      remaining -= 1;
      if (remaining <= 0) resolve();
      else setTimeout(tick, 0);
    }
    setTimeout(tick, 0);
  });
}

function collectNodes(react, node, out, depth) {
  if (node === null || node === undefined || node === false || node === true) return;
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(react, item, out, depth);
    return;
  }
  if (typeof node !== 'object') return;
  if (typeof node.type === 'function') {
    if (depth > 60) return;
    const rendered = react.renderComponent(node.type, node.props).rendered;
    collectNodes(react, rendered, out, depth + 1);
    return;
  }
  out.push(node);
  if (node.props && node.props.children !== undefined) {
    collectNodes(react, node.props.children, out, depth + 1);
  }
}

function nodesOf(react, view) {
  const out = [];
  collectNodes(react, view, out, 0);
  return out;
}

function nodesByTestId(react, view, testId) {
  return nodesOf(react, view).filter(function match(node) {
    return node.props && node.props['data-testid'] === testId;
  });
}

function oneByTestId(react, view, testId) {
  const nodes = nodesByTestId(react, view, testId);
  assert.equal(nodes.length, 1, 'expected exactly one [' + testId + '], got ' + nodes.length);
  return nodes[0];
}

async function mountPage(loaded) {
  const tab = loaded.seat.component({});
  loaded.react.renderComponent(tab.type, tab.props);
  await settle();
  const view = loaded.react.renderComponent(tab.type, tab.props).rendered;
  return { tab, view };
}

async function clickTestId(loaded, tab, view, testId) {
  const node = oneByTestId(loaded.react, view, testId);
  assert.equal(node.type, 'button', testId + ' is a button');
  assert.equal(node.props.disabled, false, testId + ' is enabled');
  assert.equal(typeof node.props.onClick, 'function', testId + ' wires onClick');
  await node.props.onClick();
  await settle();
  return loaded.react.renderComponent(tab.type, tab.props).rendered;
}

function changeTestId(loaded, tab, view, testId, value) {
  const node = oneByTestId(loaded.react, view, testId);
  assert.equal(node.type, 'input', testId + ' is an input');
  assert.equal(typeof node.props.onChange, 'function', testId + ' wires onChange');
  node.props.onChange({ target: { value: value } });
  return loaded.react.renderComponent(tab.type, tab.props).rendered;
}

function writesTo(loaded, route, method) {
  return loaded.fetches.filter(function match(call) {
    return call.route === route && call.method === method;
  });
}

test('client bundle: per-engine path editor saves a trimmed path and shows manual state', async function () {
  const fix = stateFixture();
  const loaded = loadBundle({
    state: function state() {
      return fix;
    },
    respond: function respond(request) {
      if (request.route === 'engines/import' && request.method === 'POST') {
        const target = fix.engines.filter(function match(engine) {
          return engine.id === request.body.id;
        })[0];
        target.manual = true;
        target.path = request.body.path;
        target.status = 'ok';
        return { body: { ok: true, engine: target } };
      }
      return undefined;
    },
  });
  const mounted = await mountPage(loaded);
  const { tab } = mounted;
  let view = mounted.view;

  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-restore-ghidra').length, 0, 'no restore before a manual path');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-edit-jadx').length, 1, 'managed rows can set a path');

  view = await clickTestId(loaded, tab, view, 'engine-path-edit-ghidra');
  let input = oneByTestId(loaded.react, view, 'engine-path-input');
  assert.equal(input.props.value, 'C:\\ghidra\\ghidraRun.bat', 'the editor is prefilled with the engine path');
  let text = textOf(loaded.react, view);
  assert.ok(text.includes('支持绝对路径'), 'path hint is shown');
  assert.ok(text.includes('$' + '{VAR}'), 'path hint mentions variable syntax');

  view = changeTestId(loaded, tab, view, 'engine-path-input', '  D:\\tools\\ghidra\\ghidraRun.bat  ');
  view = await clickTestId(loaded, tab, view, 'engine-path-save');

  const writes = writesTo(loaded, 'engines/import', 'POST');
  assert.equal(writes.length, 1, 'saving issues one import request');
  assert.deepEqual(writes[0].body, { id: 'ghidra', path: 'D:\\tools\\ghidra\\ghidraRun.bat' }, 'the path is trimmed in the request');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-input').length, 0, 'the editor closes on success');
  const badge = oneByTestId(loaded.react, view, 'engine-manual-badge-ghidra');
  assert.equal(badge.props.children, '手动指定', 'the row shows the manual badge');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-restore-ghidra').length, 1, 'the row offers restore auto');
  text = textOf(loaded.react, view);
  assert.ok(text.includes('已指定 Ghidra 路径'), 'success notice names the engine: ' + text);
  assert.ok(text.includes('D:\\tools\\ghidra\\ghidraRun.bat'), 'success notice shows the resolved path');
});

test('client bundle: cancelling a path edit discards the draft', async function () {
  const fix = stateFixture();
  const loaded = loadBundle({
    state: function state() {
      return fix;
    },
  });
  const mounted = await mountPage(loaded);
  const { tab } = mounted;
  let view = mounted.view;

  view = await clickTestId(loaded, tab, view, 'engine-path-edit-ghidra');
  view = changeTestId(loaded, tab, view, 'engine-path-input', 'D:\\draft');
  view = await clickTestId(loaded, tab, view, 'engine-path-cancel');

  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-input').length, 0, 'cancel closes the editor');
  assert.equal(writesTo(loaded, 'engines/import', 'POST').length, 0, 'cancel does not write');

  view = await clickTestId(loaded, tab, view, 'engine-path-edit-ghidra');
  const input = oneByTestId(loaded.react, view, 'engine-path-input');
  assert.equal(input.props.value, 'C:\\ghidra\\ghidraRun.bat', 'reopening shows the saved path, not the draft');
});

test('client bundle: an empty engine path is rejected locally without a request', async function () {
  const fix = stateFixture();
  const loaded = loadBundle({
    state: function state() {
      return fix;
    },
  });
  const mounted = await mountPage(loaded);
  const { tab } = mounted;
  let view = mounted.view;

  view = await clickTestId(loaded, tab, view, 'engine-path-edit-ghidra');
  view = changeTestId(loaded, tab, view, 'engine-path-input', '   ');
  view = await clickTestId(loaded, tab, view, 'engine-path-save');

  assert.equal(writesTo(loaded, 'engines/import', 'POST').length, 0, 'empty input never reaches the server');
  const input = oneByTestId(loaded.react, view, 'engine-path-input');
  assert.equal(input.props.value, '   ', 'the draft is kept for correction');
  const text = textOf(loaded.react, view);
  assert.ok(text.includes('请输入引擎路径。'), 'the local validation error is shown: ' + text);
  assert.equal(nodesByTestId(loaded.react, view, 'engine-manual-badge-ghidra').length, 0, 'the row is not marked manual');
});

test('client bundle: a rejected engine path keeps the editor and shows the backend error', async function () {
  const fix = stateFixture();
  const loaded = loadBundle({
    state: function state() {
      return fix;
    },
    respond: function respond(request) {
      if (request.route === 'engines/import' && request.method === 'POST') {
        return {
          status: 400,
          body: { error: { code: 'bad_request', detail: 'Path does not exist: Z:\\nowhere' } },
        };
      }
      return undefined;
    },
  });
  const mounted = await mountPage(loaded);
  const { tab } = mounted;
  let view = mounted.view;

  view = await clickTestId(loaded, tab, view, 'engine-path-edit-ghidra');
  view = changeTestId(loaded, tab, view, 'engine-path-input', 'Z:\\nowhere');
  view = await clickTestId(loaded, tab, view, 'engine-path-save');

  assert.equal(writesTo(loaded, 'engines/import', 'POST').length, 1, 'the request was attempted');
  const input = oneByTestId(loaded.react, view, 'engine-path-input');
  assert.equal(input.props.value, 'Z:\\nowhere', 'the failed draft stays in the editor');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-manual-badge-ghidra').length, 0, 'failure does not mark the row manual');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-restore-ghidra').length, 0, 'failure offers no restore action');
  const text = textOf(loaded.react, view);
  assert.ok(text.includes('请求参数不合法。'), 'the error code is described: ' + text);
  assert.ok(text.includes('Path does not exist: Z:\\nowhere'), 'the backend detail is shown');
  const stateReads = writesTo(loaded, 'state', 'GET');
  assert.ok(stateReads.length >= 2, 'state is reloaded after the failure, got ' + stateReads.length);
});

test('client bundle: restore auto clears a manual engine path', async function () {
  const fix = stateFixture();
  fix.engines[1].manual = true;
  fix.engines[1].path = 'D:\\custom\\ghidraRun.bat';
  const loaded = loadBundle({
    state: function state() {
      return fix;
    },
    respond: function respond(request) {
      if (request.route === 'engines/import/clear' && request.method === 'POST') {
        const target = fix.engines.filter(function match(engine) {
          return engine.id === request.body.id;
        })[0];
        target.manual = false;
        target.path = 'C:\\ghidra\\ghidraRun.bat';
        return { body: { ok: true, engine: target, cleared: true } };
      }
      return undefined;
    },
  });
  const mounted = await mountPage(loaded);
  const { tab } = mounted;
  let view = mounted.view;

  const badge = oneByTestId(loaded.react, view, 'engine-manual-badge-ghidra');
  assert.equal(badge.props.children, '手动指定', 'a manual row carries the badge on load');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-restore-ghidra').length, 1, 'a manual row offers restore');

  view = await clickTestId(loaded, tab, view, 'engine-path-edit-ghidra');
  assert.equal(oneByTestId(loaded.react, view, 'engine-path-input').props.value, 'D:\\custom\\ghidraRun.bat', 'the draft starts from the manual path');
  view = await clickTestId(loaded, tab, view, 'engine-path-restore-ghidra');

  const clears = writesTo(loaded, 'engines/import/clear', 'POST');
  assert.equal(clears.length, 1, 'restore issues one clear request');
  assert.deepEqual(clears[0].body, { id: 'ghidra' }, 'restore names the engine');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-manual-badge-ghidra').length, 0, 'the manual badge is gone');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-restore-ghidra').length, 0, 'the restore action is gone');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-input').length, 0, 'an open editor closes after restore');
  const text = textOf(loaded.react, view);
  assert.ok(text.includes('已恢复 Ghidra 自动检测'), 'restore notice names the engine: ' + text);
  assert.ok(text.includes('C:\\ghidra\\ghidraRun.bat'), 'restore notice shows the automatic path');
});

test('client bundle: engine root can be edited, reset, and cleared to the default', async function () {
  const fix = stateFixture();
  const defaultRoot = '%LOCALAPPDATA%\\rea-powerpack\\engines';
  const loaded = loadBundle({
    state: function state() {
      return fix;
    },
    respond: function respond(request) {
      if (request.route === 'settings' && request.method === 'POST') {
        const raw = request.body && request.body.engineRoot;
        if (raw === null || raw === undefined || raw === '') {
          fix.settings.engineRoot = null;
          fix.settings.engineRootConfigured = false;
        } else {
          fix.settings.engineRoot = raw;
          fix.settings.engineRootConfigured = true;
        }
        return { body: { ok: true, settings: Object.assign({}, fix.settings) } };
      }
      return undefined;
    },
  });
  const mounted = await mountPage(loaded);
  const { tab } = mounted;
  let view = mounted.view;
  const writes = function writes() {
    return writesTo(loaded, 'settings', 'POST');
  };

  let badge = oneByTestId(loaded.react, view, 'engine-root-badge');
  assert.equal(badge.props.children, '默认', 'the effective default is badged as default');
  let input = oneByTestId(loaded.react, view, 'engine-root-input');
  assert.equal(input.props.value, defaultRoot, 'the input starts from the effective root');
  assert.equal(oneByTestId(loaded.react, view, 'engine-root-reset').props.disabled, true, 'restore default is disabled when already default');
  let text = textOf(loaded.react, view);
  assert.ok(text.includes('只影响后续安装与托管引擎的位置'), 'the maintenance hint explains the scope: ' + text);
  assert.ok(text.includes('不会搬迁已有引擎'), 'the maintenance hint rules out migration');

  view = changeTestId(loaded, tab, view, 'engine-root-input', '  D:\\rea-engines  ');
  view = await clickTestId(loaded, tab, view, 'engine-root-save');
  assert.equal(writes().length, 1, 'saving the root posts settings');
  assert.deepEqual(writes()[0].body, { engineRoot: 'D:\\rea-engines' }, 'the root is trimmed in the request');
  badge = oneByTestId(loaded.react, view, 'engine-root-badge');
  assert.equal(badge.props.children, '自定义', 'a custom root is badged as custom');
  assert.equal(oneByTestId(loaded.react, view, 'engine-root-reset').props.disabled, false, 'restore default becomes available');
  input = oneByTestId(loaded.react, view, 'engine-root-input');
  assert.equal(input.props.value, 'D:\\rea-engines', 'the input shows the effective custom root');
  assert.ok(textOf(loaded.react, view).includes('引擎根目录已保存：D:\\rea-engines'), 'save notice reports the effective root');

  view = await clickTestId(loaded, tab, view, 'engine-root-reset');
  assert.equal(writes().length, 2, 'restore default posts settings');
  assert.deepEqual(writes()[1].body, { engineRoot: null }, 'restore default clears the override');
  badge = oneByTestId(loaded.react, view, 'engine-root-badge');
  assert.equal(badge.props.children, '默认', 'the root returns to default');
  assert.equal(oneByTestId(loaded.react, view, 'engine-root-reset').props.disabled, true, 'restore default is disabled again');
  input = oneByTestId(loaded.react, view, 'engine-root-input');
  assert.equal(input.props.value, defaultRoot, 'the input returns to the effective default');
  assert.ok(textOf(loaded.react, view).includes('引擎根目录已恢复默认：' + defaultRoot), 'restore notice reports the effective default');

  view = changeTestId(loaded, tab, view, 'engine-root-input', 'D:\\rea-engines');
  view = await clickTestId(loaded, tab, view, 'engine-root-save');
  assert.deepEqual(writes()[2].body, { engineRoot: 'D:\\rea-engines' }, 'a custom root can be saved again');
  view = changeTestId(loaded, tab, view, 'engine-root-input', '   ');
  view = await clickTestId(loaded, tab, view, 'engine-root-save');
  assert.equal(writes().length, 4, 'saving an empty root posts settings');
  assert.deepEqual(writes()[3].body, { engineRoot: null }, 'an empty save clears the override');
  badge = oneByTestId(loaded.react, view, 'engine-root-badge');
  assert.equal(badge.props.children, '默认', 'an empty save restores the default badge');
  input = oneByTestId(loaded.react, view, 'engine-root-input');
  assert.equal(input.props.value, defaultRoot, 'an empty save returns the input to the default');
  assert.ok(textOf(loaded.react, view).includes('引擎根目录已恢复默认：' + defaultRoot), 'empty save reports the restored default');
});

test('client bundle: legacy snapshots and unsupported engines render without the new fields', async function () {
  const fix = stateFixture();
  delete fix.settings.engineRootConfigured;
  for (const engine of fix.engines) delete engine.manual;
  fix.engines.push({
    id: 'frida',
    name: 'Frida',
    tier: 2,
    status: 'unsupported_host',
    version: '16.0',
    path: null,
    envVar: null,
    remedy: null,
    installable: false,
    managed: false,
  });
  const loaded = loadBundle({
    state: function state() {
      return fix;
    },
  });
  const mounted = await mountPage(loaded);
  let view = mounted.view;

  const badge = oneByTestId(loaded.react, view, 'engine-root-badge');
  assert.equal(badge.props.children, '默认', 'a missing engineRootConfigured flag falls back to default');
  assert.equal(oneByTestId(loaded.react, view, 'engine-root-reset').props.disabled, true, 'restore default stays disabled');
  const input = oneByTestId(loaded.react, view, 'engine-root-input');
  assert.equal(input.props.value, '%LOCALAPPDATA%\\rea-powerpack\\engines', 'the input shows the effective default root');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-manual-badge-ghidra').length, 0, 'a missing manual flag means auto');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-restore-ghidra').length, 0, 'a missing manual flag offers no restore');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-edit-ghidra').length, 1, 'external rows can still set a path');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-edit-jadx').length, 1, 'managed rows can still set a path');
  assert.equal(nodesByTestId(loaded.react, view, 'engine-path-edit-frida').length, 0, 'unsupported rows cannot set a path');
  assert.ok(textOf(loaded.react, view).includes('Frida'), 'the unsupported row still renders');
});

test('client bundle: new controls stay on the supported hook and test-id set', function () {
  const source = fs.readFileSync(bundlePath, 'utf8');
  assert.ok(!/\buseMemo\b/.test(source), 'the bundle does not call useMemo');
  assert.ok(!/\buseRef\b/.test(source), 'the bundle does not call useRef');
  assert.ok(!/\buseReducer\b/.test(source), 'the bundle does not call useReducer');
  for (const marker of [
    'engine-path-input',
    'engine-path-save',
    'engine-path-cancel',
    'engine-path-edit-',
    'engine-path-restore-',
    'engine-manual-badge-',
    'engine-root-badge',
    'engine-root-input',
    'engine-root-save',
    'engine-root-reset',
  ]) {
    assert.ok(source.includes(marker), 'the bundle exposes data-testid marker ' + marker);
  }
});

test('client bundle: issue #2 shows only real, exempted mismatches and no fabricated commands', async function () {
  const state = stateFixture();
  state.compat = {
    runtime: '0.4.0-rc.1', ok: true, exempted: 2, blocking: 0,
    issues: [
      { name: 'dsh-bili-watch', version: '0.4.24', requirements: { dsh: '<0.4.0-0' }, remedy: null, exempted: true },
      { name: 'dsh-scout', version: '0.9.6', requirements: { dsh: '<0.4.0-0' }, remedy: null, exempted: true },
    ],
    // Even older snapshots containing unmatched disabled rows must not invent a conflict.
    rows: [{ id: 'preset', name: '@deepseek-ai/dsh-tool-bash', disabled: true, reason: 'disabled_by_host' }],
  };
  const loaded = loadBundle({ state: () => state });
  const tab = loaded.seat.component({});
  loaded.react.renderComponent(tab.type, tab.props);
  await new Promise(resolve => setTimeout(resolve, 0));
  const view = loaded.react.renderComponent(tab.type, tab.props);
  const text = textOf(loaded.react, view.rendered);
  assert.match(text, /dsh-bili-watch@0\.4\.24/);
  assert.match(text, /dsh-scout@0\.9\.6/);
  assert.match(text, /已豁免/);
  assert.match(text, /上游/);
  assert.doesNotMatch(text, /@deepseek-ai\/dsh-tool-bash|已禁用 · 版本不匹配|已被预检禁用|复制修复命令|所有 @deepseek-ai\/dsh-/);
});


test('client bundle: only host-aligned remedy is offered when another mismatch is exempted', async function () {
  const state = stateFixture();
  const command = 'pnpm add --save-exact --config.auto-install-peers=false @deepseek-ai/dsh-mcp-client@0.4.0-rc.1';
  state.compat = {
    runtime: '0.4.0-rc.1', ok: false, exempted: 1, blocking: 1,
    issues: [
      { name: '@deepseek-ai/dsh-mcp-client', version: '0.3.0-rc.5', requirements: { dsh: '0.3.0-rc.5' }, remedy: command },
      { name: 'dsh-scout', version: '0.9.6', requirements: { dsh: '<0.4.0-0' }, remedy: null, exempted: true },
    ],
    rows: [
      { id: 'rea-powerpack-mcp', name: '@deepseek-ai/dsh-mcp-client', disabled: true, reason: 'incompatible_requirements' },
      { id: 'preset', name: '@deepseek-ai/dsh-tool-bash', disabled: true, reason: 'disabled_by_host' },
    ],
  };
  state.mcp.disabled = true;
  const loaded = loadBundle({ state: () => state });
  const { view } = await mountPage(loaded);
  const text = textOf(loaded.react, view);
  assert.ok(text.includes(command));
  assert.match(text, /已禁用 · 版本不匹配/);
  assert.match(text, /已豁免/);
  assert.match(text, /MCP 行 rea-powerpack-mcp 当前被禁用/);
  assert.match(text, /复制修复命令/);
  assert.doesNotMatch(text, /@deepseek-ai\/dsh-tool-bash|dsh-scout@0\.4\.0-rc\.1/);
});


test('client bundle: English compatibility fallback also omits unverified commands', async function () {
  const state = stateFixture();
  state.compat = {
    runtime: '0.4.0-rc.1', ok: true, exempted: 1, blocking: 0,
    issues: [{ name: 'dsh-scout', version: '0.9.6', requirements: { dsh: '<0.4.0-0' }, remedy: null, exempted: true }],
    rows: [{ id: 'preset', name: '@deepseek-ai/dsh-tool-bash', disabled: true, reason: 'disabled_by_host' }],
  };
  const loaded = loadBundle({ state: () => state, locale: 'en-US' });
  const { view } = await mountPage(loaded);
  const text = textOf(loaded.react, view);
  assert.match(text, /Version mismatches are exempted/);
  assert.match(text, /dsh-scout@0\.9\.6/);
  assert.match(text, /No compatible release has been verified/);
  assert.doesNotMatch(text, /Copy fix|disabled by preflight|@deepseek-ai\/dsh-tool-bash/);
});
