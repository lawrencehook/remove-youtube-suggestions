const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { loadSourceFile, resetStorage, setStorageData } = require('../setup');

/**
 * The Shorts redirect runs once per page, in handleNewPage. When the page
 * finished loading before the stored settings arrived, that first run saw
 * an empty cache and skipped the redirect, and nothing ran it again.
 */

function domStubs(readyState) {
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

  it('redirects once when the settings arrive before the page loads', () => {
    const stubs = domStubs('loading');
    loadContentScript(stubs);
    assert.deepStrictEqual(stubs.replaced, []);
    stubs.fire('DOMContentLoaded');
    assert.deepStrictEqual(stubs.replaced, ['/watch?v=abc123']);
  });

  it('does not redirect when normalize_shorts is off', () => {
    setStorageData({ global_enable: true, normalize_shorts: false });
    const stubs = domStubs('interactive');
    loadContentScript(stubs);
    assert.deepStrictEqual(stubs.replaced, []);
  });
});
