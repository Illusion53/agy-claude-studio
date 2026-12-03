(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.__agCsQuotaRetryCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  const DEFAULT_SAFETY_BUFFER_MS = 5000;
  const MIN_DURATION_MS = 1000;
  const MAX_DURATION_MS = 14 * 24 * 60 * 60 * 1000; // 14 days (covers weekly limits safely)
  const MAX_TIMEOUT_CHUNK_MS = 2147483647; // 2^31 - 1 (32-bit signed setTimeout max)
  const TICK_INTERVAL_MS = 1000;
  const TARGET_DRIFT_TOLERANCE_MS = 15000;
  const WRAP_CLASS = 'ag-cs-quota-retry-wrap';
  const MAX_BANNER_TEXT_LEN = 800;
  const MAX_BANNER_ANCESTOR_DEPTH = 8;

  const UNIT_MS = {
    w: 7 * 24 * 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    h: 60 * 60 * 1000,
    m: 60 * 1000,
    s: 1000,
  };

  // Ordered longest-first per unit so multi-char CJK/EN tokens match cleanly without partial captures.
  // English short units use (?![A-Za-z]) so "mo" / "month" / "ms" never mis-parse as minutes.
  const DURATION_TOKEN_RE =
    /(\d+(?:\.\d+)?)\s*(?:(weeks?|wks?|wk|w)(?![A-Za-z])|(days?|d)(?![A-Za-z])|(hours?|hrs?|hr|h)(?![A-Za-z])|(minutes?|mins?|min|m)(?![A-Za-z])|(seconds?|secs?|sec|s)(?![A-Za-z])|(个礼拜|個禮拜|礼拜|禮拜|星期|週間|周|週)|(日間|天|日)|(个小时|個小時|小时|小時|个钟头|個鐘頭|个钟|個鐘|钟头|鐘頭|時間|时|時)|(分钟|分鐘|分間|分)|(秒钟|秒鐘|秒間|秒))/gi;

  const CUE_EXTRACTORS = [
    // English: "Resets in 3m 20s.", "it refreshes in 1h 12m.", "will fully refresh in 6 days, 22 hours."
    /(?:resets?|refreshes?|will\s+(?:fully\s+)?refresh|available(?:\s+again)?|try\s+again|retry|renews?|replenishes?)\s+(?:in|after)\s+([^.\n!?。！？]+)/i,
    // Simplified / Traditional Chinese & Yue with explicit lead-in: "将于 1 小时 12 分钟后重置" / "會喺 2日3個鐘後完全重設"
    /(?:将于|將於|会于|會於|将在|將在|会喺|會喺|在)\s*([^。！？\n]+?)\s*(?:后|後)\s*(?:会|會|将|將)?\s*(?:完全|自动|自動)?(?:重置|重设|重設|恢复|恢復|刷新|可用)/,
    // Compact Chinese / Yue clause without lead-in: "，1個鐘12分鐘後會重設"
    /(?:^|[，,。！？!?\n])\s*([^，,。！？!?\n]+?)\s*(?:后|後)\s*(?:会|會|将|將)?\s*(?:完全|自动|自動)?(?:重置|重设|重設|恢复|恢復|刷新|可用)/,
    // Japanese: "。1時間12分後にリセットされます" / "週間上限は 6日22時間後に完全にリセットされます"
    /(?:^|[。、，,!?\n]|(?:は|が|あと)\s*)\s*([^。、，,!?\nはがあと]+?)\s*(?:後に|後)\s*(?:完全に)?(?:リセット|回復|更新|再開|利用可能)/,
  ];

  const PARTIAL_USAGE_RE =
    /\bused some of\b|\brunning low\b|已使用一部分|已使用部分|用咗少少|一部を使用中|即将用尽|即將用盡|残りわずか/i;

  const QUOTA_EXHAUSTED_RE =
    /\bindividual quota reached\b|\bquota\s+(?:reached|exceeded|exhausted|depleted|limit)\b|\bout of quota\b|\b(?:hit|reached|exceeded|used all of)\s+(?:your\s+)?(?:[\w-]+\s+)?(?:quota|limit)\b|\b(?:rate|usage|model)\s+limit\b|配额已用尽|配额不足|配额已满|配额已达上限|额度已用尽|额度已满|额度不足|额度已达上限|配額已用盡|配額不足|配額已滿|配額已達上限|額度已用盡|額度已滿|額度不足|額度已達上限|配額用晒|額度用晒|唔夠配額|唔夠額度|クォータの上限に達し|クォータが枯渇|クォータ不足|クォータ上限|上限に達し|利用上限|レート制限/i;

  const RETRY_BUTTON_RE =
    /^(?:retry|try\s+again|重试|重試|再試|再試一次|再試行|やり直す)$/i;

  const FALLBACK_LABELS = {
    'zh-CN': {
      idle: '额度恢复后自动重试',
      tooltip: '勾选后将在额度重置倒计时结束时自动点击重试（含 5 秒缓冲）',
      armed: (countdown) => `将于 ${countdown} 后自动重试`,
    },
    'zh-TW': {
      idle: '額度恢復後自動重試',
      tooltip: '勾選後將在額度重設倒數結束時自動點擊重試（含 5 秒緩衝）',
      armed: (countdown) => `將於 ${countdown} 後自動重試`,
    },
    yue: {
      idle: '額度恢復後自動重試',
      tooltip: '剔咗之後會喺額度重設倒數完嗰陣自動撳重試（包 5 秒緩衝）',
      armed: (countdown) => `將於 ${countdown} 後自動重試`,
    },
    en: {
      idle: 'Auto-retry when quota resets',
      tooltip: 'Automatically clicks Retry after the reset countdown finishes (includes a 5s buffer)',
      armed: (countdown) => `Retrying in ${countdown}`,
    },
    ja: {
      idle: 'クォータ回復後に自動再試行',
      tooltip: 'チェックするとリセット待機終了後に自動で再試行します（5秒の余裕を含みます）',
      armed: (countdown) => `${countdown} 後に自動再試行`,
    },
  };

  function resolveLang(lang) {
    if (lang === 'zh-TW' || lang === 'yue' || lang === 'en' || lang === 'ja') return lang;
    return 'zh-CN';
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function clampDurationMs(ms) {
    if (!Number.isFinite(ms) || ms < MIN_DURATION_MS || ms > MAX_DURATION_MS) return null;
    return Math.round(ms);
  }

  function clampTimeoutDelay(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(Math.round(n), MAX_TIMEOUT_CHUNK_MS);
  }

  function cleanDurationSnippet(raw) {
    return String(raw || '')
      .trim()
      .replace(/\([^)]*\)/g, ' ')
      .replace(/（[^）]*）/g, ' ')
      .replace(/^(?:in|after)\s+/i, '')
      .replace(/^(?:about|approx\.?|approximately|around|roughly|nearly|almost|less than|under|within)\s+/i, '')
      .replace(/^(?:大约|大概|约|約|大約|不到|不足|唔夠|およそ)\s*/i, '')
      .replace(/^[~≈<≤]+\s*/, '')
      .replace(/\s*(?:未満|以内|以內|左右|前后|前後)\s*$/i, '')
      .replace(/[.。!！?？,，;；]+$/, '')
      .trim();
  }

  function parseColonDurationMs(snippet) {
    const m = snippet.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!m) return null;
    const a = Number(m[1]);
    const b = Number(m[2]);
    const c = m[3] !== undefined ? Number(m[3]) : null;
    if (c !== null) {
      if (b >= 60 || c >= 60) return null;
      return clampDurationMs((a * 3600 + b * 60 + c) * 1000);
    }
    if (b >= 60) return null;
    return clampDurationMs((a * 60 + b) * 1000);
  }

  /**
   * Parse a pure duration snippet (English or CJK) into milliseconds.
   * Returns null if invalid, zero/negative, out of bounds, or contains unrelated non-duration text.
   */
  function parseDurationSnippetMs(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    // Reject explicit negative durations such as "-5m".
    if (/(?:^|\s)-\s*\d/.test(trimmed)) return null;

    if (/^(?:less than|under)\s+(?:a|one)\s+minute$/i.test(trimmed)) {
      return 60 * 1000;
    }
    if (/^(?:less than|under)\s+(?:a|one)\s+second$/i.test(trimmed)) {
      return 1000;
    }

    const cleaned = cleanDurationSnippet(trimmed);
    if (!cleaned) return null;

    if (/^(?:a|one)\s+minute$/i.test(cleaned)) return 60 * 1000;
    if (/^(?:a|one)\s+hour$/i.test(cleaned)) return 3600 * 1000;
    if (/^(?:a|one)\s+day$/i.test(cleaned)) return 86400 * 1000;

    const colonMs = parseColonDurationMs(cleaned);
    if (colonMs !== null) return colonMs;

    DURATION_TOKEN_RE.lastIndex = 0;
    const matches = [];
    let m;
    while ((m = DURATION_TOKEN_RE.exec(cleaned)) !== null) {
      matches.push(m);
    }
    if (!matches.length) return null;

    DURATION_TOKEN_RE.lastIndex = 0;
    const leftover = cleaned
      .replace(DURATION_TOKEN_RE, '')
      .replace(/[,，、;；·•]|\band\b|[和与與同零]/gi, '')
      .trim();
    if (leftover) return null;

    let totalMs = 0;
    for (let i = 0; i < matches.length; i += 1) {
      const part = matches[i];
      const value = Number(part[1]);
      if (!Number.isFinite(value) || value < 0) return null;
      if (part[2] || part[7]) totalMs += value * UNIT_MS.w;
      else if (part[3] || part[8]) totalMs += value * UNIT_MS.d;
      else if (part[4] || part[9]) totalMs += value * UNIT_MS.h;
      else if (part[5] || part[10]) totalMs += value * UNIT_MS.m;
      else if (part[6] || part[11]) totalMs += value * UNIT_MS.s;
    }
    return clampDurationMs(totalMs);
  }

  /**
   * Parse a quota reset duration from either a full banner notice (EN / zh-CN / zh-TW / yue / ja)
   * or a bare duration string. Anchors on reset/refresh phrases first so limit names like
   * "5-hour limit" or "5 小时额度" are never misread as the reset duration.
   */
  function parseResetDurationMs(text) {
    if (typeof text !== 'string') return null;
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized) return null;

    // 1. Cue-anchored extraction from full banner messages.
    for (let i = 0; i < CUE_EXTRACTORS.length; i += 1) {
      const m = normalized.match(CUE_EXTRACTORS[i]);
      if (m && m[1]) {
        const ms = parseDurationSnippetMs(m[1]);
        if (ms !== null) return ms;
      }
    }

    // 2. Direct bare duration (e.g. "1d 2h 3m 4s", "in 12 seconds", "3 分 20 秒", "1時間30分45秒").
    return parseDurationSnippetMs(normalized);
  }

  function isQuotaExhaustedText(text) {
    if (typeof text !== 'string') return false;
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized || normalized.length > MAX_BANNER_TEXT_LEN) return false;
    if (PARTIAL_USAGE_RE.test(normalized)) return false;
    return QUOTA_EXHAUSTED_RE.test(normalized);
  }

  function isRetryButtonText(text) {
    if (typeof text !== 'string') return false;
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (!normalized || normalized.length > 24) return false;
    return RETRY_BUTTON_RE.test(normalized);
  }

  function isRetryButton(btn) {
    if (!btn || btn.tagName !== 'BUTTON') return false;
    const label = String(btn.textContent || '').trim();
    if (isRetryButtonText(label)) return true;
    const aria = typeof btn.getAttribute === 'function' ? String(btn.getAttribute('aria-label') || '').trim() : '';
    return isRetryButtonText(aria);
  }

  function computeTargetAt(nowMs, parsedDurationMs, safetyBufferMs = DEFAULT_SAFETY_BUFFER_MS) {
    const now = Number(nowMs);
    const dur = Number(parsedDurationMs);
    const buf = Number.isFinite(Number(safetyBufferMs)) ? Math.max(0, Number(safetyBufferMs)) : DEFAULT_SAFETY_BUFFER_MS;
    if (!Number.isFinite(now) || !Number.isFinite(dur) || dur <= 0) return 0;
    return Math.round(now + dur + buf);
  }

  /**
   * Reconcile an armed target timestamp when the host banner updates its displayed countdown.
   * Avoids jitter on minor drift/rounding while tightening if the host reports a significantly shorter reset time.
   */
  function reconcileTargetAt(currentTargetAt, nowMs, nextParsedDurationMs, safetyBufferMs = DEFAULT_SAFETY_BUFFER_MS) {
    const current = Number(currentTargetAt);
    const now = Number(nowMs);
    if (!Number.isFinite(current) || current <= 0) {
      return computeTargetAt(now, nextParsedDurationMs, safetyBufferMs);
    }
    const candidate = computeTargetAt(now, nextParsedDurationMs, safetyBufferMs);
    if (!candidate) return current;
    if (current - candidate > TARGET_DRIFT_TOLERANCE_MS) {
      const buf = Number.isFinite(Number(safetyBufferMs)) ? Math.max(0, Number(safetyBufferMs)) : DEFAULT_SAFETY_BUFFER_MS;
      return Math.max(Math.round(now + buf), candidate);
    }
    return current;
  }

  function formatCountdown(remainingMs, lang = 'zh-CN') {
    const l = resolveLang(lang);
    const totalSec = Math.max(0, Math.ceil(Number(remainingMs || 0) / 1000));
    if (totalSec < 3600) {
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      return `${pad2(m)}:${pad2(s)}`;
    }
    const d = Math.floor(totalSec / 86400);
    const h = Math.floor((totalSec % 86400) / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (d > 0) {
      if (l === 'en') return `${d}d ${h}h ${pad2(m)}m`;
      if (l === 'yue') return `${d}日${h}個鐘${pad2(m)}分`;
      if (l === 'ja') return `${d}日${h}時間${pad2(m)}分`;
      if (l === 'zh-TW') return `${d}天${h}小時${pad2(m)}分`;
      return `${d}天${h}小时${pad2(m)}分`;
    }
    if (l === 'en') return `${h}h ${pad2(m)}m ${pad2(s)}s`;
    if (l === 'yue') return `${h}個鐘${pad2(m)}分${pad2(s)}秒`;
    if (l === 'ja') return `${h}時間${pad2(m)}分${pad2(s)}秒`;
    if (l === 'zh-TW') return `${h}小時${pad2(m)}分${pad2(s)}秒`;
    return `${h}小时${pad2(m)}分${pad2(s)}秒`;
  }

  function getQuotaRetryStrings(lang = 'zh-CN', uiStrings = null) {
    const l = resolveLang(lang);
    const fb = FALLBACK_LABELS[l] || FALLBACK_LABELS['zh-CN'];
    return {
      idle: (uiStrings && typeof uiStrings.quotaAutoRetryLabel === 'string' && uiStrings.quotaAutoRetryLabel) || fb.idle,
      tooltip:
        (uiStrings && typeof uiStrings.quotaAutoRetryTooltip === 'string' && uiStrings.quotaAutoRetryTooltip) ||
        fb.tooltip,
      armed: (remainingMs) => {
        const countdown = formatCountdown(remainingMs, l);
        if (uiStrings && typeof uiStrings.quotaAutoRetryArmed === 'function') {
          return uiStrings.quotaAutoRetryArmed(countdown);
        }
        return fb.armed(countdown);
      },
    };
  }

  function isQuotaRetryOwnNode(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.classList && typeof node.classList.contains === 'function' && node.classList.contains(WRAP_CLASS)) {
      return true;
    }
    const cls = typeof node.className === 'string' ? node.className : '';
    if (cls && cls.split(/\s+/).includes(WRAP_CLASS)) return true;
    if (typeof node.getAttribute === 'function' && node.getAttribute('data-ag-cs-quota-retry')) {
      return true;
    }
    return false;
  }

  /**
   * Read native banner text while excluding our own injected auto-retry widget
   * so our ticking countdown never feeds back into duration parsing.
   * Concatenates adjacent text nodes directly so React JSX `{m}:{s}` stays `03:20`
   * while separating distinct element siblings with a space.
   */
  function extractBannerTextWithoutOwnNodes(el) {
    if (!el) return '';
    const chunks = [];
    let pendingSep = false;
    const pushText = (txt) => {
      if (!txt) return;
      if (pendingSep && chunks.length > 0) {
        const prev = chunks[chunks.length - 1];
        if (prev && !/\s$/.test(prev) && !/^\s/.test(txt)) {
          chunks.push(' ');
        }
      }
      pendingSep = false;
      chunks.push(txt);
    };
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === 3) {
        if (node.textContent) pushText(node.textContent);
        return;
      }
      if (node.nodeType === 1) {
        if (isQuotaRetryOwnNode(node)) return;
        if (chunks.length > 0) pendingSep = true;
        const ownDesc = Object.getOwnPropertyDescriptor(node, 'textContent');
        if (ownDesc && typeof ownDesc.value === 'string' && ownDesc.value) {
          pushText(ownDesc.value);
        }
        const children = node.childNodes && node.childNodes.length ? node.childNodes : node.children;
        if (children && children.length) {
          for (let i = 0; i < children.length; i += 1) {
            walk(children[i]);
          }
          if (chunks.length > 0) pendingSep = true;
          return;
        }
        if ((!ownDesc || typeof ownDesc.value !== 'string') && typeof node.textContent === 'string' && node.textContent) {
          pushText(node.textContent);
        }
        if (chunks.length > 0) pendingSep = true;
      }
    };
    walk(el);
    return chunks.join('').replace(/\s+/g, ' ').trim();
  }

  function hasExcludedDescendant(el) {
    if (!el || typeof el.querySelector !== 'function') return false;
    return Boolean(el.querySelector('[data-testid="agent-input-box"], .surface-composer-card'));
  }

  /**
   * Walk upward from a Retry button to find the tightest enclosing quota-exhausted banner element.
   * Returns { banner, bannerText, durationMs } or null.
   */
  function findQuotaBannerForRetryButton(retryBtn, boundaryEl = null, opts = {}) {
    if (!retryBtn || !isRetryButton(retryBtn)) return null;
    const allowZeroDuration = Boolean(opts && opts.allowZeroDuration);
    let cur = retryBtn.parentElement;
    for (let depth = 0; cur && depth < MAX_BANNER_ANCESTOR_DEPTH; depth += 1) {
      if (cur === boundaryEl) break;
      const tag = cur.tagName;
      if (tag === 'BODY' || tag === 'HTML' || tag === 'MAIN') break;
      const tid = typeof cur.getAttribute === 'function' ? cur.getAttribute('data-testid') : '';
      if (tid === 'conversation-view' || tid === 'agent-input-box') break;
      if (hasExcludedDescendant(cur)) break;

      const bannerText = extractBannerTextWithoutOwnNodes(cur);
      if (bannerText.length > MAX_BANNER_TEXT_LEN) break;
      if (isQuotaExhaustedText(bannerText)) {
        const durationMs = parseResetDurationMs(bannerText);
        if (durationMs !== null || allowZeroDuration) {
          return { banner: cur, bannerText, durationMs };
        }
      }
      cur = cur.parentElement;
    }
    return null;
  }

  return {
    DEFAULT_SAFETY_BUFFER_MS,
    MIN_DURATION_MS,
    MAX_DURATION_MS,
    MAX_TIMEOUT_CHUNK_MS,
    TICK_INTERVAL_MS,
    TARGET_DRIFT_TOLERANCE_MS,
    WRAP_CLASS,
    parseDurationSnippetMs,
    parseResetDurationMs,
    isQuotaExhaustedText,
    isRetryButtonText,
    isRetryButton,
    computeTargetAt,
    reconcileTargetAt,
    clampTimeoutDelay,
    formatCountdown,
    getQuotaRetryStrings,
    extractBannerTextWithoutOwnNodes,
    findQuotaBannerForRetryButton,
  };
});
