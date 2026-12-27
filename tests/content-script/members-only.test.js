const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { loadSourceFile, resetStorage } = require('../setup');

/**
 * remove_members_only: hides Members-only shelves (by header or when every
 * video card in the shelf carries a Members-only badge) and homepage
 * "Members only" category chips. Individual video cards are hidden directly
 * via CSS.
 */

function fakeCard({ isMembers = false, nested = false } = {}) {
  return {
    parentElement: { closest: () => (nested ? {} : null) },
    querySelector: (q) => (isMembers && q.includes('badge-style-type-members-only') ? {} : null),
  };
}

function fakeShelf({ title = '', cards = [] } = {}) {
  const shelf = {
    title,
    cards,
    attrs: new Set(),
    querySelector: (q) => (q.includes('#title') ? { textContent: shelf.title } : null),
    querySelectorAll: (q) => (q.includes('yt-lockup-view-model') ? shelf.cards : []),
    toggleAttribute(name, force) {
      if (force) this.attrs.add(name); else this.attrs.delete(name);
    },
  };
  return shelf;
}

function fakeChip(text) {
  return {
    textContent: text,
    attrs: new Set(),
    toggleAttribute(name, force) {
      if (force) this.attrs.add(name); else this.attrs.delete(name);
    },
  };
}

function loadContentScript({ shelves = [], chips = [], href = 'https://www.youtube.com/' } = {}) {
  const stubs = {
    document: {
      documentElement: {
        setAttribute: () => {},
        getAttribute: () => null,
        removeAttribute: () => {},
        toggleAttribute: () => {},
      },
      hidden: true,
      addEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: (q) => {
        if (q.includes('ytd-rich-section-renderer')) return shelves;
        if (q.includes('yt-chip-cloud-chip-renderer')) return chips;
        return [];
      },
    },
    location: { href },
    window: {},
  };
  const utils = loadSourceFile('shared/utils.js', stubs);
  const config = loadSourceFile('shared/config.js');
  const shared = loadSourceFile('shared/main.js');
  return loadSourceFile('content-script/main.js', {
    ...stubs,
    qs: utils.qs,
    qsa: utils.qsa,
    resultsPageRegex: utils.resultsPageRegex,
    homepageRegex: utils.homepageRegex,
    shortsRegex: utils.shortsRegex,
    videoPageRegex: utils.videoPageRegex,
    channelRegex: utils.channelRegex,
    subsRegex: utils.subsRegex,
    checkSchedule: utils.checkSchedule,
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

describe('remove_members_only', () => {
  beforeEach(() => resetStorage());

  it('tags shelves titled "Members-only videos"', () => {
    const shelf = fakeShelf({ title: 'Members-only videos', cards: [fakeCard({ isMembers: true })] });
    const cs = loadContentScript({ shelves: [shelf] });
    cs.hideMembersOnlyShelves();
    assert.ok(shelf.attrs.has('rys_members_only'));
  });

  it('tags localized shelves when every top-level card has a Members-only badge', () => {
    const shelf = fakeShelf({
      title: 'メンバー限定動画',
      cards: [
        fakeCard({ isMembers: true }),
        fakeCard({ isMembers: false, nested: true }), // nested lockup ignored
        fakeCard({ isMembers: true }),
      ],
    });
    const cs = loadContentScript({ shelves: [shelf] });
    cs.hideMembersOnlyShelves();
    assert.ok(shelf.attrs.has('rys_members_only'));
  });

  it('does not tag mixed shelves that also contain regular videos', () => {
    const shelf = fakeShelf({
      title: 'Videos',
      cards: [fakeCard({ isMembers: true }), fakeCard({ isMembers: false })],
    });
    const cs = loadContentScript({ shelves: [shelf] });
    cs.hideMembersOnlyShelves();
    assert.ok(!shelf.attrs.has('rys_members_only'));
  });

  it('clears rys_members_only when a recycled shelf becomes a regular shelf', () => {
    const shelf = fakeShelf({ title: 'Members-only videos', cards: [fakeCard({ isMembers: true })] });
    const cs = loadContentScript({ shelves: [shelf] });
    cs.hideMembersOnlyShelves();
    assert.ok(shelf.attrs.has('rys_members_only'));

    shelf.title = 'Popular videos';
    shelf.cards = [fakeCard({ isMembers: false })];
    cs.hideMembersOnlyShelves();
    assert.ok(!shelf.attrs.has('rys_members_only'));
  });

  it('tags the homepage "Members only" category chip without touching other chips', () => {
    const membersChip = fakeChip('Members only');
    const hyphenChip = fakeChip('Members-only');
    const allChip = fakeChip('All');
    const cs = loadContentScript({ chips: [membersChip, hyphenChip, allChip] });
    cs.hideMembersOnlyShelves();
    assert.ok(membersChip.attrs.has('rys_members_only'));
    assert.ok(hyphenChip.attrs.has('rys_members_only'));
    assert.ok(!allChip.attrs.has('rys_members_only'));
  });
});
