const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { loadSourceFile, resetStorage, setStorageData } = require('../setup');

/**
 * Homepage redirects navigate away from the YouTube homepage to the configured
 * feed. When the matching left-nav link is in the DOM, clicking it keeps the
 * SPA navigation; when it is absent (e.g. cold load or YouTube's compact
 * signed-out sidebar, which omits /feed/you), fall back to location.replace().
 */

const HOME = 'https://www.youtube.com/';

// sessionStorage survives page loads, so tests share one between loads.
function sessionStore() {
  const data = {};
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

// `links` holds the hrefs of the a#endpoint nav links in the DOM. Tests can add
// to it, and change `clock.now` and `location.href`, between passes.
function domStubs({ href = HOME, links = [], session = sessionStore(), clock = { now: 1_000_000 } } = {}) {
  const attrs = {};
  const listeners = {};
  const replaced = [];
  const clicked = [];
  const location = {
    href,
    get pathname() { return new URL(this.href).pathname; },
    replace: u => replaced.push(u), // stays pending: href doesn't change
  };
  // Matches only a#endpoint[href="..."] exactly, or a comma-separated list.
  const querySelector = (selector) => {
    for (const part of selector.split(',')) {
      const target = part.trim().match(/^a#endpoint\[href="([^"]*)"\]$/)?.[1];
      if (links.includes(target)) return { click: () => clicked.push(target) };
    }
    return null;
  };
  return {
    replaced,
    clicked,
    links,
    clock,
    location,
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
        readyState: 'interactive',
        hidden: true, // stops the polling loop; tests run each pass themselves
        addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
        querySelector,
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

function enableRedirects(...ids) {
  setStorageData({
    global_enable: true,
    redirect_off: false,
    ...Object.fromEntries(ids.map(id => [id, true])),
  });
}

describe('Homepage redirects', () => {
  beforeEach(() => {
    resetStorage();
  });

  describe('target', () => {
    [
      { id: 'redirect_to_subs', link: '/feed/subscriptions' },
      { id: 'redirect_to_library', link: '/feed/you' },
      { id: 'redirect_to_library', link: '/feed/library' }, // legacy link
    ].forEach(({ id, link }) => {
      it(`${id} clicks the ${link} nav link when present`, () => {
        enableRedirects(id);
        const stubs = domStubs({ links: ['/', link] });
        loadContentScript(stubs);
        assert.deepStrictEqual(stubs.clicked, [link]);
        assert.deepStrictEqual(stubs.replaced, []);
      });
    });

    // Relative paths, so each host redirects within itself.
    [
      { id: 'redirect_to_subs', path: '/feed/subscriptions' },
      { id: 'redirect_to_wl', path: '/playlist/?list=WL' },
      { id: 'redirect_to_library', path: '/feed/you' },
    ].forEach(({ id, path }) => {
      [HOME, 'https://m.youtube.com/'].forEach(href => {
        it(`${id} loads ${path} from ${href} when there is no nav link`, () => {
          enableRedirects(id);
          const stubs = domStubs({ href, links: ['/'] });
          loadContentScript(stubs);
          assert.deepStrictEqual(stubs.clicked, []);
          assert.deepStrictEqual(stubs.replaced, [path]);
        });
      });
    });

    it('only the first enabled redirect fires', () => {
      enableRedirects('redirect_to_subs', 'redirect_to_wl', 'redirect_to_library');
      const all = domStubs();
      loadContentScript(all);
      assert.deepStrictEqual(all.replaced, ['/feed/subscriptions']);

      const withLinks = domStubs({ links: ['/feed/subscriptions', '/feed/you'] });
      loadContentScript(withLinks);
      assert.deepStrictEqual(withLinks.clicked, ['/feed/subscriptions']);
      assert.deepStrictEqual(withLinks.replaced, []);

      enableRedirects('redirect_to_wl', 'redirect_to_library');
      const wlAndLibrary = domStubs({ links: ['/feed/you'] });
      loadContentScript(wlAndLibrary);
      assert.deepStrictEqual(wlAndLibrary.clicked, []);
      assert.deepStrictEqual(wlAndLibrary.replaced, ['/playlist/?list=WL']);
    });
  });

  describe('when it applies', () => {
    it('does not redirect when redirect_off is true', () => {
      setStorageData({ global_enable: true, redirect_to_library: true, redirect_off: true });
      const stubs = domStubs({ links: ['/feed/you'] });
      loadContentScript(stubs);
      assert.deepStrictEqual(stubs.clicked, []);
      assert.deepStrictEqual(stubs.replaced, []);
    });

    it('does not redirect when global_enable is false', () => {
      setStorageData({ global_enable: false, redirect_to_library: true, redirect_off: false });
      const stubs = domStubs({ links: ['/feed/you'] });
      loadContentScript(stubs);
      assert.deepStrictEqual(stubs.clicked, []);
      assert.deepStrictEqual(stubs.replaced, []);
    });

    it('redirects on DOMContentLoaded', () => {
      enableRedirects('redirect_to_library');
      const stubs = domStubs({ href: 'https://www.youtube.com/watch?v=abc123' });
      loadContentScript(stubs);
      assert.deepStrictEqual(stubs.replaced, []);

      stubs.location.href = HOME;
      stubs.fire('DOMContentLoaded');
      assert.deepStrictEqual(stubs.replaced, ['/feed/you']);
    });
  });

  describe('while a hard redirect is pending', () => {
    it('does not restart a slow navigation', () => {
      enableRedirects('redirect_to_library');
      const stubs = domStubs();
      const script = loadContentScript(stubs);
      assert.deepStrictEqual(stubs.replaced, ['/feed/you']);

      for (let i = 0; i < 5; i++) {
        stubs.clock.now += 1_500;
        script.runDynamicSettings();
      }
      assert.deepStrictEqual(stubs.replaced, ['/feed/you']);
    });

    it('does not restart it on DOMContentLoaded', () => {
      enableRedirects('redirect_to_library');
      const stubs = domStubs();
      const script = loadContentScript(stubs);
      stubs.clock.now += 1_500;
      stubs.fire('DOMContentLoaded');
      stubs.clock.now += 1_500;
      script.runDynamicSettings();
      assert.deepStrictEqual(stubs.replaced, ['/feed/you']);
    });

    it('does not click a nav link that renders late', () => {
      enableRedirects('redirect_to_library');
      const stubs = domStubs();
      const script = loadContentScript(stubs);
      stubs.links.push('/feed/you');
      stubs.clock.now += 1_500;
      script.runDynamicSettings();
      assert.deepStrictEqual(stubs.clicked, []);
      assert.deepStrictEqual(stubs.replaced, ['/feed/you']);
    });

    it('redirects again after the URL changes and returns to the homepage', () => {
      enableRedirects('redirect_to_library');
      const stubs = domStubs();
      const script = loadContentScript(stubs);

      stubs.clock.now += 1_500;
      stubs.location.href = 'https://www.youtube.com/watch?v=abc123';
      script.runDynamicSettings();
      assert.deepStrictEqual(stubs.replaced, ['/feed/you']);

      stubs.clock.now += 1_500;
      stubs.location.href = HOME;
      script.runDynamicSettings();
      assert.deepStrictEqual(stubs.replaced, ['/feed/you', '/feed/you']);
    });
  });

  describe('when YouTube sends the target back to the homepage', () => {
    // Loads the homepage afresh, as a bounce would, in the same tab.
    function loadHome(tab, options) {
      const stubs = domStubs({ ...tab, ...options });
      return { ...stubs, script: loadContentScript(stubs) };
    }

    function bounceUntilBlocked(tab) {
      for (let i = 0; i < 3; i++) {
        assert.deepStrictEqual(loadHome(tab).replaced, ['/feed/you']);
        tab.clock.now += 1_500;
      }
      const blocked = loadHome(tab);
      assert.deepStrictEqual(blocked.replaced, []);
      return blocked;
    }

    it('stops after 3 hard redirects in 10 seconds, until the window expires', () => {
      enableRedirects('redirect_to_library');
      const tab = { session: sessionStore(), clock: { now: 1_000_000 } };
      bounceUntilBlocked(tab);
      tab.clock.now += 10_000;
      assert.deepStrictEqual(loadHome(tab).replaced, ['/feed/you']);
    });

    it('leaves the blocked page alone even after the window expires', () => {
      enableRedirects('redirect_to_library');
      const tab = { session: sessionStore(), clock: { now: 1_000_000 } };
      const blocked = bounceUntilBlocked(tab);
      tab.clock.now += 10_000;
      blocked.script.runDynamicSettings();
      assert.deepStrictEqual(blocked.replaced, []);
    });

    it('does not count nav link clicks', () => {
      enableRedirects('redirect_to_library');
      const tab = { session: sessionStore(), clock: { now: 1_000_000 } };
      for (let i = 0; i < 4; i++) {
        assert.deepStrictEqual(loadHome(tab, { links: ['/feed/you'] }).clicked, ['/feed/you']);
      }
      assert.deepStrictEqual(loadHome(tab).replaced, ['/feed/you']);
    });

    it('still redirects when sessionStorage is unavailable', () => {
      enableRedirects('redirect_to_library');
      const session = { getItem: () => { throw new Error('denied'); }, setItem: () => {} };
      const stubs = domStubs({ session });
      loadContentScript(stubs);
      assert.deepStrictEqual(stubs.replaced, ['/feed/you']);
    });
  });
});
