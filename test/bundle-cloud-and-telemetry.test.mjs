import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import cdp from '../src/cdp.js';
import { matchesElement } from './helpers/mock-dom.mjs';

test('remote (cloud) conversation populates Token HUD, top bar, turn badges, and popover via live agentStateProvider when getCascadeTrajectory is unimplemented', async () => {
  const timers = new Set();
  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const children = [];
    const matchesSel = (n, sel) =>
      sel.split(',').some((part) => {
        const cleaned = part.trim().replace(/^:scope\s*>\s*/, '');
        const tokens = cleaned.split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesElement(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesElement(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      clientWidth: 600,
      offsetWidth: 600,
      clientHeight: 32,
      offsetHeight: 32,
      _text: opts.text || '',
      _html: '',
      style: { setProperty() {}, getPropertyValue() { return ''; }, removeProperty() {} },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) {
        this._html = String(v);
        children.length = 0;
        const mSpan = /<span>([^<]*)<\/span>/.exec(this._html);
        if (mSpan) this.appendChild(makeNode('span', { text: mSpan[1] }));
      },
      get innerHTML() {
        return this._html || children.map(c => `<${c.tagName}>${c.innerHTML}</${c.tagName}>`).join('') || this._text;
      },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = this;
        c.parentNode = this;
        const i = ref ? children.indexOf(ref) : -1;
        if (i >= 0) children.splice(i, 0, c);
        else children.push(c);
        return c;
      },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); if (k === 'class') node.className = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener() {},
      dispatch(ev, extra = {}) {
        const e = { type: ev, stopPropagation() {}, preventDefault() {}, ...extra };
        for (const cb of [...(listeners.get(ev) || [])]) cb(e);
      },
      matches(sel) { return matchesSel(this, sel); },
      closest(sel) { let c = this; while (c) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      getBoundingClientRect: () => ({ left: 100, top: 400, right: 620, bottom: 432, width: 520, height: 32 }),
      animate: () => ({ cancel() {}, finished: Promise.resolve() }),
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
        const out = [];
        const walk = (n, depth) => {
          for (const ch of n.children) {
            const matched = parts.some((p) => {
              if (p.startsWith(':scope >')) return depth === 0 && matchesSel(ch, p);
              return matchesSel(ch, p);
            });
            if (matched) out.push(ch);
            walk(ch, depth + 1);
          }
        };
        walk(this, 0);
        return out;
      },
    };
    return node;
  };

  const cascadeId = '9108d632-06be-4d5d-8338-3e81f464fbfd';
  const prefixedCascadeId = `v1/default/jetski_remote_agents_3p/${cascadeId}`;
  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const convView = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const u1 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Issue #4' });
  const r1Wrap = makeNode('div', { id: 'remote-turn1' });
  const r1 = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Analysis' });
  r1.__reactFiber$test = {
    memoizedProps: {
      cascadeId: prefixedCascadeId,
      stepIndex: 2,
      container: { cascadeId: prefixedCascadeId, steps: [{ stepIndex: 2 }] },
    },
    return: null,
  };
  r1Wrap.appendChild(r1);
  const u2 = makeNode('div', { attrs: { 'data-testid': 'user-input-step' }, text: 'Reply plan A' });
  const r2Wrap = makeNode('div', { id: 'remote-turn2' });
  const r2 = makeNode('div', { attrs: { 'data-testid': 'agent-response' }, text: 'Replied' });
  r2.__reactFiber$test = {
    memoizedProps: {
      cascadeId: prefixedCascadeId,
      stepIndex: 4,
      container: { cascadeId: prefixedCascadeId, steps: [{ stepIndex: 4 }] },
    },
    return: null,
  };
  r2Wrap.appendChild(r2);
  for (const el of [u1, r1Wrap, u2, r2Wrap]) convView.appendChild(el);

  const inputBox = makeNode('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeNode('div', { className: 'surface-composer-card' });
  const editorEl = makeNode('div', { attrs: { contenteditable: 'true', 'data-lexical-editor': 'true' } });
  const footer = makeNode('div', { className: 'agy-composer-footer' });
  footer.appendChild(makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 4 Hydrogen High' }));
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  // Live agentStateProvider starts empty (connecting), then streams cloud steps!
  let liveAgentState = {
    conversationId: cascadeId,
    status: 2,
    fullyIdle: false,
    trajectorySlice: {
      conversationId: cascadeId,
      totalStepsLength: 0,
      stepsSlice: { startIndex: 0 },
      stepsInSlice: [],
      generatorMetadatasInSlice: [],
    },
  };
  const providerListeners = new Set();
  let disposedListenerCount = 0;
  const liveProvider = {
    getState: () => liveAgentState,
    onDidChange: (cb) => {
      providerListeners.add(cb);
      return {
        dispose: () => {
          providerListeners.delete(cb);
          disposedListenerCount++;
        },
      };
    },
  };

  let getCascadeCalls = 0;
  let quotaCalls = 0;
  const rootStore = {
    getState: () => ({
      conversation: { convoState: { type: 'active', cascadeId } },
      trajectorySummaries: {
        summaries: {
          [cascadeId]: {
            cloud: true,
            stepCount: 0,
            status: 1,
            lastModifiedTime: { seconds: '1795181631' },
          },
        },
      },
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            fulfilledTimeStamp: 1795181631000,
            data: {
              groups: [{ name: 'Gemini', buckets: [{ window: '5h', disabled: false, remainingPct: 72 }] }],
              isInitialized: true,
            },
          },
        },
      },
    }),
    subscribe: () => () => {},
  };

  const trajCtx = {
    peek: (id) => (id === cascadeId ? liveProvider : undefined),
    getAgentStates: () => new Map([[cascadeId, { provider: liveProvider }]]),
    subscribe: (id) => (id === cascadeId ? { agentStateProvider: liveProvider, unsubscribe: () => {} } : undefined),
  };

  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() {
            getCascadeCalls++;
            throw new Error('ConnectError: [unimplemented] unimplemented: cloudproxy: GetConversation: unimplemented');
          },
          async retrieveUserQuotaSummary() {
            quotaCalls++;
            return {
              groups: [{ name: 'Gemini', buckets: [{ window: '5h', disabled: false, remainingPct: 72 }] }],
            };
          },
        },
        next: {
          memoizedValue: trajCtx,
          next: null,
        },
      },
    },
    return: null,
  };
  inputBox.__reactFiber$test = { memoizedProps: { cascadeId }, return: rootFiber };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeNode(t),
    getElementById: (id) => {
      const find = (n) => (n.id === id ? n : n.children.map(find).find(Boolean) || null);
      return find(html);
    },
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: `/c/${cascadeId}` },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => {
      const id = setTimeout(() => fn(Date.now()), 5);
      timers.add(id);
      return id;
    },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({
        ...cdp.DEFAULT_CONFIG,
        usageStatsEnabled: true,
        ringMode: 'quota',
        hudTopBar: true,
        hudBottomBar: true,
        turnBadges: true,
      }),
      sandbox
    );
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 60));

    // Must not call unimplemented getCascadeTrajectory for cloud: true summary
    assert.equal(getCascadeCalls, 0);
    assert.equal(quotaCalls, 0, 'Passive host modelQuotaApi cache must render 72% with zero auto quota RPCs');
    assert.equal(providerListeners.size, 1, 'Expected live subscription to cloud agentStateProvider.onDidChange');

    // Now cloud stream delivers steps with step-level modelUsage & empty generatorMetadata stubs
    liveAgentState = {
      conversationId: cascadeId,
      status: 1,
      fullyIdle: true,
      trajectorySlice: {
        conversationId: cascadeId,
        totalStepsLength: 5,
        stepsSlice: { startIndex: 0 },
        stepsInSlice: [
          {
            status: 3,
            metadata: { createdAt: { seconds: '1795180381' }, sourceTrajectoryStepInfo: { stepIndex: 0 } },
            step: { case: 'userInput', value: { query: '', userResponse: '看看 issue #4' } },
          },
          {
            status: 3,
            metadata: { createdAt: { seconds: '1795180385' }, sourceTrajectoryStepInfo: { stepIndex: 1 } },
            step: { case: 'viewFile', value: { absolutePathUri: 'file:///home/antigravity/repo/inject.js', lineRangeBytes: 9000 } },
          },
          {
            status: 3,
            metadata: {
              createdAt: { seconds: '1795180390' },
              viewableAt: { seconds: '1795180393' },
              finishedGeneratingAt: { seconds: '1795180398' },
              modelUsage: { inputTokens: '16000', cacheReadTokens: '30000', outputTokens: '1000', thinkingOutputTokens: '400', responseOutputTokens: '600' },
              modelInfo: { displayName: 'Gemini 4 Neon (High)', modelName: 'gemini-4-neon-high', maxTokens: 1048576 },
              sourceTrajectoryStepInfo: { stepIndex: 2 },
            },
            step: { case: 'plannerResponse', value: { response: '分析完成' } },
          },
          {
            status: 3,
            metadata: { createdAt: { seconds: '1795181503' }, sourceTrajectoryStepInfo: { stepIndex: 3 } },
            step: { case: 'userInput', value: { query: '', userResponse: '按方案 A 回复' } },
          },
          {
            status: 3,
            metadata: {
              createdAt: { seconds: '1795181510' },
              viewableAt: { seconds: '1795181513' },
              finishedGeneratingAt: { seconds: '1795181515' },
              modelUsage: { inputTokens: '4000', cacheReadTokens: '50000', outputTokens: '400', thinkingOutputTokens: '100', responseOutputTokens: '300' },
              modelInfo: { displayName: 'Gemini 4 Hydrogen (High)', modelName: 'gemini-4-hydrogen-high', maxTokens: 1048576 },
              sourceTrajectoryStepInfo: { stepIndex: 4 },
            },
            step: { case: 'plannerResponse', value: { response: '已回复' } },
          },
        ],
        generatorMetadatasInSlice: [0, 1, 2, 3, 4].map((i) => ({
          stepIndices: [i],
          metadata: {},
          plannerConfig: { modelName: 'Gemini 4 Hydrogen (High)' },
        })),
      },
    };
    for (const cb of [...providerListeners]) cb(liveAgentState);
    await new Promise((r) => setTimeout(r, 260));

    const statsBtn = footer.querySelector('.ag-cs-inline-stats');
    const ringBtn = footer.querySelector('.ag-cs-context-ring');
    const topBar = card.querySelector('.ag-cs-hud-top-bar');
    const botBar = card.querySelector('.ag-cs-hud-bottom-bar');
    assert.ok(statsBtn && ringBtn && topBar && botBar);

    // Inline stats reflects real remote calls, steps, speed, total tokens & cache hit
    assert.match(statsBtn.textContent, /^2 轮 5 步 · 200 tok\/s · 101\.4k tok · 80% 缓存$/);
    // Ring stays in quota mode (72%) while Top HUD bar consistently shows context % & 1.05M window!
    assert.equal(ringBtn.querySelector('span')?.textContent, '72%');
    assert.ok(topBar.innerHTML.includes('剩余 95%'), `Expected top bar context remaining 95%, got ${topBar.innerHTML}`);
    assert.ok(topBar.innerHTML.includes('/ 1.05M'), `Expected top bar 1.05M window, got ${topBar.innerHTML}`);
    assert.ok(topBar.innerHTML.includes('已用 54.3K'), `Expected top bar used 54.3K, got ${topBar.innerHTML}`);
    assert.ok(topBar.innerHTML.includes('缓存 80%'), `Expected top bar cache 80%, got ${topBar.innerHTML}`);

    // Per-turn badges mount on BOTH turns even with prefixed v1/default/jetski_remote_agents_3p/ Fiber cascadeId!
    const bar1 = r1Wrap.querySelector('.ag-cs-turn-bar');
    const bar2 = r2Wrap.querySelector('.ag-cs-turn-bar');
    assert.ok(bar1 && bar1.innerHTML.includes('#T1'), 'Expected #T1 badge in remote conversation');
    assert.ok(bar2 && bar2.innerHTML.includes('#T2'), 'Expected #T2 badge in remote conversation');

    // Clicking stats opens popover with full remote telemetry
    statsBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    const pop = body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop);
    assert.ok(pop.innerHTML.includes('1.05M'));
    assert.ok(pop.innerHTML.includes('Gemini 4 Hydrogen (High)'));

    assert.equal(getCascadeCalls, 0);
    assert.equal(quotaCalls, 0, 'Passive host modelQuotaApi cache must render 72% with zero auto quota RPCs');

    // Teardown must dispose agentStateProvider listener cleanly
    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
    assert.equal(providerListeners.size, 0);
    assert.ok(disposedListenerCount >= 1);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('fallback to createAgentStateProviderForConvo when getCascadeTrajectory throws cloudproxy unimplemented without cloud summary flag', async () => {
  const timers = new Set();
  const makeNode = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const matchesSimple = (n, sel) => {
      if (!n || n.nodeType !== 1) return false;
      let rest = sel.trim();
      const tm = /^[a-zA-Z0-9_-]+/.exec(rest);
      if (tm) {
        if (n.tagName !== tm[0].toUpperCase()) return false;
        rest = rest.slice(tm[0].length);
      }
      while (rest) {
        if (rest[0] === '.') {
          const m = /^\.([a-zA-Z0-9_-]+)/.exec(rest);
          if (!m || !n.classList.contains(m[1])) return false;
          rest = rest.slice(m[0].length);
        } else if (rest[0] === '[') {
          const m = /^\[([^\]=]+)(?:="([^"]*)")?\]/.exec(rest);
          if (!m) return false;
          const ok = m[2] === undefined ? n.hasAttribute(m[1]) : n.getAttribute(m[1]) === m[2];
          if (!ok) return false;
          rest = rest.slice(m[0].length);
        } else {
          return false;
        }
      }
      return true;
    };
    const matchesSel = (n, sel) =>
      sel.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (tokens.length === 0 || !matchesSimple(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    return {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      clientWidth: 400,
      offsetWidth: 400,
      clientHeight: 30,
      offsetHeight: 30,
      _text: opts.text || '',
      _html: '',
      style: { setProperty() {}, getPropertyValue() { return ''; }, removeProperty() {} },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) {
        this._html = String(v);
        children.length = 0;
        const mSpan = /<span>([^<]*)<\/span>/.exec(this._html);
        if (mSpan) this.appendChild(makeNode('span', { text: mSpan[1] }));
      },
      get innerHTML() { return this._html; },
      get firstChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) { c.parentElement = this; c.parentNode = this; const i = ref ? children.indexOf(ref) : -1; if (i >= 0) children.splice(i, 0, c); else children.push(c); return c; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener() {},
      removeEventListener() {},
      matches(sel) { return matchesSel(this, sel); },
      closest(sel) { let c = this; while (c) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      getBoundingClientRect: () => ({ left: 10, top: 100, right: 310, bottom: 130, width: 300, height: 30 }),
      animate: () => ({ cancel() {}, finished: Promise.resolve() }),
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (matchesSel(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
    };
  };

  const cascadeId = '87822bdb-220b-46cb-b17e-eb9cbad81014';
  const html = makeNode('html');
  const head = makeNode('head');
  const body = makeNode('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);
  const convView = makeNode('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const inputBox = makeNode('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeNode('div', { className: 'surface-composer-card' });
  const footer = makeNode('div', { className: 'agy-composer-footer' });
  footer.appendChild(makeNode('button', { attrs: { 'data-testid': 'model-selector-trigger' }, text: 'Gemini 4 Neon High' }));
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  let getCascadeAttempts = 0;
  let tempProviderDisposed = 0;
  const rootStore = {
    getState: () => ({ trajectorySummaries: { summaries: {} } }),
    subscribe: () => () => {},
  };
  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          async getCascadeTrajectory() {
            getCascadeAttempts++;
            throw new Error('ConnectError: [unimplemented] unimplemented: cloudproxy: GetConversation: unimplemented');
          },
          createAgentStateProviderForConvo(id) {
            let st = { conversationId: id, status: 2, trajectorySlice: { stepsInSlice: [] } };
            const listeners = new Set();
            const t = setTimeout(() => {
              st = {
                conversationId: id,
                status: 1,
                fullyIdle: true,
                trajectorySlice: {
                  conversationId: id,
                  totalStepsLength: 2,
                  stepsSlice: { startIndex: 0 },
                  stepsInSlice: [
                    { status: 3, metadata: { createdAt: { seconds: '1795189880' } }, step: { case: 'userInput', value: { userResponse: '环境信息' } } },
                    {
                      status: 3,
                      metadata: {
                        createdAt: { seconds: '1795189882' },
                        viewableAt: { seconds: '1795189884' },
                        finishedGeneratingAt: { seconds: '1795189886' },
                        modelUsage: { inputTokens: '12000', cacheReadTokens: '18000', outputTokens: '300', thinkingOutputTokens: '100', responseOutputTokens: '200' },
                        modelInfo: { displayName: 'Gemini 4 Neon (High)', maxTokens: 1048576 },
                      },
                      step: { case: 'plannerResponse', value: { response: 'Linux x86_64' } },
                    },
                  ],
                  generatorMetadatasInSlice: [{ stepIndices: [1], metadata: {} }],
                },
              };
              for (const cb of [...listeners]) cb(st);
            }, 25);
            timers.add(t);
            return {
              getState: () => st,
              onDidChange: (cb) => {
                listeners.add(cb);
                return { dispose: () => listeners.delete(cb) };
              },
              dispose: () => { tempProviderDisposed++; listeners.clear(); },
            };
          },
        },
      },
    },
    return: null,
  };
  inputBox.__reactFiber$test = { memoizedProps: { cascadeId }, return: rootFiber };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeNode(t),
    getElementById: () => null,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };
  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: `/c/${cascadeId}` },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 5); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'context' }), sandbox);
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 120));

    assert.equal(getCascadeAttempts, 1, 'Should attempt getCascadeTrajectory once then remember cloud-only failure');
    assert.ok(tempProviderDisposed >= 1, 'Temporary agentStateProvider must be disposed after snapshot');
    assert.match(footer.querySelector('.ag-cs-inline-stats')?.textContent || '', /^1 轮 2 步 · 150 tok\/s · 30\.3k tok · 60% 缓存$/);
    assert.equal(footer.querySelector('.ag-cs-context-ring span')?.textContent, '97%');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('hudBottomBar reads passive host quota cache in context mode without auto RPC, low-context triggers /compact warning on target composer, copy reports telemetry, and 3-way loadSettings preserves local edits', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const children = [];
    const matchesSel = (n, sel) =>
      sel.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (!tokens.length || !matchesElement(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesElement(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const el = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: opts.id || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      clientWidth: 420,
      offsetWidth: 420,
      clientHeight: 32,
      offsetHeight: 32,
      _text: opts.text || '',
      _html: '',
      _props: {},
      style: {
        setProperty(k, v) { el._props[k] = String(v); },
        getPropertyValue(k) { return el._props[k] || ''; },
        removeProperty(k) { delete el._props[k]; },
      },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) {
        this._html = String(v);
        children.length = 0;
        const mBtn = /data-hud-compact-btn="1"/.test(this._html);
        if (mBtn) {
          this.appendChild(makeEl('button', { className: 'ag-cs-hud-compact-btn', attrs: { 'data-hud-compact-btn': '1' }, text: '/compact' }));
        }
        const acts = Array.from(this._html.matchAll(/data-ctx-act="([^"]+)"/g));
        for (const m of acts) {
          this.appendChild(makeEl('button', { className: 'ag-cs-ctx-act-btn', attrs: { 'data-ctx-act': m[1] } }));
        }
        const mSpan = /<span>([^<]*)<\/span>/.exec(this._html);
        if (mSpan) this.appendChild(makeEl('span', { text: mSpan[1] }));
      },
      get innerHTML() { return this._html; },
      get childElementCount() { return children.length; },
      get firstChild() { return children[0] || null; },
      get firstElementChild() { return children[0] || null; },
      get lastElementChild() { return children[children.length - 1] || null; },
      appendChild(ch) { ch.parentElement = ch.parentNode = el; children.push(ch); return ch; },
      insertBefore(ch, ref) { ch.parentElement = ch.parentNode = el; const i = ref ? children.indexOf(ref) : -1; if (i >= 0) children.splice(i, 0, ch); else children.push(ch); return ch; },
      removeChild(ch) { const i = children.indexOf(ch); if (i >= 0) children.splice(i, 1); ch.parentElement = ch.parentNode = null; return ch; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (el.parentElement) el.parentElement.removeChild(el); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') el.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      toggleAttribute(k, f) { const on = f === undefined ? !attrs.has(k) : Boolean(f); if (on) attrs.set(k, ''); else attrs.delete(k); return on; },
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener(ev, cb) { const arr = listeners.get(ev); if (arr) { const i = arr.indexOf(cb); if (i >= 0) arr.splice(i, 1); } },
      dispatch(ev, payload = {}) { for (const fn of [...(listeners.get(ev) || [])]) fn({ type: ev, stopPropagation() {}, preventDefault() {}, ...payload }); },
      focus() {},
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      getBoundingClientRect: () => ({ left: 10, top: 320, right: 430, bottom: 352, width: 420, height: 32 }),
      closest(sel) { let c = el; while (c) { if (matchesSel(c, sel)) return c; c = c.parentElement; } return null; },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (matchesSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  // Two composer boxes: an unrelated earlier box (hidden/other) and our active card's box!
  const otherBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const otherEd = makeEl('div', { attrs: { contenteditable: 'true' }, text: 'untouched other composer' });
  otherBox.appendChild(otherEd);
  body.appendChild(otherBox);

  const cascadeId = 'low-ctx-convo-1';
  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const activeBox = makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const activeEd = makeEl('div', { attrs: { contenteditable: 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  card.appendChild(activeEd);
  card.appendChild(footer);
  activeBox.appendChild(card);
  convView.appendChild(activeBox);
  body.appendChild(convView);

  let quotaCalls = 0;
  let copiedText = '';
  const fakeTraj = {
    trajectory: {
      steps: [
        { status: 3, metadata: { createdAt: '2026-11-17T12:00:00Z' }, step: { case: 'userInput', value: { query: 'Trim context window' } } },
        { status: 3, metadata: { createdAt: '2026-11-17T12:00:05Z' }, step: { case: 'plannerResponse', value: { response: 'Working...' } } },
      ],
      generatorMetadata: [
        {
          stepIndices: [1],
          metadata: {
            value: {
              modelDisplayName: 'Claude Sonnet 4.5',
              usage: { inputTokens: '12000', cacheReadTokens: '160000', outputTokens: '4000', model: 1001 },
              chatStartMetadata: {
                contextWindowMetadata: { maxContextTokens: 200000, estimatedTokensUsed: 176000 }, // 12% free (<= 20%)
              },
            },
          },
        },
      ],
    },
  };
  const fakeRootStore = {
    getState: () => ({
      trajectorySummaries: { [cascadeId]: { summary: { stepCount: 2, status: 1 } } },
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            endpointName: 'getModelQuota',
            fulfilledTimeStamp: Date.now() - 2000,
            data: {
              groups: [
                {
                  displayName: 'Claude Sonnet',
                  buckets: [
                    {
                      bucketId: 'b5h',
                      window: '5h',
                      remaining: { case: 'remainingFraction', value: 0.65 },
                      resetTime: new Date(Date.now() + 3600000).toISOString(),
                    },
                  ],
                },
              ],
              isInitialized: true,
            },
          },
        },
      },
    }),
    subscribe: () => () => {},
  };
  const fakeSvc = {
    async getCascadeTrajectory() { return fakeTraj; },
    async retrieveUserQuotaSummary() {
      quotaCalls++;
      return {
        groups: [
          {
            displayName: 'Claude Sonnet',
            buckets: [
              {
                bucketId: 'b5h',
                window: '5h',
                remaining: { case: 'remainingFraction', value: 0.65 },
                resetTime: new Date(Date.now() + 3600000).toISOString(),
              },
            ],
          },
        ],
      };
    },
  };
  activeBox.__reactFiber$test = {
    memoizedProps: { cascadeId, store: fakeRootStore, getCascadeTrajectory: fakeSvc.getCascadeTrajectory },
    dependencies: { firstContext: { memoizedValue: fakeSvc, next: null } },
    return: null,
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeEl(t),
    getElementById: () => null,
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };
  const storage = { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } };
  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN', clipboard: { writeText: async (t) => { copiedText = t; } } },
    location: { pathname: `/c/${cascadeId}` },
    localStorage: storage,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => { const id = setTimeout(() => fn(Date.now()), 5); timers.add(id); return id; },
    cancelAnimationFrame: (id) => { timers.delete(id); clearTimeout(id); },
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    InputEvent: class { constructor(t, o) { this.type = t; Object.assign(this, o); } },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(
      cdp.buildInjectExpression({ ...cdp.DEFAULT_CONFIG, usageStatsEnabled: true, ringMode: 'context', hudBottomBar: true, hudTopBar: true }),
      sandbox
    );
    assert.equal(res.status, 'ok');
    await new Promise((r) => setTimeout(r, 120));

    // 1. hudBottomBar must read passive host modelQuotaApi cache without auto quota RPC
    assert.equal(quotaCalls, 0, 'Expected hudBottomBar to read passive host cache with zero auto quota RPCs');
    const botBar = card.querySelector('.ag-cs-hud-bottom-bar');
    assert.ok(botBar && botBar.innerHTML.includes('65%'), `Expected bottom HUD bar to render 65% quota, got ${botBar?.innerHTML}`);

    // 2. Low context (12% remaining <= 20%) flags context ring, top bar & /compact button
    const ringBtn = footer.querySelector('.ag-cs-context-ring');
    const topBar = card.querySelector('.ag-cs-hud-top-bar');
    assert.ok(ringBtn);
    assert.equal(ringBtn?.getAttribute('data-ctx-low'), 'warn');
    assert.equal(topBar?.getAttribute('data-ctx-low'), 'warn');

    // 3. Clicking context ring opens breakdown popover with low-ctx banner & working Copy button
    ringBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 40));
    const pop = body.querySelector('.ag-cs-ctx-popover');
    assert.ok(pop);
    assert.ok(pop.innerHTML.includes('ag-cs-ctx-warn-banner'));
    assert.ok(!pop.innerHTML.includes('ag-cs-ctx-cost'));

    assert.equal(pop.querySelector('button[data-ctx-act="export"]'), null);
    const copyBtn = pop.querySelector('button[data-ctx-act="copy"]');
    copyBtn.dispatch('click');
    await new Promise((r) => setTimeout(r, 30));
    assert.match(copiedText, /会话累计/);
    assert.doesNotMatch(copiedText, /参考 API|费用/);

    // 4. Scoped /compact fills activeEd ONLY and leaves otherEd untouched
    const compactBtn = topBar.querySelector('[data-hud-compact-btn="1"]');
    assert.ok(compactBtn);
    compactBtn.dispatch('click');
    assert.equal(activeEd.textContent, '/compact');
    assert.equal(otherEd.textContent, 'untouched other composer');

    // 5. 3-way loadSettings merge keeps local UI preference (hudRimProgress=true) when external config changes only palette
    const savedMap = JSON.parse(storage.getItem('agClaudeStyle.settings.v1') || '{}');
    savedMap.hudRimProgress = true;
    storage.setItem('agClaudeStyle.settings.v1', JSON.stringify(savedMap));
    sandbox.window.__agClaudeStudio.refreshConfig({
      ...cdp.DEFAULT_CONFIG,
      ringMode: 'context',
      hudBottomBar: true,
      hudTopBar: true,
      palette: 'claude',
    });
    const stAfter = sandbox.window.__agClaudeStudio.getState();
    assert.equal(stAfter.cfg.palette, 'claude');
    assert.equal(stAfter.cfg.hudRimProgress, true);

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});

