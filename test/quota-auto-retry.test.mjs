import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const cdp = require('../src/cdp.js');
const quotaRetryCore = require('../src/quota-retry-core.js');
const i18nLocales = require('../src/i18n-locales.js');
const i18nCore = require('../src/i18n-core.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ── 1. Duration Parsing Across All 5 Locales & Edge Cases ───────────────────

test('parseResetDurationMs parses EN, zh-CN, zh-TW, yue, and ja bare durations accurately', () => {
  const S = 1000;
  const M = 60 * S;
  const H = 60 * M;
  const D = 24 * H;
  const W = 7 * D;

  const cases = [
    ['1d 2h 3m 4s', 1 * D + 2 * H + 3 * M + 4 * S],
    ['45m', 45 * M],
    ['30s', 30 * S],
    ['2 hours 15 minutes', 2 * H + 15 * M],
    ['1 hr 5 min', 1 * H + 5 * M],
    ['in 12 seconds', 12 * S],
    ['1 day, 4 hrs and 30 mins', 1 * D + 4 * H + 30 * M],
    ['1 week 2 days', 1 * W + 2 * D],
    ['1.5h', 90 * M],
    ['03:20', 3 * M + 20 * S],
    ['01:12:05', 1 * H + 12 * M + 5 * S],
    ['less than a minute', 1 * M],
    ['< 1m', 1 * M],
    ['1天2小时3分4秒', 1 * D + 2 * H + 3 * M + 4 * S],
    ['3 分 20 秒', 3 * M + 20 * S],
    ['2 小時 10 分', 2 * H + 10 * M],
    ['2個鐘15分', 2 * H + 15 * M],
    ['2日3個鐘', 2 * D + 3 * H],
    ['1時間30分45秒', 1 * H + 30 * M + 45 * S],
    ['3分20秒', 3 * M + 20 * S],
    ['1分未満', 1 * M],
  ];

  for (const [input, expected] of cases) {
    assert.equal(quotaRetryCore.parseResetDurationMs(input), expected, `Failed bare parse for: ${input}`);
  }
});

test('parseResetDurationMs parses full Antigravity quota banners without misreading 5-hour limit window', () => {
  const S = 1000;
  const M = 60 * S;
  const H = 60 * M;
  const D = 24 * H;

  const banners = [
    [
      'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 3m 20s.',
      3 * M + 20 * S,
    ],
    ['You have hit your 5-hour limit, it refreshes in 1h 12m.', 1 * H + 12 * M],
    [
      'You have hit your 5-hour limit, it refreshes in 1h 12m. If on a supported paid plan, you can use AI credits in the interim or upgrade to a higher tier.',
      1 * H + 12 * M,
    ],
    ['You have hit your weekly limit, it refreshes in 2d 3h.', 2 * D + 3 * H],
    [
      'You have hit your weekly limit, the 5-hour limit does not currently apply. Your weekly limit will fully refresh in 6 days, 22 hours.',
      6 * D + 22 * H,
    ],
    ['You have used all of your 5-hour limit, it will fully refresh in 45m.', 45 * M],
    ['个人配额已用尽，请升级订阅以提升额度上限。将于 3 分 20 秒后重置。', 3 * M + 20 * S],
    ['5 小时额度已用尽，将于 1 小时 12 分钟后重置。', 1 * H + 12 * M],
    ['本周额度已用尽，当前不适用 5 小时额度限制。本周额度将于 2天3小时后完全重置。', 2 * D + 3 * H],
    ['5 小時額度已用盡，將於 1 小時 12 分鐘後重設。', 1 * H + 12 * M],
    ['5 個鐘額度用晒，1個鐘12分鐘後會重設。', 1 * H + 12 * M],
    ['今個禮拜額度用晒，暫時唔適用 5 個鐘額度限制。今個禮拜額度會喺 2日3個鐘後完全重設。', 2 * D + 3 * H],
    ['5時間上限に達しました。1時間12分後にリセットされます。', 1 * H + 12 * M],
    [
      '個人クォータの上限に達しました。上限を引き上げるにはサブスクリプションをアップグレードしてください。3分20秒後にリセットされます。',
      3 * M + 20 * S,
    ],
  ];

  for (const [text, expected] of banners) {
    assert.equal(quotaRetryCore.parseResetDurationMs(text), expected, `Banner parse mismatch for: ${text}`);
    assert.equal(quotaRetryCore.isQuotaExhaustedText(text), true, `Expected quota-exhausted=true for: ${text}`);
  }
});

test('parseResetDurationMs works seamlessly on actual i18n-core translated quota strings for all locales', () => {
  const sources = [
    ['Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 3m 20s.', 200_000],
    ['You have hit your 5-hour limit, it refreshes in 1h 12m.', 4_320_000],
    ['You have hit your weekly limit, it refreshes in 2d 3h.', 183_600_000],
    [
      'You have hit your weekly limit, the 5-hour limit does not currently apply. Your weekly limit will fully refresh in 6 days, 22 hours.',
      597_600_000,
    ],
  ];

  const translator = i18nCore.createDomTranslator(i18nLocales.resolveLocaleBundle);
  for (const lang of ['zh-CN', 'zh-TW', 'yue', 'ja']) {
    translator.setLanguage(lang);
    for (const [src, expectedMs] of sources) {
      const translated = translator.t(src) || src;
      assert.notEqual(translated, src, `[${lang}] expected localized translation for: ${src}`);
      assert.equal(
        quotaRetryCore.isQuotaExhaustedText(translated),
        true,
        `[${lang}] isQuotaExhaustedText failed on: ${translated}`
      );
      assert.equal(
        quotaRetryCore.parseResetDurationMs(translated),
        expectedMs,
        `[${lang}] parseResetDurationMs failed on: ${translated}`
      );
    }
  }
});

test('parseResetDurationMs and isQuotaExhaustedText reject invalid, zero, negative, huge, and non-exhausted inputs', () => {
  for (const bad of ['', null, undefined, '0s', '-5m', 'Resets in 0s.', '999 days', '5mo', '500ms', 'hello 3m world', 'Network error. Please retry.']) {
    assert.equal(quotaRetryCore.parseResetDurationMs(bad), null, `Expected null for invalid input: ${String(bad)}`);
  }

  for (const nonExhausted of [
    'You have used some of your 5-hour limit, it will fully refresh in 3h.',
    'You have used some of your weekly limit, it will fully refresh in 2d 4h.',
    '5 小时额度已使用一部分，将于 3 小时后重置。',
    '本周额度已使用一部分，将于 2 天后重置。',
    'Your quota for this model is running low.',
    'Network connection lost. Please try again.',
  ]) {
    assert.equal(quotaRetryCore.isQuotaExhaustedText(nonExhausted), false, `False positive on: ${nonExhausted}`);
  }
});

// ── 2. Safety Buffer, Target Reconciliation, Clamp & 5-Locale Formatting ────

test('safety buffer, reconciliation, 32-bit timeout clamp, and 5-locale countdown formatting behave properly', () => {
  const now = 1_700_000_000_000;
  const target = quotaRetryCore.computeTargetAt(now, 200_000);
  assert.equal(target, now + 200_000 + quotaRetryCore.DEFAULT_SAFETY_BUFFER_MS);

  // Minor drift (<= 15s) keeps target stable (no jitter)
  assert.equal(quotaRetryCore.reconcileTargetAt(target, now + 3000, 194_000), target);
  // Longer coarse estimate keeps target stable
  assert.equal(quotaRetryCore.reconcileTargetAt(target, now + 3000, 210_000), target);
  // Significantly shorter host countdown (> 15s shorter) gently tightens target
  const tightened = quotaRetryCore.reconcileTargetAt(target, now + 10_000, 120_000);
  assert.equal(tightened, now + 10_000 + 120_000 + quotaRetryCore.DEFAULT_SAFETY_BUFFER_MS);

  // 32-bit setTimeout clamp
  assert.equal(quotaRetryCore.clampTimeoutDelay(9_999_999_999), 2147483647);
  assert.equal(quotaRetryCore.clampTimeoutDelay(-50), 0);

  // Countdown formatting
  assert.equal(quotaRetryCore.formatCountdown(200_000, 'zh-CN'), '03:20');
  assert.equal(quotaRetryCore.formatCountdown(100, 'en'), '00:01');
  assert.equal(quotaRetryCore.formatCountdown(0, 'en'), '00:00');
  assert.equal(quotaRetryCore.formatCountdown(4_325_000, 'zh-CN'), '1小时12分05秒');
  assert.equal(quotaRetryCore.formatCountdown(4_325_000, 'zh-TW'), '1小時12分05秒');
  assert.equal(quotaRetryCore.formatCountdown(4_325_000, 'yue'), '1個鐘12分05秒');
  assert.equal(quotaRetryCore.formatCountdown(4_325_000, 'en'), '1h 12m 05s');
  assert.equal(quotaRetryCore.formatCountdown(4_325_000, 'ja'), '1時間12分05秒');
  assert.equal(quotaRetryCore.formatCountdown(183_600_000, 'en'), '2d 3h 00m');
  assert.equal(quotaRetryCore.formatCountdown(183_600_000, 'zh-CN'), '2天3小时00分');

  // 5-locale UI strings from i18n-locales.js
  const expectedIdle = {
    'zh-CN': '额度恢复后自动重试',
    'zh-TW': '額度恢復後自動重試',
    yue: '額度恢復後自動重試',
    en: 'Auto-retry when quota resets',
    ja: 'クォータ回復後に自動再試行',
  };
  for (const [lang, idle] of Object.entries(expectedIdle)) {
    const ui = i18nLocales.getUiStrings(lang);
    const strings = quotaRetryCore.getQuotaRetryStrings(lang, ui);
    assert.equal(strings.idle, idle, `Idle label mismatch for ${lang}`);
    const armed = strings.armed(200_000);
    assert.ok(armed.includes('03:20'), `Armed string should contain 03:20 for ${lang}, got: ${armed}`);
  }
});

// ── 3. Full Runtime DOM Simulation Helper (Fake Clock + Fake Timers) ────────

function createSimulatedRuntimeEnv({ language = 'zh-CN', cascadeId = '11111111-1111-4111-8111-111111111111' } = {}) {
  let fakeNow = 1_700_000_000_000;
  let nextTimerId = 1;
  const timers = new Map(); // id -> { fn, delay, nextAt, isInterval }
  const docListeners = new Map();

  function addTimer(fn, delay, isInterval) {
    const id = nextTimerId++;
    const ms = Math.max(0, Number(delay) || 0);
    timers.set(id, { id, fn, delay: ms, nextAt: fakeNow + ms, isInterval });
    return id;
  }

  function removeTimer(id) {
    timers.delete(id);
  }

  function countActiveIntervals() {
    let n = 0;
    for (const t of timers.values()) {
      if (t.isInterval && t.delay === 1000) n += 1;
    }
    return n;
  }

  function advanceMs(ms) {
    const endAt = fakeNow + ms;
    let guard = 0;
    while (guard < 5000) {
      guard += 1;
      let next = null;
      for (const t of timers.values()) {
        if (t.nextAt <= endAt && (!next || t.nextAt < next.nextAt)) {
          next = t;
        }
      }
      if (!next) break;
      fakeNow = next.nextAt;
      if (next.isInterval) {
        next.nextAt = fakeNow + Math.max(1, next.delay);
      } else {
        timers.delete(next.id);
      }
      next.fn();
    }
    fakeNow = endAt;
  }

  function matchesSingleSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    const s = sel.trim();
    if (!s) return false;
    if (s.includes(' ')) {
      const parts = s.split(/\s+/).filter(Boolean);
      const last = parts[parts.length - 1];
      if (!matchesSingleSelector(el, last)) return false;
      let anc = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        let found = false;
        while (anc) {
          if (matchesSingleSelector(anc, parts[i])) {
            found = true;
            anc = anc.parentElement;
            break;
          }
          anc = anc.parentElement;
        }
        if (!found) return false;
      }
      return true;
    }
    let rem = s;
    const tagM = rem.match(/^([a-zA-Z0-9_-]+)/);
    if (tagM) {
      if (el.tagName !== tagM[1].toUpperCase()) return false;
      rem = rem.slice(tagM[0].length);
    }
    while (rem.length) {
      if (rem[0] === '#') {
        const m = rem.match(/^#([a-zA-Z0-9_-]+)/);
        if (!m || el.id !== m[1]) return false;
        rem = rem.slice(m[0].length);
      } else if (rem[0] === '.') {
        const m = rem.match(/^\.([a-zA-Z0-9_-]+)/);
        if (!m || !el.classList.contains(m[1])) return false;
        rem = rem.slice(m[0].length);
      } else if (rem[0] === '[') {
        const m = rem.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/);
        if (!m) return false;
        const val = el.getAttribute(m[1]);
        if (m[2] !== undefined ? val !== m[2] : val === null) return false;
        rem = rem.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function matchesSelector(el, selectorList) {
    return String(selectorList || '')
      .split(',')
      .some((part) => matchesSingleSelector(el, part));
  }

  function makeEl(tag, { id = '', className = '', attrs = {}, text = '' } = {}) {
    const classes = new Set((className || '').split(/\s+/).filter(Boolean));
    const attrMap = new Map(Object.entries(attrs));
    const listeners = new Map();
    const style = {
      display: '',
      visibility: '',
      setProperty(k, v) { this[k] = v; },
      removeProperty(k) { delete this[k]; },
    };
    let textVal = text;

    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id,
      type: attrs.type || '',
      checked: false,
      disabled: false,
      clicks: 0,
      innerHTML: '',
      style,
      children: [],
      parentElement: null,
      get parentNode() { return this.parentElement; },
      get childNodes() { return this.children; },
      get nextSibling() {
        if (!this.parentElement) return null;
        const idx = this.parentElement.children.indexOf(this);
        return idx >= 0 && idx + 1 < this.parentElement.children.length ? this.parentElement.children[idx + 1] : null;
      },
      get textContent() {
        if (this.children.length === 0) return textVal;
        return (textVal ? textVal + ' ' : '') + this.children.map((c) => c.textContent).join(' ');
      },
      set textContent(v) {
        textVal = String(v ?? '');
      },
      get className() { return Array.from(classes).join(' '); },
      set className(v) {
        classes.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classes.add(c);
      },
      classList: {
        add(...cs) { for (const c of cs) classes.add(c); },
        remove(...cs) { for (const c of cs) classes.delete(c); },
        contains(c) { return classes.has(c); },
        toggle(c, force) {
          if (force === undefined) {
            if (classes.has(c)) { classes.delete(c); return false; }
            classes.add(c); return true;
          }
          if (force) classes.add(c); else classes.delete(c);
          return Boolean(force);
        },
      },
      get isConnected() {
        let cur = this;
        while (cur) {
          if (cur === doc.documentElement) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      setAttribute(k, v) {
        attrMap.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
        if (k === 'disabled') this.disabled = true;
      },
      getAttribute(k) {
        if (k === 'id') return this.id || null;
        if (k === 'class') return this.className || null;
        return attrMap.has(k) ? attrMap.get(k) : null;
      },
      removeAttribute(k) {
        attrMap.delete(k);
        if (k === 'disabled') this.disabled = false;
      },
      appendChild(child) {
        if (child.parentElement) {
          const i = child.parentElement.children.indexOf(child);
          if (i >= 0) child.parentElement.children.splice(i, 1);
        }
        child.parentElement = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (!ref) return this.appendChild(child);
        if (child.parentElement) {
          const i = child.parentElement.children.indexOf(child);
          if (i >= 0) child.parentElement.children.splice(i, 1);
        }
        const idx = this.children.indexOf(ref);
        child.parentElement = this;
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
        return child;
      },
      remove() {
        if (!this.parentElement) return;
        const i = this.parentElement.children.indexOf(this);
        if (i >= 0) this.parentElement.children.splice(i, 1);
        this.parentElement = null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchesSelector(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(ev) {
        const event = {
          target: this,
          stopped: false,
          prevented: false,
          stopPropagation() { this.stopped = true; },
          stopImmediatePropagation() { this.stopped = true; },
          preventDefault() { this.prevented = true; },
          ...ev,
        };
        const type = event.type;
        // Capture listeners on document first
        for (const fn of Array.from(docListeners.get(type) || [])) {
          fn(event);
          if (event.stopped) return !event.prevented;
        }
        for (const fn of Array.from(listeners.get(type) || [])) {
          fn(event);
        }
        return !event.prevented;
      },
      click() {
        this.clicks += 1;
        this.dispatchEvent({ type: 'click', button: 0 });
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 320, height: 40, right: 320, bottom: 40 };
      },
    };
    return el;
  }

  const html = makeEl('html');
  const head = makeEl('head');
  const body = makeEl('body');
  const appRoot = makeEl('div', { id: 'root' });
  body.appendChild(appRoot);
  html.appendChild(head);
  html.appendChild(body);

  let currentStoreCascadeId = cascadeId;
  const storeSubs = new Set();
  const mockStore = {
    getState() {
      return {
        conversation: { convoState: { type: 'active', cascadeId: currentStoreCascadeId } },
      };
    },
    dispatch() {},
    subscribe(fn) {
      storeSubs.add(fn);
      return () => storeSubs.delete(fn);
    },
  };
  appRoot['__reactContainer$mock'] = {
    current: {
      memoizedProps: { value: { store: mockStore } },
      child: null,
      sibling: null,
      return: null,
    },
  };

  const doc = {
    documentElement: html,
    head,
    body,
    hidden: false,
    readyState: 'complete',
    createElement: (tag) => makeEl(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t || ''), parentElement: null }),
    getElementById: (id) => html.querySelector('#' + id),
    querySelector: (sel) => html.querySelector(sel),
    querySelectorAll: (sel) => html.querySelectorAll(sel),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };

  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() {
      return fakeNow;
    }
  }

  const sandbox = {
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    WeakSet,
    RegExp,
    JSON,
    Promise,
    Error,
    TypeError,
    Date: FakeDate,
    parseInt,
    parseFloat,
    isFinite,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout: (fn, ms) => addTimer(fn, ms, false),
    clearTimeout: (id) => removeTimer(id),
    setInterval: (fn, ms) => addTimer(fn, ms, true),
    clearInterval: (id) => removeTimer(id),
    requestAnimationFrame: (fn) => addTimer(() => fn(fakeNow), 16, false),
    cancelAnimationFrame: (id) => removeTimer(id),
    performance: { now: () => fakeNow },
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
    localStorage: {
      _map: new Map(),
      getItem(k) { return this._map.has(k) ? this._map.get(k) : null; },
      setItem(k, v) { this._map.set(k, String(v)); },
      removeItem(k) { this._map.delete(k); },
    },
    location: { pathname: `/c/${cascadeId}`, href: `https://local.antigravity/c/${cascadeId}`, protocol: 'https:' },
    document: doc,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);

  function inject(cfgOverride = {}) {
    const expr = cdp.buildInjectExpression({
      language,
      homeRipple: false,
      mascot: 'off',
      smoothCaret: false,
      usageStatsEnabled: false,
      pollIntervalMs: 60_000,
      ...cfgOverride,
    });
    vm.runInContext(expr, ctx);
    advanceMs(60);
  }

  function remove() {
    vm.runInContext(cdp.REMOVE_EXPRESSION, ctx);
  }

  function setStoreCascadeId(nextId) {
    currentStoreCascadeId = nextId;
    sandbox.location.pathname = `/c/${nextId}`;
    for (const fn of Array.from(storeSubs)) fn();
  }

  function triggerSync() {
    sandbox.window.__agClaudeStudio?.refreshConfig?.({ language: sandbox.window.__agClaudeStudio?.getConfig?.()?.language || language });
    advanceMs(60);
  }

  return {
    ctx,
    sandbox,
    doc,
    body,
    makeEl,
    inject,
    remove,
    advanceMs,
    countActiveIntervals,
    setStoreCascadeId,
    triggerSync,
    getNow: () => fakeNow,
  };
}

function buildConversationWithQuotaBanner(env, {
  cascadeId = '11111111-1111-4111-8111-111111111111',
  bannerText = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 3m 20s.',
  retryLabel = 'Retry',
} = {}) {
  const view = env.makeEl('div', { attrs: { 'data-testid': 'conversation-view', 'data-cascade-id': cascadeId } });
  const banner = env.makeEl('div', { className: 'quota-error-banner' });
  const msg = env.makeEl('p', { text: bannerText });
  const actions = env.makeEl('div', { className: 'banner-actions' });
  const upgradeBtn = env.makeEl('button', { text: 'Upgrade' });
  const retryBtn = env.makeEl('button', { text: retryLabel });
  actions.appendChild(upgradeBtn);
  actions.appendChild(retryBtn);
  banner.appendChild(msg);
  banner.appendChild(actions);

  const inputBox = env.makeEl('div', { attrs: { 'data-testid': 'agent-input-box' } });
  const editor = env.makeEl('div', { attrs: { contenteditable: 'true' } });
  const sendBtn = env.makeEl('button', { attrs: { type: 'submit', 'aria-label': 'Send message' }, text: 'Send' });
  inputBox.appendChild(editor);
  inputBox.appendChild(sendBtn);

  view.appendChild(banner);
  view.appendChild(inputBox);
  env.body.appendChild(view);

  return { view, banner, msg, actions, upgradeBtn, retryBtn, inputBox, editor, sendBtn };
}

// ── 4. Runtime E2E Behavior & Cancellation Tests ────────────────────────────

test('mounts checkbox beside native Retry button without moving it, runs 0 timers while unchecked, ticks live, and clicks Retry once on expiry', () => {
  const env = createSimulatedRuntimeEnv({ language: 'zh-CN' });
  const dom = buildConversationWithQuotaBanner(env, {
    bannerText: 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 10s.',
  });

  // Also add a non-quota error banner and a partial-usage notice to ensure zero false mounts
  const normalErr = env.makeEl('div', { className: 'normal-error' });
  normalErr.appendChild(env.makeEl('p', { text: 'Network connection failed. Please retry.' }));
  normalErr.appendChild(env.makeEl('button', { text: 'Retry' }));
  dom.view.appendChild(normalErr);

  const partialNotice = env.makeEl('div', { className: 'partial-usage' });
  partialNotice.appendChild(env.makeEl('p', { text: 'You have used some of your 5-hour limit, it will fully refresh in 2h.' }));
  partialNotice.appendChild(env.makeEl('button', { text: 'Retry' }));
  dom.view.appendChild(partialNotice);

  env.inject();

  // Mounted ONLY once, right after native retryBtn inside actions (native retryBtn untouched!)
  const wraps = env.doc.querySelectorAll('.ag-cs-quota-retry-wrap');
  assert.equal(wraps.length, 1);
  const wrap = wraps[0];
  assert.equal(wrap.getAttribute('data-ag-no-i18n'), '1');
  assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'idle');
  assert.equal(dom.retryBtn.parentElement, dom.actions);
  assert.equal(dom.retryBtn.nextSibling, wrap);
  assert.equal(wrap.querySelector('.ag-cs-quota-retry-text').textContent, '额度恢复后自动重试');

  // ZERO active 1s countdown timers while unchecked
  assert.equal(env.countActiveIntervals(), 0);

  // Check the box -> arms for 10s + 5s buffer = 15s
  const input = wrap.querySelector('.ag-cs-quota-retry-input');
  input.checked = true;
  input.dispatchEvent({ type: 'change' });

  assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'armed');
  assert.equal(wrap.querySelector('.ag-cs-quota-retry-text').textContent, '将于 00:15 后自动重试');
  assert.equal(env.countActiveIntervals(), 1);

  // Advance 5 seconds -> countdown ticks to 00:10, Retry not yet clicked
  env.advanceMs(5000);
  assert.equal(dom.retryBtn.clicks, 0);
  assert.equal(wrap.querySelector('.ag-cs-quota-retry-text').textContent, '将于 00:10 后自动重试');

  // Switch language live to English -> countdown updates in English
  env.sandbox.window.__agClaudeStudio.refreshConfig({ language: 'en' });
  env.advanceMs(100);
  assert.ok(wrap.querySelector('.ag-cs-quota-retry-text').textContent.startsWith('Retrying in 00:'));

  // Advance past expiry (10s more) -> clicks Retry ONCE, disarms cleanly, stops timer
  env.advanceMs(10_500);
  assert.equal(dom.retryBtn.clicks, 1);
  assert.equal(input.checked, false);
  assert.equal(wrap.getAttribute('data-ag-cs-quota-retry'), 'idle');
  assert.equal(wrap.querySelector('.ag-cs-quota-retry-text').textContent, 'Auto-retry when quota resets');
  assert.equal(env.countActiveIntervals(), 0);

  // Advancing further NEVER double-fires
  env.advanceMs(30_000);
  assert.equal(dom.retryBtn.clicks, 1);

  env.remove();
});

