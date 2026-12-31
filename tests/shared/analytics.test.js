const { describe, it } = require('node:test');
const assert = require('node:assert');
const { loadSourceFiles } = require('../setup');

function createStorageMock() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); },
  };
}

function loadAnalytics({
  pathname = '/options/main.html',
  extensionOrigin = 'chrome-extension://test',
  logEnabled = 'true',
} = {}) {
  const fetchCalls = [];
  const localStorage = createStorageMock();
  const win = {
    location: { pathname, search: '' },
    gaAnalytics: null,
  };
  const ctx = loadSourceFiles(['shared/analytics.js'], {
    window: win,
    localStorage,
    document: {
      title: 'Rein',
      documentElement: {
        getAttribute: (k) => (k === 'log_enabled' ? logEnabled : null),
      },
    },
    browser: {
      runtime: {
        getManifest: () => ({ version: '4.7.8' }),
        getURL: (p) => `${extensionOrigin}/${String(p || '').replace(/^\/+/, '')}`,
      },
    },
    fetch: (url, options) => {
      fetchCalls.push({ url, options });
      return Promise.resolve({ ok: true });
    },
  });
  return { ga: win.gaAnalytics, recordEvent: ctx.recordEvent, fetchCalls };
}

describe('shared/analytics.js', () => {
  it('normalizes Page View: Options to page_view with page_title, page_location, browser, and campaign_details', () => {
    const { recordEvent, fetchCalls } = loadAnalytics({
      pathname: '/options/main.html',
      extensionOrigin: 'chrome-extension://test',
    });

    recordEvent('Page View: Options');

    assert.strictEqual(fetchCalls.length, 1);
    const body = JSON.parse(fetchCalls[0].options.body);
    assert.strictEqual(body.user_location, undefined);
    assert.deepStrictEqual(body.device, { browser: 'Chrome' });
    assert.strictEqual(body.events.length, 2);
    assert.strictEqual(body.events[0].name, 'campaign_details');
    assert.strictEqual(body.events[0].params.source, 'chrome');
    assert.strictEqual(body.events[0].params.medium, 'referral');
    assert.strictEqual(body.events[1].name, 'page_view');
    assert.strictEqual(body.events[1].params.page_title, 'Rein — Options');
    assert.strictEqual(body.events[1].params.page_location, 'https://extension.rein.app/options');
    assert.strictEqual(body.events[1].params.extension_version, '4.7.8');

    // Second event in same session does not resend campaign_details
    recordEvent('Setting changed', { setting: 'hide_shorts' });
    assert.strictEqual(fetchCalls.length, 2);
    const secondBody = JSON.parse(fetchCalls[1].options.body);
    assert.strictEqual(secondBody.events.length, 1);
    assert.strictEqual(secondBody.events[0].name, 'setting_changed');
    assert.strictEqual(secondBody.events[0].params.page_location, 'https://extension.rein.app/options');
  });

  it('populates Feedback and Donors page titles/locations and respects log_enabled', () => {
    const fb = loadAnalytics({ pathname: '/options/feedback/feedback.html' });
    const fbEv = fb.ga.buildPayload('Page View: Feedback').events.at(-1);
    assert.strictEqual(fbEv.name, 'page_view');
    assert.strictEqual(fbEv.params.page_title, 'Rein — Feedback');
    assert.strictEqual(fbEv.params.page_location, 'https://extension.rein.app/feedback');

    const dn = loadAnalytics({ pathname: '/options/donors/donors.html' });
    const dnEv = dn.ga.buildPayload('Page View: Donors').events.at(-1);
    assert.strictEqual(dnEv.name, 'page_view');
    assert.strictEqual(dnEv.params.page_title, 'Rein — Donors');
    assert.strictEqual(dnEv.params.page_location, 'https://extension.rein.app/donors');

    const optOut = loadAnalytics({ logEnabled: 'false' });
    optOut.recordEvent('Page View: Options');
    assert.strictEqual(optOut.fetchCalls.length, 0);
  });

  it('identifies Firefox from moz-extension URL', () => {
    const ff = loadAnalytics({ extensionOrigin: 'moz-extension://test' });
    const payload = ff.ga.buildPayload('Page View: Options');
    assert.deepEqual(payload.device, { browser: 'Firefox' });
    assert.strictEqual(payload.events[0].params.source, 'firefox');
  });
});
