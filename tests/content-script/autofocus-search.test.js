const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { loadSourceFile, resetStorage, setStorageData } = require('../setup');

/**
 * autofocus_search (and search_engine_mode) focuses YouTube's search box once
 * per non-video page visit. Because yt-searchbox often renders after
 * DOMContentLoaded, focusSearchBar() retries in runDynamicSettings() until the
 * input appears — without stealing focus if the user already focused another
 * element or already typed a query.
 */

function makePremiumToken() {
  const payload = { premium: true, exp: Math.floor(Date.now() / 1000) + 3600 };
  return `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
}

function domStubs({ url = 'https://www.youtube.com/', searchBar = null } = {}) {
  const attrs = {};
  const listeners = {};
  const body = { tagName: 'BODY' };
  const docEl = {
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: k => (k in attrs ? attrs[k] : null),
    removeAttribute: k => { delete attrs[k]; },
    hasAttribute: k => k in attrs,
    toggleAttribute: () => {},
  };
  let currentSearchBar = searchBar;
  const document = {
    documentElement: docEl,
    body,
    activeElement: body,
    readyState: 'interactive',
    hidden: true,
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
    querySelector: (selector) => {
      if (currentSearchBar && selector.includes('ytSearchboxComponentInput')) {
        return currentSearchBar;
      }
      return null;
    },
    querySelectorAll: () => [],
  };
  return {
    document,
    setSearchBar: (bar) => { currentSearchBar = bar; },
    fire: (type) => (listeners[type] || []).forEach(fn => fn({})),
    location: { href: url, pathname: new URL(url).pathname, replace: () => {} },
    globals: {
      document,
      location: null, // filled below
      window: {},
    },
  };
}

function makeSearchBar(doc, { value = '', focusable = true } = {}) {
  let focusCalls = 0;
  const bar = {
    value,
    focus() {
      focusCalls += 1;
      if (focusable) doc.activeElement = bar;
    },
    get focusCalls() { return focusCalls; },
  };
  return bar;
}

function loadContentScript(stubs) {
  stubs.globals.location = stubs.location;
  const utils = loadSourceFile('shared/utils.js', stubs.globals);
  const config = loadSourceFile('shared/config.js');
  const shared = loadSourceFile('shared/main.js');
  return loadSourceFile('content-script/main.js', {
    ...stubs.globals,
    qs: utils.qs,
    qsa: utils.qsa,
    resultsPageRegex: utils.resultsPageRegex,
    homepageRegex: utils.homepageRegex,
    shortsRegex: utils.shortsRegex,
    videoPageRegex: utils.videoPageRegex,
    channelRegex: utils.channelRegex,
    subsRegex: utils.subsRegex,
    checkSchedule: utils.checkSchedule,
    getActiveBanners: () => [],
    PREMIUM_CONFIG: config.PREMIUM_CONFIG,
    TIER: config.TIER,
    DEFAULT_SETTINGS: shared.DEFAULT_SETTINGS,
    migrateRevealSettings: shared.migrateRevealSettings,
    clearAllPremium: shared.clearAllPremium,
    enforceSlotBudget: shared.enforceSlotBudget,
    countActivePremium: shared.countActivePremium,
    PREMIUM_FEATURE_ID_SET: shared.PREMIUM_FEATURE_ID_SET,
    PREMIUM_FEATURE_IDS: shared.PREMIUM_FEATURE_IDS,
  });
}

describe('autofocus_search', () => {
  beforeEach(() => {
    resetStorage();
    setStorageData({
      license_token: makePremiumToken(),
      global_enable: true,
      redirect_off: true,
      autofocus_search: true,
    });
  });

  it('focuses the search bar when yt-searchbox renders after DOMContentLoaded', () => {
    const stubs = domStubs();
    const ctx = loadContentScript(stubs);
    stubs.fire('DOMContentLoaded');
    assert.strictEqual(stubs.document.activeElement, stubs.document.body);

    const bar = makeSearchBar(stubs.document);
    stubs.setSearchBar(bar);
    ctx.runDynamicSettings();
    assert.strictEqual(stubs.document.activeElement, bar);
    assert.strictEqual(bar.focusCalls, 1);

    // Does not steal focus again if the user later clicks elsewhere.
    stubs.document.activeElement = stubs.document.body;
    ctx.runDynamicSettings();
    assert.strictEqual(bar.focusCalls, 1);
  });

  it('does not steal focus if the user already focused another element before yt-searchbox rendered', () => {
    const stubs = domStubs();
    const ctx = loadContentScript(stubs);
    stubs.fire('DOMContentLoaded');

    const otherButton = { tagName: 'BUTTON' };
    stubs.document.activeElement = otherButton;
    const bar = makeSearchBar(stubs.document);
    stubs.setSearchBar(bar);
    ctx.runDynamicSettings();

    assert.strictEqual(stubs.document.activeElement, otherButton);
    assert.strictEqual(bar.focusCalls, 0);
  });

  it('does not focus when the search bar already has a value', () => {
    const stubs = domStubs({ url: 'https://www.youtube.com/results?search_query=cat' });
    const bar = makeSearchBar(stubs.document, { value: 'cat' });
    stubs.setSearchBar(bar);
    const ctx = loadContentScript(stubs);
    stubs.fire('DOMContentLoaded');
    ctx.runDynamicSettings();

    assert.strictEqual(bar.focusCalls, 0);
  });

  it('does not focus on video watch pages', () => {
    const stubs = domStubs({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    const bar = makeSearchBar(stubs.document);
    stubs.setSearchBar(bar);
    const ctx = loadContentScript(stubs);
    stubs.fire('DOMContentLoaded');
    ctx.runDynamicSettings();

    assert.strictEqual(bar.focusCalls, 0);
  });

  it('focuses again after an in-app navigation to a new non-video page', () => {
    const stubs = domStubs({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });
    const bar = makeSearchBar(stubs.document);
    stubs.setSearchBar(bar);
    const ctx = loadContentScript(stubs);
    stubs.fire('DOMContentLoaded');
    assert.strictEqual(bar.focusCalls, 0);

    stubs.location.href = 'https://www.youtube.com/';
    stubs.location.pathname = '/';
    ctx.runDynamicSettings();
    assert.strictEqual(stubs.document.activeElement, bar);
    assert.strictEqual(bar.focusCalls, 1);
  });
});