test('reconciles armed countdown without jitter when host banner text updates to a significantly shorter duration', () => {
  const env = createSimulatedRuntimeEnv({ language: 'en' });
  const dom = buildConversationWithQuotaBanner(env, {
    bannerText: 'You have hit your 5-hour limit, it refreshes in 2m.',
  });
  env.inject();

  const wrap = env.doc.querySelector('.ag-cs-quota-retry-wrap');
  const input = wrap.querySelector('.ag-cs-quota-retry-input');
  input.checked = true;
  input.dispatchEvent({ type: 'change' });
  // Initial target: 120s + 5s = 125s -> 02:05
  assert.equal(wrap.querySelector('.ag-cs-quota-retry-text').textContent, 'Retrying in 02:05');

  // After 5s, host updates text to 1m (60s + 5s = 65s vs remaining 120s -> >15s shorter -> tightens!)
  env.advanceMs(5000);
  dom.msg.textContent = 'You have hit your 5-hour limit, it refreshes in 1m.';
  env.triggerSync();
  assert.equal(wrap.querySelector('.ag-cs-quota-retry-text').textContent, 'Retrying in 01:05');

  // Minor jitter (+3s) must NOT push target backwards or jitter countdown
  dom.msg.textContent = 'You have hit your 5-hour limit, it refreshes in 1m 3s.';
  env.triggerSync();
  assert.equal(wrap.querySelector('.ag-cs-quota-retry-text').textContent, 'Retrying in 01:05');

  // Fires right after tightened 65s mark
  env.advanceMs(65_500);
  assert.equal(dom.retryBtn.clicks, 1);
  assert.equal(env.countActiveIntervals(), 0);

  env.remove();
});

