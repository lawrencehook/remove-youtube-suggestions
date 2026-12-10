const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { loadSourceFile, resetStorage, setStorageData } = require('../setup');

/**
 * The Shorts redirect used to run once, in handleNewPage, which waits for
 * DOMContentLoaded. It was skipped when the page loaded before the stored
 * settings arrived, came late when the page stayed in "loading", and was
 * never retried when Firefox dropped the navigation.
 */

function domStubs(readyState) {
  const clock = { now: 1_000_000 };
  const attrs = {};
  const listeners = {};
  const replaced = [];
  const location = {
    href: 'https://www.youtube.com/shorts/abc123',
    pathname: '/shorts/abc123',
    replace: u => replaced.push(u),
  };
  return {
    replaced,
    clock,
    fire: type => (listeners[type] || []).forEach(fn => fn({})),
    globals: {
      document: {
        documentElement: {
          setAttribute: (k, v) => { attrs[k] = String(v); },
          getAttribute: k => (k in attrs ? attrs[k] : null),
          removeAttribute: k => { delete attrs[k]; },
          hasAttribute: k => k in attrs,
          toggleAttribute: () => {},
        },
        readyState,
        hidden: true, // stops the polling loop after its first pass
        addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
        querySelector: () => null,
        querySelectorAll: () => [],
      },
      location,
      window: {},
      Date: { now: () => clock.now },
    },
  };
}

function loadContentScript(stubs) {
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

describe('Shorts redirect', () => {
  beforeEach(() => {
    resetStorage();
    setStorageData({ global_enable: true, normalize_shorts: true });
  });

  it('redirects when the page loaded before the settings arrived', () => {
    const stubs = domStubs('interactive');
    loadContentScript(stubs);
    assert.deepStrictEqual(stubs.replaced, ['/watch?v=abc123']);
  });

  it('redirects while the page is still loading, and only once', () => {
    // YouTube can stay in "loading" for many seconds while the Short plays.
    const stubs = domStubs('loading');
    loadContentScript(stubs);
    assert.deepStrictEqual(stubs.replaced, ['/watch?v=abc123']);
    stubs.globals.document.readyState = 'interactive';
    stubs.fire('DOMContentLoaded');
    assert.deepStrictEqual(stubs.replaced, ['/watch?v=abc123']);
  });

  it('tries again when the page is still on the Short a second later', () => {
    // Firefox can drop a location.replace made while the page is loading.
    const stubs = domStubs('loading');
    const ctx = loadContentScript(stubs);
    assert.strictEqual(stubs.replaced.length, 1);
    stubs.clock.now += 500;
    ctx.runDynamicSettings();
    assert.strictEqual(stubs.replaced.length, 1);
    stubs.clock.now += 600;
    ctx.runDynamicSettings();
    assert.deepStrictEqual(stubs.replaced, ['/watch?v=abc123', '/watch?v=abc123']);
  });

  it('does not redirect when normalize_shorts is off', () => {
    setStorageData({ global_enable: true, normalize_shorts: false });
    const stubs = domStubs('interactive');
    loadContentScript(stubs);
    assert.deepStrictEqual(stubs.replaced, []);
  });
});