test('stale async fetchActiveConvo response is discarded when reused composer card navigates to home or empty cascadeId', async () => {
  const timers = new Set();
  const makeEl = (tag, opts = {}) => {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    const classes = new Set((opts.className || '').split(/\s+/).filter(Boolean));
    const children = [];
    const listeners = new Map();
    const matchesSimple = (n, simple) => {
      if (!n || n.nodeType !== 1) return false;
      let rest = simple.trim();
      const attrMatches = [...rest.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/g)];
      for (const m of attrMatches) {
        const [, k, v] = m;
        if (v === undefined) {
          if (!n.hasAttribute(k)) return false;
        } else if (n.getAttribute(k) !== v) return false;
      }
      rest = rest.replace(/\[[^\]]+\]/g, '');
      const clsMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
      for (const m of clsMatches) if (!n.classList.contains(m[1])) return false;
      rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, '');
      const idMatch = rest.match(/#([a-zA-Z0-9_\\.-]+)/);
      if (idMatch && n.id !== idMatch[1].replace(/\\/g, '')) return false;
      rest = rest.replace(/#[a-zA-Z0-9_\\.-]+/g, '');
      if (rest && n.tagName !== rest.toUpperCase()) return false;
      return true;
    };
    const matchesChain = (n, sel) =>
      sel.split(',').some((part) => {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        if (!tokens.length || !matchesSimple(n, tokens[tokens.length - 1])) return false;
        let cur = n.parentElement;
        let idx = tokens.length - 2;
        while (cur && idx >= 0) {
          if (matchesSimple(cur, tokens[idx])) idx -= 1;
          cur = cur.parentElement;
        }
        return idx < 0;
      });
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.get('id') || '',
      children,
      parentElement: null,
      parentNode: null,
      isConnected: true,
      _text: opts.text || '',
      style: { _props: {}, setProperty(k, v) { this._props[k] = String(v); }, getPropertyValue(k) { return this._props[k] || ''; }, removeProperty(k) { delete this._props[k]; } },
      classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      get className() { return Array.from(classes).join(' '); },
      set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return children.length ? children.map((c) => c.textContent).join('') : this._text; },
      set textContent(v) { children.length = 0; this._text = String(v); },
      set innerHTML(v) { this._html = String(v); },
      get innerHTML() { return this._html || ''; },
      appendChild(c) { c.parentElement = this; c.parentNode = this; children.push(c); return c; },
      insertBefore(c, ref) {
        c.parentElement = this;
        c.parentNode = this;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, c);
        else children.push(c);
        return c;
      },
      get firstChild() { return children[0] || null; },
      getContext() { return null; },
      removeChild(c) { const i = children.indexOf(c); if (i >= 0) children.splice(i, 1); c.parentElement = null; c.parentNode = null; return c; },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i >= 0) {
          children.splice(i, 1);
          c.parentElement = null;
        }
        return c;
      },
      remove() { if (this.parentElement) this.parentElement.removeChild(this); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === 'id') node.id = String(v); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener(ev, cb) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(cb); },
      removeEventListener(ev, cb) { const a = listeners.get(ev); if (a) { const i = a.indexOf(cb); if (i >= 0) a.splice(i, 1); } },
      getBoundingClientRect() { return { left: 0, top: 0, right: 400, bottom: 40, width: 400, height: 40 }; },
      animate() { return { cancel() {}, finished: Promise.resolve() }; },
      closest(sel) { let cur = this; while (cur) { if (matchesChain(cur, sel)) return cur; cur = cur.parentElement; } return null; },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (matchesChain(c, sel)) out.push(c);
            walk(c);
          }
        };
        walk(this);
        return out;
      },
    };
    return node;
  };

  const cascadeA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body', { className: 'theme-dark' });
  html.appendChild(head);
  html.appendChild(body);

  const convView = makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeA } });
  const inputBox = makeEl('div', { id: 'antigravity.agentSidePanelInputBox', attrs: { 'data-testid': 'agent-input-box' } });
  const card = makeEl('div', { className: 'surface-composer-card' });
  const editorEl = makeEl('div', { attrs: { contenteditable: 'true' } });
  const footer = makeEl('div', { className: 'agy-composer-footer' });
  card.appendChild(editorEl);
  card.appendChild(footer);
  inputBox.appendChild(card);
  convView.appendChild(inputBox);
  body.appendChild(convView);

  let resolveFetchA = null;
  const deferredTrajA = new Promise((resolve) => { resolveFetchA = resolve; });
  const rootStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: { [cascadeA]: { stepCount: 2, lastModifiedTime: '2026-11-26T10:00:00Z' } },
      },
    }),
    subscribe: () => () => {},
  };
  const rootFiber = {
    memoizedProps: { store: rootStore },
    dependencies: {
      firstContext: {
        memoizedValue: {
          getCascadeTrajectory: () => deferredTrajA,
          retrieveUserQuotaSummary: async () => ({ groups: [] }),
        },
      },
    },
    return: null,
  };
  inputBox.__reactFiber$test = {
    memoizedProps: { cascadeId: cascadeA },
    return: rootFiber,
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (t) => makeEl(t),
    getElementById: (id) => html.querySelector(`#${id}`),
    querySelector: (s) => html.querySelector(s),
    querySelectorAll: (s) => html.querySelectorAll(s),
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    window: null,
    globalThis: null,
    document: doc,
    navigator: { language: 'zh-CN' },
    location: { pathname: `/conversation/${cascadeA}` },
    localStorage: { _m: {}, getItem(k) { return this._m[k] || null; }, setItem(k, v) { this._m[k] = String(v); } },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false }),
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 5),
    cancelAnimationFrame: (id) => clearTimeout(id),
    setTimeout: (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; },
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    setInterval: () => 1,
    clearInterval: () => {},
    performance: { now: () => Date.now() },
    Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, Promise, Uint8Array, Float32Array, Intl,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  try {
    const res = vm.runInNewContext(cdp.buildInjectExpression(cdp.DEFAULT_CONFIG), sandbox);
    assert.equal(res.status, 'ok');
    assert.equal(typeof resolveFetchA, 'function', 'in-flight trajectory request started for cascadeA');

    // Simulate switching to a transient empty-cascadeId state / home view while reusing the exact same card node
    convView.removeAttribute('data-cascade-id');
    inputBox.__reactFiber$test.memoizedProps.cascadeId = '';
    sandbox.location.pathname = '/';
    const homeWrap = makeEl('div', { className: 'agy-home' });
    convView.removeChild(inputBox);
    body.removeChild(convView);
    homeWrap.appendChild(inputBox);
    body.appendChild(homeWrap);

    // Trigger sync on Home so card resets to empty home data before stale cascadeA resolves
    sandbox.window.__agClaudeStudio.refreshConfig(cdp.DEFAULT_CONFIG);
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(card._agCsLastData.calls, 0);

    // Now the stale cascadeA trajectory resolves late — must be discarded, never overwriting the Home card
    resolveFetchA({
      trajectory: {
        steps: [
          { status: 3, step: { case: 'userInput', value: { query: 'Old convo' } } },
          { status: 3, step: { case: 'plannerResponse', value: { response: 'Old reply' } } },
        ],
        generatorMetadata: [
          {
            stepIndices: [0, 1],
            metadata: {
              value: {
                modelDisplayName: 'Gemini 4 Neon',
                usage: { inputTokens: '40000', cacheReadTokens: '10000', outputTokens: '2500' },
                chatStartMetadata: {
                  contextWindowMetadata: { estimatedTokensUsed: 50000, maxContextTokens: 256000 },
                },
              },
            },
          },
        ],
      },
    });
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(card._agCsLastData.calls, 0, 'stale cascadeA response must not overwrite reused card on Home');
    const statsBtn = footer.querySelector('.ag-cs-inline-stats');
    assert.ok(statsBtn && !statsBtn.textContent.includes('52.5K'), 'footer stats must not display stale cascadeA tokens');

    vm.runInNewContext(cdp.REMOVE_EXPRESSION, sandbox);
  } finally {
    for (const id of timers) clearTimeout(id);
  }
});