test('auto-cancels cleanly on uncheck, manual Retry click, manual composer send (Enter & Send button), banner removal, conversation switch, disabled Retry, and teardown', () => {
  // Case A: Uncheck
  {
    const env = createSimulatedRuntimeEnv({ language: 'en' });
    const dom = buildConversationWithQuotaBanner(env, { bannerText: 'Individual quota reached. Resets in 10s.' });
    env.inject();
    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });
    assert.equal(env.countActiveIntervals(), 1);

    input.checked = false;
    input.dispatchEvent({ type: 'change' });
    assert.equal(env.countActiveIntervals(), 0);
    env.advanceMs(25_000);
    assert.equal(dom.retryBtn.clicks, 0);
    env.remove();
  }

  // Case B: Manual Retry click
  {
    const env = createSimulatedRuntimeEnv({ language: 'en' });
    const dom = buildConversationWithQuotaBanner(env, { bannerText: 'Individual quota reached. Resets in 10s.' });
    env.inject();
    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    dom.retryBtn.click(); // manual click (clicks becomes 1)
    assert.equal(input.checked, false);
    assert.equal(env.countActiveIntervals(), 0);
    env.advanceMs(25_000);
    assert.equal(dom.retryBtn.clicks, 1, 'Must not fire a second auto-click after manual Retry');
    env.remove();
  }

  // Case C: Manual composer send via Enter key
  {
    const env = createSimulatedRuntimeEnv({ language: 'en' });
    const dom = buildConversationWithQuotaBanner(env, { bannerText: 'Individual quota reached. Resets in 10s.' });
    env.inject();
    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    dom.editor.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false, isComposing: false });
    assert.equal(input.checked, false);
    assert.equal(env.countActiveIntervals(), 0);
    env.advanceMs(25_000);
    assert.equal(dom.retryBtn.clicks, 0);
    env.remove();
  }

  // Case D: Manual composer send via Send button click
  {
    const env = createSimulatedRuntimeEnv({ language: 'en' });
    const dom = buildConversationWithQuotaBanner(env, { bannerText: 'Individual quota reached. Resets in 10s.' });
    env.inject();
    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    dom.sendBtn.click();
    assert.equal(input.checked, false);
    assert.equal(env.countActiveIntervals(), 0);
    env.advanceMs(25_000);
    assert.equal(dom.retryBtn.clicks, 0);
    env.remove();
  }

  // Case E: Quota banner removed from DOM
  {
    const env = createSimulatedRuntimeEnv({ language: 'en' });
    const dom = buildConversationWithQuotaBanner(env, { bannerText: 'Individual quota reached. Resets in 10s.' });
    env.inject();
    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    dom.banner.remove();
    env.advanceMs(2000);
    assert.equal(env.countActiveIntervals(), 0);
    env.advanceMs(25_000);
    assert.equal(dom.retryBtn.clicks, 0);
    env.remove();
  }

  // Case F: Conversation switch (Redux store & view cascadeId change)
  {
    const env = createSimulatedRuntimeEnv({
      language: 'en',
      cascadeId: '11111111-1111-4111-8111-111111111111',
    });
    const dom = buildConversationWithQuotaBanner(env, {
      cascadeId: '11111111-1111-4111-8111-111111111111',
      bannerText: 'Individual quota reached. Resets in 10s.',
    });
    env.inject();
    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });
    assert.equal(env.countActiveIntervals(), 1);

    // Switch to another conversation via Redux store (or next 1s tick)
    env.setStoreCascadeId('22222222-2222-4222-8222-222222222222');
    env.advanceMs(1200);
    assert.equal(input.checked, false);
    assert.equal(env.countActiveIntervals(), 0);
    env.advanceMs(25_000);
    assert.equal(dom.retryBtn.clicks, 0);
    env.remove();
  }

  // Case F2: Reused conversation-view mutating data-cascade-id
  {
    const env = createSimulatedRuntimeEnv({
      language: 'en',
      cascadeId: '11111111-1111-4111-8111-111111111111',
    });
    const dom = buildConversationWithQuotaBanner(env, {
      cascadeId: '11111111-1111-4111-8111-111111111111',
      bannerText: 'Individual quota reached. Resets in 10s.',
    });
    env.inject();
    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });
    assert.equal(env.countActiveIntervals(), 1);

    dom.view.setAttribute('data-cascade-id', '33333333-3333-4333-8333-333333333333');
    env.advanceMs(1200);
    assert.equal(input.checked, false);
    assert.equal(env.countActiveIntervals(), 0);
    env.advanceMs(25_000);
    assert.equal(dom.retryBtn.clicks, 0);
    env.remove();
  }

  // Case G: Disabled Retry button at expiry does not click
  {
    const env = createSimulatedRuntimeEnv({ language: 'en' });
    const dom = buildConversationWithQuotaBanner(env, { bannerText: 'Individual quota reached. Resets in 5s.' });
    env.inject();
    const input = env.doc.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });

    dom.retryBtn.disabled = true;
    env.advanceMs(12_000);
    assert.equal(dom.retryBtn.clicks, 0);
    assert.equal(input.checked, false);
    assert.equal(env.countActiveIntervals(), 0);
    env.remove();
  }

  // Case H: Runtime destroy & REMOVE_EXPRESSION leave zero DOM nodes, zero globals, zero timers
  {
    const env = createSimulatedRuntimeEnv({ language: 'ja' });
    const dom = buildConversationWithQuotaBanner(env, {
      bannerText: '5時間上限に達しました。10秒後にリセットされます。',
      retryLabel: '再試行',
    });
    env.inject();
    const wrap = env.doc.querySelector('.ag-cs-quota-retry-wrap');
    assert.ok(wrap);
    assert.equal(wrap.querySelector('.ag-cs-quota-retry-text').textContent, 'クォータ回復後に自動再試行');

    const input = wrap.querySelector('.ag-cs-quota-retry-input');
    input.checked = true;
    input.dispatchEvent({ type: 'change' });
    assert.equal(env.countActiveIntervals(), 1);

    env.remove();
    assert.equal(env.countActiveIntervals(), 0);
    assert.equal(env.doc.querySelectorAll('.ag-cs-quota-retry-wrap').length, 0);
    assert.equal(env.sandbox.globalThis.__agCsQuotaRetryCore, undefined);
    env.advanceMs(25_000);
    assert.equal(dom.retryBtn.clicks, 0);
  }
});

