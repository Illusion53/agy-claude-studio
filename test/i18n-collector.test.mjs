import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import core from '../src/i18n-core.js';
import cdp from '../src/cdp.js';
import { collectUntranslatedUi } from '../sidecars/studio/server/cdp-bridge.mjs';
import { registerStudioApis } from '../sidecars/studio/main.mjs';
import { matchesSelector } from './helpers/mock-dom.mjs';

// No real transport, renderer, filesystem config, user data, or remote pack.
const slot = 'new-conversation-button';
const host = 'https://127.0.0.1:4321';
const ws = 'ws://127.0.0.1:9222/devtools/page/';
const readUi = name => readFileSync(new URL('../sidecars/studio/ui/scripts/' + name, import.meta.url), 'utf8');
const texts = vm.runInNewContext(readUi('localization.js') + '\nTEXTS');
function page(id, overrides) {
  return { type: 'page', title: 'Synthetic window', url: host + '/settings', webSocketDebuggerUrl: ws + id, ...overrides };
}
function node({ tag = 'button', attrs = {}, text, parent, neverRead = false, hidden = false } = {}) {
  const firstChild = text === undefined ? null : { nodeType: 3, nodeValue: text };
  return {
    nodeType: 1, tagName: tag.toUpperCase(), id: attrs.id, parentElement: parent,
    firstChild, childNodes: firstChild ? [firstChild] : [],
    classList: { contains: cls => (attrs.class || '').split(' ').includes(cls) },
    hasAttribute: k => Object.hasOwn(attrs, k),
    get textContent() { assert.fail('never aggregate a subtree'); },
    get value() { assert.fail('never read input values'); },
    getAttribute(k) {
      if (neverRead && ['title', 'aria-label', 'data-tooltip-content'].includes(k)) assert.fail('read protected label');
      return attrs[k] ?? null;
    },
    getClientRects: () => hidden ? [] : [{}],
    matches(sel) {
      return sel.split(',').some(s => {
        const m = /^\[([\w-]+)\*="([^"]+)" i\]$/.exec(s.trim());
        return m ? (attrs[m[1]] || '').toLowerCase().includes(m[2]) : matchesSelector(this, s);
      });
    },
    closest(sel) {
      for (let p = this; p; p = p.parentElement) if (p.matches(sel)) return p;
      return null;
    },
  };
}
const button = (id, attrs, other) => node({ ...other, attrs: { 'data-testid': id, ...attrs } });
function fixture(elements, options = {}) {
  const tr = core.createDomTranslator(() => ({
    lang: 'zh-CN', dict: { 'New chat': '新对话' }, sentences: [['Create new chat', {}]],
    rules: [['^Start a new chat$', '', '开始对话']], timeRules: [],
  }), { optOut: ['.external-plugin'] });
  if (!options.native) tr.setLanguage('zh-CN', null);
  const window = { __agClaudeStudio: {}, __agCsI18n: tr, nativeStorage: options.webPreview ? null : {} };
  window.top = options.frame ? {} : window;
  const document = {
    querySelector: () => options.unmarked ? null : {},
    querySelectorAll(selector) {
      assert.match(selector, /^\[data-testid="[\w-]+"\]$/);
      return elements.filter(el => el.matches(selector));
    },
  };
  return { window, document, location: new URL(options.url || host + '/settings'), URL };
}
async function mocked(targets, pages = targets.map(([p]) => p)) {
  const calls = [], closed = [], values = [];
  const cdpClient = {
    readActivePorts: () => [9222],
    listPages: async (port, init) => { assert.equal(port, 9222); assert.equal(init.redirect, 'error'); return pages; },
    isAntigravityPageTarget: cdp.isAntigravityPageTarget,
    CdpSession: { async connect(sock) {
      calls.push(sock);
      const entry = targets.find(([p]) => p.webSocketDebuggerUrl === sock);
      assert.ok(entry, 'never connect to an unexpected endpoint');
      return {
        async evaluate(expression, asyncEval) {
          assert.equal(asyncEval, false);
          const value = typeof entry[1] === 'function' ? entry[1]() : vm.runInNewContext(expression, entry[1]);
          values.push(JSON.parse(JSON.stringify(value)));
          return value;
        },
        close() { closed.push(sock); },
      };
    } },
  };
  const answer = await collectUntranslatedUi({ manual: true }, { cdpClient });
  assert.deepEqual(calls, closed, 'all attempted sessions are closed');
  return { answer, calls, values };
}

