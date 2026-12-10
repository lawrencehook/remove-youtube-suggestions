const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { loadSourceFile, resetStorage, setStorageData } = require('../setup');

/**
 * The Shorts redirect sends /shorts/<id> to /watch?v=<id>. YouTube sometimes
 * sends that straight back to /shorts/<id>, so the redirect must not loop.
 * It also must not be skipped when the page loads before the settings.
 */

// sessionStorage survives the redirect, so tests share one between loads.
function sessionStore() {
  const data = {};
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

function domStubs(readyState, { session = sessionStore(), clock = { now: 1_000_000 } } = {}) {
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
      sessionStorage: session,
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
    stubs.globals.document.readyState = 'interactive';
    stubs.fire('DOMContentLoaded');
    assert.deepStrictEqual(stubs.replaced, ['/watch?v=abc123']);
  });

  it('leaves the Short alone when YouTube sends /watch straight back', () => {
    const session = sessionStore();
    const clock = { now: 1_000_000 };
    const first = domStubs('interactive', { session, clock });
    loadContentScript(first);
    assert.deepStrictEqual(first.replaced, ['/watch?v=abc123']);

    // YouTube answers /watch?v=abc123 with /shorts/abc123 a moment later.
    clock.now += 2_000;
    const bounced = domStubs('interactive', { session, clock });
    loadContentScript(bounced);
    bounced.fire('DOMContentLoaded');
    assert.deepStrictEqual(bounced.replaced, []);
  });

  it('redirects the same Short again once the loop window has passed', () => {
    const session = sessionStore();
    const clock = { now: 1_000_000 };
    loadContentScript(domStubs('interactive', { session, clock }));
    clock.now += 11_000;
    const later = domStubs('interactive', { session, clock });
    loadContentScript(later);
    assert.deepStrictEqual(later.replaced, ['/watch?v=abc123']);
  });

  it('still redirects when sessionStorage is unavailable', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => {} };
    const stubs = domStubs('interactive', { session: broken });
    loadContentScript(stubs);
    assert.deepStrictEqual(stubs.replaced, ['/watch?v=abc123']);
  });

  it('does not redirect when normalize_shorts is off', () => {
    setStorageData({ global_enable: true, normalize_shorts: false });
    const stubs = domStubs('interactive');
    loadContentScript(stubs);
    assert.deepStrictEqual(stubs.replaced, []);
  });
});