// ── 5. Packaging, REMOVE_EXPRESSION, and CSS Hygiene Checks ─────────────────

test('cdp.js registers quota-retry-core.js in RUNTIME_PARTS and REMOVE_EXPRESSION, and style.css follows zero-:has() rules', () => {
  assert.ok(cdp.RUNTIME_PARTS.includes('quota-retry-core.js'));
  assert.ok(cdp.RUNTIME_PARTS.indexOf('quota-retry-core.js') < cdp.RUNTIME_PARTS.indexOf('ui-runtime.js'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('__agCsQuotaRetryCore'));
  assert.ok(cdp.REMOVE_EXPRESSION.includes('.ag-cs-quota-retry-wrap'));

  const css = fs.readFileSync(path.join(ROOT, 'src', 'style.css'), 'utf8');
  const sectionIdx = css.indexOf('/* ── Quota Exhausted Banner Auto-Retry Checkbox');
  assert.ok(sectionIdx >= 0, 'Quota Auto-Retry CSS section exists');
  const sectionCss = css.slice(sectionIdx);
  assert.ok(!sectionCss.includes(':has('), 'Quota Auto-Retry CSS must not use :has()');
  assert.ok(!sectionCss.includes('scrollbar-width'), 'Quota Auto-Retry CSS must not use scrollbar-width');
  assert.ok(sectionCss.includes('var(--primary-foreground, #ffffff)'), 'Checkbox checkmark should use --primary-foreground');
});

test('extractBannerTextWithoutOwnNodes joins adjacent React JSX text nodes without inserting spaces', () => {
  const span = {
    nodeType: 1,
    childNodes: [
      { nodeType: 3, textContent: 'Quota exhausted. Resets in ' },
      { nodeType: 3, textContent: '03' },
      { nodeType: 3, textContent: ':' },
      { nodeType: 3, textContent: '20' },
    ],
  };
  const extracted = quotaRetryCore.extractBannerTextWithoutOwnNodes(span);
  assert.equal(extracted, 'Quota exhausted. Resets in 03:20');
  assert.equal(quotaRetryCore.parseResetDurationMs(extracted), 200_000);
});