test('fixed native controls only; no content/metadata/leaks before CDP serialization; deduplicate across windows', async () => {
  const unsafe = [
    'Open /tmp/example', 'Open C:\\fake\\path', 'fake@example.test', 'https://example.test',
    '809a85d9-27fe-4d27-aa25-726b1f23f128', 'apikey_demo_0123456789', 'newConversation',
    'Private planning notes', 'Open new chat for Example Team', 'Project North', 'Open new chat\nPrivate',
  ];
  const invalid = unsafe.map(v => button(slot, { title: v }));
  const zones = [
    node({ tag: 'code' }), node({ tag: 'pre' }), node({ attrs: { class: 'prose' } }),
    node({ attrs: { 'data-testid': 'conversation-row-sidebar' } }), node({ attrs: { 'data-testid': 'user-message-bubble' } }),
    node({ attrs: { 'data-testid': 'agent-response' } }), node({ attrs: { 'data-testid': 'diff-hunk' } }),
    node({ attrs: { class: 'textLayer' } }), node({ attrs: { translate: 'no' } }),
    node({ attrs: { class: 'external-plugin' } }), node({ attrs: { id: 'ag-usage-monitor-capsule' } }),
    node({ attrs: { 'data-testid': 'sidecar-iframe-slot' } }), node({ attrs: { contenteditable: '' } }),
    node({ attrs: { 'data-project-label': '' } }),
  ];
  // Use different slots to stay within per-slot limits while proving getters in all protected areas stay untouched.
  const forbidden = zones.map(parent => button('side-panel-new-tab-button', { title: 'Open a new tab' }, { parent, neverRead: true }));
  const fake = button('unknown-command', { title: 'Create new conversation' }, { neverRead: true });
  const mixed = button('voice-start-button', {});
  mixed.firstChild = { nodeType: 1, get textContent() { assert.fail('no subtree text'); } };
  mixed.childNodes = [mixed.firstChild];
  const first = fixture([
    ...invalid, ...forbidden, fake, mixed, button(slot, { title: 'Create new conversation', 'aria-label': 'New chat' }),
    button(slot, { title: 'Start a new chat', 'aria-label': 'Create new chat' }), // rule + sentence
    button('side-panel-new-tab-button', { title: 'Open a new tab' }, { hidden: true, neverRead: true }),
    button('automations-button', {}, { text: 'Manage all automations' }),
  ]);
  const second = fixture([button(slot, { title: 'Create new conversation' })]);
  const { answer, values } = await mocked([[page('a1'), first], [page('a2'), second]]);
  assert.deepEqual(values, [['Create new conversation', 'Manage all automations'], ['Create new conversation']]);
  assert.deepEqual(answer, { ok: true, partial: false, strings: ['Create new conversation', 'Manage all automations'] });
});

test('host, page, socket, runtime and in-renderer document guards fail closed', async () => {
  const real = page('f0');
  const targets = [
    [real, fixture([])], [page('f1'), fixture([], { frame: true })], [page('f2'), fixture([], { native: true })],
    [page('f3'), fixture([], { url: host + '/preview' })], [page('f4'), fixture([], { url: 'http://localhost:3333/' })],
    [page('f5'), fixture([], { unmarked: true })], [page('f6'), () => { throw new Error('Synthetic private error'); }],
    [page('f8'), fixture([], { webPreview: true })],
    [page('f7'), () => ['fake@example.test','PRIVATE_NAME','https://example.test']], // defense in depth
  ];
  const blocked = [
    { type: 'iframe' }, { url: 'https://example.test/' }, { url: host + '/preview' }, { url: 'plugin://test/' },
    { url: 'file:///tmp/preview.html' }, { url: host + '/sidecars/ui' }, { webSocketDebuggerUrl: ws.replace('9222','9111') + '1' },
    { webSocketDebuggerUrl: 'ws://example.test:9222/devtools/page/1' }, { webSocketDebuggerUrl: ws + 'x?target=y' },
  ].map((overrides, i) => page('9' + i, overrides));
  const { answer, calls } = await mocked(targets, [...targets.map(([p]) => p), ...blocked, real]);
  assert.equal(calls.length, targets.length);
  assert.deepEqual(answer, { ok: true, partial: true, strings: [] });
  assert.deepEqual((await mocked([])).answer, { ok: false, reason: 'unavailable' });
});

test('token-gated POST requires exactly the manual operation and never echos supplied input', async () => {
  let handler;
  registerStudioApis({ api(path, fn, method) {
    if (path === '/api/i18n/collect') { assert.equal(method, 'POST'); handler = fn; }
  } });
  for (const input of [undefined, {}, { manual: false }, { manual: true, url: 'https://example.test' }, { manual: true, selector: 'body' }]) {
    const res = await handler(input);
    assert.match(res.headers.get('cache-control'), /no-store/);
    assert.deepEqual(await res.json(), { ok: false, reason: 'manual_only' });
  }
});

function mockUI() {
  const elements = [];
  const document = { createElement(tag) {
    const el = {
      tag, children: [], attrs: {}, isConnected: true, listeners: {},
      append(...nodes) { this.children.push(...nodes); }, appendChild(n) { this.append(n); },
      setAttribute(k, v) { this.attrs[k] = v; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      async fire(type, trusted = true) { await this.listeners[type]?.({ isTrusted: trusted }); },
      click() { this.clicked = true; },
    };
    elements.push(el);
    return el;
  } };
  const requests = [], writes = [], downloads = [], revoked = [], saved = [];
  const ui = vm.runInNewContext(readUi('translation.js').split('    function getAiTrModelNote')[0] +
      '\n({ buildUiStringCollector, buildDepthControl })', {
    document,
    navigator: { clipboard: { writeText: async t => writes.push(t) } },
    URL: { createObjectURL(b) { downloads.push(b); return 'blob:fixture'; }, revokeObjectURL: s => revoked.push(s) },
    Blob, setTimeout: fn => fn(), saveOne(k, v) { saved.push([k, v]); },
    async apiFetch(path, { body }) {
      const record = { path, data: JSON.parse(body) };
      requests.push(record);
      return new Promise(resolve => { record.respond = data => resolve({ json: () => data }); });
    },
  });
  return { ...ui, elements, requests, writes, downloads, revoked, saved };
}

test('disclosure makes no request on build, toggle, or synthetic click; copy/export use the reviewed local report', async () => {
  const mock = mockUI();
  const copy = texts.en.collector;
  const details = mock.buildUiStringCollector(copy);
  const [summary, , controls, status, preview] = details.children;
  const [scan, clip, exp] = controls.children;
  assert.equal(summary.tag, 'summary');
  assert.ok(!details.open && clip.disabled && exp.disabled);
  details.open = true;
  await details.fire('toggle');
  await scan.fire('click', false);
  assert.deepEqual(mock.requests, []);
  const pending = scan.fire('click');
  await scan.fire('click'); // suppress double click
  assert.equal(mock.requests.length, 1);
  assert.equal(mock.requests[0].path, '/api/i18n/collect');
  assert.deepEqual(mock.requests[0].data, { manual: true });
  mock.requests[0].respond({ ok: true, strings: ['Create new conversation'], partial: true });
  await pending;
  assert.equal(status.textContent, copy.count(1) + ' ' + copy.partial);
  assert.deepEqual(mock.writes, []); assert.deepEqual(mock.downloads, []);
  assert.deepEqual(JSON.parse(preview.textContent), { strings: ['Create new conversation'] });
  await clip.fire('click');
  await exp.fire('click');
  assert.deepEqual(mock.writes, [preview.textContent]);
  assert.equal((await mock.downloads[0].text()).trim(), preview.textContent);
  assert.equal(mock.elements.at(-1).download, 'untranslated-ui.json');
  assert.deepEqual(mock.revoked, ['blob:fixture']);
  details.open = false;
  await details.fire('toggle');
  assert.ok(preview.hidden && clip.disabled && exp.disabled);
  assert.equal(preview.textContent, '');
  assert.equal(mock.requests.length, 1);
});

test('clear before rescanning and on failure; stale results after close never reappear', async () => {
  const mock = mockUI(), copy = texts.en.collector;
  const details = mock.buildUiStringCollector(copy);
  const [, , controls, status, preview] = details.children, [scan, clip] = controls.children;
  details.open = true;
  const stale = scan.fire('click');
  details.open = false; await details.fire('toggle'); details.open = true;
  const next = scan.fire('click');
  mock.requests[0].respond({ ok: true, strings: ['Create new conversation'] });
  await stale;
  assert.ok(clip.disabled && preview.hidden);
  mock.requests[1].respond({ ok: false }); await next;
  assert.equal(status.textContent, copy.unavailable);
  assert.equal(preview.textContent, '');
  const retry = scan.fire('click');
  mock.requests[2].respond({ ok: true, strings: [] }); await retry;
  assert.equal(status.textContent, copy.count(0));
  assert.ok(clip.disabled && preview.hidden);
});

test('all five language controls expose both local depths and the collector, without calling the API', async () => {
  for (const lang of ['en', 'ja', 'zh-CN', 'zh-TW', 'yue']) {
    const mock = mockUI(), text = texts[lang], [label, , opts] = text.items.translationDepth;
    const el = mock.buildDepthControl(opts, 'full', label);
    const [keep, full] = el.children;
    assert.equal(el.attrs['aria-label'], label);
    assert.equal(keep.attrs['aria-pressed'], 'false');
    assert.equal(full.attrs['aria-pressed'], 'true');
    assert.ok(keep.textContent && full.textContent && text.collector.hint);
    mock.buildUiStringCollector(text.collector);
    await full.fire('click');
    assert.deepEqual(mock.saved, []);
    await keep.fire('click');
    assert.deepEqual(mock.saved, [['translationDepth', 'keep-terms']]);
    assert.deepEqual(mock.requests, []);
  }
});
