
// Some global constants.
const HTML = document.documentElement;

// Redirect setting constants. Relative, so m.youtube.com stays on its own host.
const REDIRECT_URLS = {
  "redirect_off":        false,
  "redirect_to_subs":    '/feed/subscriptions',
  "redirect_to_wl":      '/playlist/?list=WL',
  "redirect_to_library": '/feed/you',
};


// Dynamic settings variables
const cache = {};
const closedRevealBoxes = new Set();
const REVEAL_BOX_CONFIGS = [
  {
    containerSelector: 'ytd-page-manager',
    boxId: 'rys_homepage_reveal_box',
    showAction: () => HTML.setAttribute('remove_homepage', false),
    revealSetting: 'add_reveal_homepage',
  },
  {
    getMount: () => {
      // Below ~1000px YouTube hides #secondary and moves #related into #below.
      const belowRelated = qs('ytd-watch-flexy #below #related');
      if (belowRelated?.parentElement) {
        return { container: belowRelated.parentElement, before: belowRelated };
      }
      const secondary = qs('#secondary-inner');
      return secondary ? { container: secondary, before: null } : null;
    },
    boxId: 'rys_sidebar_reveal_box',
    showAction: () => HTML.setAttribute('remove_sidebar', false),
    revealSetting: 'add_reveal_sidebar',
  },
  {
    containerSelector: '#movie_player',
    boxId: 'rys_end_of_video_reveal_box',
    showAction: () => HTML.setAttribute('remove_end_of_video', false),
    revealSetting: 'add_reveal_end_of_video',
  },
];

// Keyword blocking: the elements that stand for one video, on each surface.
// An item nested in another item is skipped; the outer one hides it, so a
// grid doesn't keep an empty slot.
const KEYWORD_ITEM_SELECTOR = [
  'ytd-rich-item-renderer',                // homepage, subscriptions, channel grids
  'yt-lockup-view-model',                  // watch page sidebar
  'ytm-shorts-lockup-view-model',          // Shorts shelves and grids
  'ytd-video-renderer',                    // search results
  'ytd-watch-card-compact-video-renderer', // search result side card
  'ytd-compact-video-renderer',            // older sidebar layout
  'ytd-grid-video-renderer',               // older grid layout
  'ytd-channel-video-player-renderer',     // channel home featured video
  '.ytp-videowall-still',                  // end-of-video suggestions (older)
  '.ytp-modern-videowall-still',           // end-of-video suggestions
  '.ytp-ce-video', '.ytp-ce-playlist',     // end screen cards
  'ytm-rich-item-renderer',                // mobile grids
  'ytm-video-with-context-renderer',       // mobile feeds, search, watch page
  'ytm-compact-video-renderer',            // mobile channel videos
].join(', ');
const KEYWORD_TITLE_SELECTOR = [
  '.ytLockupMetadataViewModelTitle',
  '.shortsLockupViewModelHostMetadataTitle',
  '#video-title',
  '#metadata-container #title',
  'yt-formatted-string.title',
  '.ytp-videowall-still-info-title',
  '.ytp-modern-videowall-still-info-title',
  '.ytp-ce-video-title', '.ytp-ce-playlist-title',
  '.media-item-headline',
  '.YtmCompactMediaItemHeadline',
].join(', ');
const MEMBERS_ONLY_BADGE_SELECTOR = [
  '.badge-style-type-members-only',
  'badge-shape.yt-badge-shape--membership',
  'badge-shape.ytBadgeShapeMembership',
  'badge-shape.ytBadgeShapeCommerce .ytBadgeShapeIcon',
].join(', ');
const MEMBERS_ONLY_CARD_SELECTOR = [
  'ytd-rich-item-renderer',
  'yt-lockup-view-model',
  'ytd-video-renderer',
  'ytd-compact-video-renderer',
  'ytd-grid-video-renderer',
  'ytm-rich-item-renderer',
  'ytm-video-with-context-renderer',
  'ytm-compact-video-renderer',
].join(', ');
const MEMBERS_ONLY_SHELF_SELECTOR = [
  'ytd-rich-section-renderer',
  'ytd-shelf-renderer',
  'grid-shelf-view-model',
  'ytm-rich-section-renderer',
].join(', ');
const keywordChecked = new WeakMap(); // item -> { title, source } as last checked
let keywordMatchers = [];
let keywordSource;
let url = location.href;
// Loop guard for redirectShorts: the last Short it redirected in this tab.
const SHORTS_REDIRECT_KEY = 'rein_shorts_redirect';
const SHORTS_REDIRECT_WINDOW = 10_000;
let theaterClicked = false, searchFocused = false, adActive = false, adHandled = false, mutedBeforeAd = false, rateBeforeAd = 1;
let onResultsPage = resultsPageRegex.test(url);
let onHomepage = homepageRegex.test(url);
let onShorts = shortsRegex.test(url);
let onVideo = videoPageRegex.test(url);
let onChannel = channelRegex.test(url);
let onSubs = subsRegex.test(url);
let settingsInit = false

let dynamicIters = 0;
let frameRequested = false;
let isRunning = false;
let lastScheduleCheck;
const scheduleInterval = 2_000; // 2 seconds
let lastRedirect;
const redirectInterval = 1_000; // 1 second
// The page stays alive until a location.replace() commits. Repeating the call
// restarts the navigation, so make at most one per homepage visit.
let hardRedirectPending = false;
// Loop guard for redirectHome: when this tab's recent hard redirects happened.
const HOME_REDIRECT_KEY = 'rein_home_redirects';
const HOME_REDIRECT_WINDOW = 10_000;
const HOME_REDIRECT_MAX = 3;


// Decode license token to check premium status (no signature verification - we trust our server)
function decodeLicenseToken(token) {
  if (!token) return null;
  try {
    const payload = token.split('.')[1];
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(base64));
  } catch {
    return null;
  }
}

function isPremiumFromToken(token) {
  const decoded = decodeLicenseToken(token);
  if (!decoded) return false;
  const now = Math.floor(Date.now() / 1000);
  return decoded.premium === true && decoded.exp > now;
}

function getTier(licenseToken, sessionToken) {
  if (isPremiumFromToken(licenseToken)) return TIER.PREMIUM;
  if (sessionToken) return TIER.FREE_SIGNED_IN;
  return TIER.FREE;
}

// Keys that must never be mirrored onto YouTube's <html> element attributes
// (where page scripts could read them).
const PRIVATE_STORAGE_KEYS = new Set([
  'session_token',
  'license_token',
  'user_email',
  'hashed_password',
]);

function setHtmlSettingAttr(id, value) {
  if (id.startsWith('_') || PRIVATE_STORAGE_KEYS.has(id)) return;
  HTML.setAttribute(id, value);
}

// Apply stored settings into `cache` and `HTML` attributes using the current
// entitlement tier. Purely in-memory: never writes preferences back to storage.
function applyEffectiveSettings(rawSettings) {
  const settings = { ...DEFAULT_SETTINGS, ...rawSettings };
  const tier = getTier(settings['license_token'], settings['session_token']);
  cache['_tier'] = tier;
  cache['_licenseToken'] = settings['license_token'];
  cache['_sessionToken'] = settings['session_token'];

  if (tier === TIER.FREE) {
    clearAllPremium(settings);
  } else if (tier === TIER.FREE_SIGNED_IN) {
    enforceSlotBudget(settings, PREMIUM_CONFIG.FREE_PREMIUM_SLOTS);
  }

  Object.entries(settings).forEach(([id, value]) => {
    setHtmlSettingAttr(id, value);
    cache[id] = value;
  });
}

// Respond to changes in settings
function logStorageChange(changes, area) {
  if (area !== 'local') return;

  const prevTier = cache['_tier'];
  if ('license_token' in changes) cache['_licenseToken'] = changes['license_token'].newValue;
  if ('session_token' in changes) cache['_sessionToken'] = changes['session_token'].newValue;
  const authChanged = 'license_token' in changes || 'session_token' in changes;
  if (authChanged) {
    cache['_tier'] = getTier(cache['_licenseToken'], cache['_sessionToken']);
  }

  Object.entries(changes).forEach(([id, { oldValue, newValue }]) => {
    if (oldValue === newValue) return;

    if (PREMIUM_FEATURE_ID_SET.has(id)) {
      const tier = cache['_tier'];
      if (tier === TIER.FREE) {
        newValue = false;
      } else if (tier === TIER.FREE_SIGNED_IN && newValue === true) {
        const alreadyOn = cache[id] === true;
        if (!alreadyOn && countActivePremium(cache) >= PREMIUM_CONFIG.FREE_PREMIUM_SLOTS) {
          newValue = false;
        }
      }
    }

    setHtmlSettingAttr(id, newValue);
    cache[id] = newValue;

    if (id.includes('schedule')) {
      lastScheduleCheck = null;
    }
  });

  // Re-derive effective settings immediately when the tier transitions
  // (sign-in, sign-out, upgrade, or license renewal) without writing storage.
  if (authChanged && cache['_tier'] !== prevTier) {
    browser.storage.local.get(settings => {
      if (settings) applyEffectiveSettings(settings);
    });
  }
}
browser.storage.onChanged.addListener(logStorageChange);

// Get settings
browser.storage.local.get(settings => {
  if (!settings) return;

  const revealUpdates = migrateRevealSettings(settings);
  if (Object.keys(revealUpdates).length) {
    browser.storage.local.set(revealUpdates);
  }

  applyEffectiveSettings(settings);

  // handleNewPage can run (on DOMContentLoaded) before the settings arrive,
  // with an empty cache, and nothing runs it again for this page.
  redirectShorts();

  const init = {};
  Object.entries(DEFAULT_SETTINGS).forEach(([ id, value]) => {
    if (!(id in settings)) init[id] = value;
  });
  browser.storage.local.set(init);

  runDynamicSettings();
});


document.addEventListener("DOMContentLoaded", e => handleNewPage());


// Dynamic settings (i.e. js instead of css)
function runDynamicSettings() {
  if (isRunning) return;
  isRunning = true;
  dynamicIters += 1;
  const on = cache['global_enable'] === true;

  // Scheduling, timedChanges
  timeBlock: try {

    // Timed changes
    const { nextTimedChange, nextTimedValue } = cache;
    if (nextTimedChange) {
      if (Date.now() > Number(nextTimedChange)) {
        updateSetting('nextTimedChange', false);
        updateSetting('global_enable', nextTimedValue);
      }
      break timeBlock;
    }

    // Scheduling
    const scheduleEnabled = cache['schedule'];
    const scheduleCheckTimeElapsed = Date.now() - lastScheduleCheck > scheduleInterval;
    if (scheduleEnabled && (!lastScheduleCheck || scheduleCheckTimeElapsed)) {
      lastScheduleCheck = Date.now();
      const scheduleIsActive = checkSchedule(cache['scheduleTimes'], cache['scheduleDays']);
      const scheduleChange = (scheduleIsActive && !on) || (!scheduleIsActive && on);
      if (scheduleChange) {
        updateSetting('global_enable', !on);
      }
    }
  } catch (error) {
    console.log(error);
  }

  if (!on) {
    restoreAdPlayback();
    frameRequested = false;
    isRunning = false;
    requestRunDynamicSettings();
    return;
  }

  // Check if the URL has changed (YouTube is a Single-Page Application)
  if (url !== location.href) {
    // Not reset in handleNewPage, which DOMContentLoaded also calls while a
    // redirect may still be pending.
    hardRedirectPending = false;
    handleNewPage();
  }

  // Double check for redirects. Also reset dynamicIters so the
  // reveal box creation code keeps running on the homepage.
  if (onHomepage && !cache['redirect_off']) {
    dynamicIters = 0;
    checkRedirects();
  }

  // Dynamic settings
  try {
    focusSearchBar();

    // Pause autoplaying channel trailers
    if (cache['disable_channel_autoplay'] && dynamicIters <= 10) {
      qs('ytd-channel-video-player-renderer video')?.pause();
    }

    // Hide all shorts
    if (cache['remove_all_shorts']) {
      const shortsBadgeSelector = 'ytd-thumbnail-overlay-time-status-renderer[overlay-style="SHORTS"]';
      const shortBadges = qsa(shortsBadgeSelector);
      shortBadges?.forEach(badge => {
        const sidebarVid = badge.closest('ytd-compact-video-renderer');
        sidebarVid?.setAttribute('is_short', '');
        const gridVideo = badge.closest('ytd-grid-video-renderer');
        gridVideo?.setAttribute('is_short', '');
        const updatedGridVideo = badge.closest('ytd-rich-item-renderer');
        updatedGridVideo?.setAttribute('is_short', '');
      });

      const shortsShelfSelector = '*[is-shorts]';
      const shortsShelves = qsa(shortsShelfSelector);
      shortsShelves?.forEach(shelf => {
        const shelfContainer = shelf.closest('ytd-rich-section-renderer');
        shelfContainer?.setAttribute('is_short', '');
      });
    }

    // Hide videos with a blocked keyword in the title
    if (cache['remove_keyword_videos']) {
      hideKeywordBlockedVideos();
    }

    // Hide Members-only shelves and category chips
    if (cache['remove_members_only']) {
      hideMembersOnlyShelves();
    }

    // Hide playables
    if (cache['remove_playables']) {
      const playableCards = qsa('ytd-mini-game-card-view-model');
      playableCards?.forEach(card => {
        const shelfContainer = card.closest('ytd-rich-section-renderer');
        shelfContainer?.setAttribute('is_playable', '');
      });
    }

    // Hide all but the first row of homepage suggestions
    if (onHomepage) {
      const grid = qs('ytd-browse[page-subtype="home"] ytd-rich-grid-renderer');
      if (grid) {
        const items = qsa(':scope > #contents > ytd-rich-item-renderer', grid);
        if (cache['remove_all_but_one']) {
          const perRow = parseInt(getComputedStyle(grid).getPropertyValue('--ytd-rich-grid-items-per-row')) || 4;
          items.forEach((item, i) => {
            if (i >= perRow) item.setAttribute('rys-hidden-row', '');
            else item.removeAttribute('rys-hidden-row');
          });
        } else {
          items.forEach(item => item.removeAttribute('rys-hidden-row'));
        }
      }
    }

    // Channel page option
    if (onChannel) {
      if (cache['remove_channel_for_you']) {
        const forYouSection = qsa('ytd-item-section-renderer[page-subtype=channels]').find(node => {
          const title = qs('span#title', node);
          return title?.innerText.toLowerCase() === 'for you';
        });
        forYouSection?.setAttribute('is-channel-for-you-section', '');
      }
    }

    // Subscriptions page options (only if any sub-page settings are enabled)
    const subsSettingsEnabled = cache['remove_sub_shorts'] || cache['remove_sub_live'] ||
                                cache['remove_sub_upcoming'] || cache['remove_sub_premiere'] || cache['remove_sub_vods'] ||
                                cache['remove_sub_most_relevant'];
    if (onSubs && subsSettingsEnabled) {
      const badgeSelector = 'ytd-badge-supported-renderer';
      const upcomingBadgeSelector = 'ytd-thumbnail-overlay-time-status-renderer[overlay-style="UPCOMING"]';
      const shortsBadgeSelector = 'ytd-thumbnail-overlay-time-status-renderer[overlay-style="SHORTS"]';
      const addBadgeTextToVideo = badge => {
        const badgeText = badge.innerText.trim().split(' ')[0].trim().toLowerCase();
        if (badgeText) {
          const gridVideo = badge.closest('ytd-grid-video-renderer');
          const updatedGridVideo = badge.closest('ytd-rich-item-renderer');
          gridVideo?.setAttribute('badge-text', badgeText);
          updatedGridVideo?.setAttribute('badge-text', badgeText);
        }
      };

      // Live / Premiere
      const badges = qsa(badgeSelector);
      badges.forEach(addBadgeTextToVideo);

      // Upcoming
      const upcomingBadges = qsa(upcomingBadgeSelector);
      upcomingBadges.forEach(addBadgeTextToVideo);

      // Shorts
      const shortBadges = qsa(shortsBadgeSelector);
      shortBadges.forEach(badge => {
        const video = badge.closest('ytd-grid-video-renderer');
        const updatedGridVideo = badge.closest('ytd-rich-item-renderer');
        video?.setAttribute('is_sub_short', '');
        updatedGridVideo?.setAttribute('is_sub_short', '');
      });

      // VODs
      const vodSelector = '#metadata-line span';
      const vodSpans = qsa(vodSelector).filter(span => span.innerText.includes('Streamed'));
      vodSpans.forEach(span => {
        const video = span.closest('ytd-grid-video-renderer');
        const updatedGridVideo = span.closest('ytd-rich-item-renderer');
        video?.setAttribute('is_vod', '');
        updatedGridVideo?.setAttribute('is_vod', '');
      });

      // New layout: videos are yt-lockup-view-model inside ytd-rich-item-renderer.
      // Thumbnail badges (LIVE, UPCOMING, PREMIERE, or a duration) are tagged
      // like the old ones; the avatar's live ring is a separate element.
      qsa('ytd-rich-item-renderer yt-thumbnail-badge-view-model .ytBadgeShapeText')
        .forEach(addBadgeTextToVideo);
      qsa('ytd-rich-item-renderer ytm-shorts-lockup-view-model').forEach(short => {
        short.closest('ytd-rich-item-renderer')?.setAttribute('is_sub_short', '');
        short.closest('ytd-rich-section-renderer')?.setAttribute('is_sub_short', '');
      });
      qsa('ytd-rich-item-renderer yt-content-metadata-view-model span')
        .filter(span => span.innerText.includes('Streamed'))
        .forEach(span => span.closest('ytd-rich-item-renderer')?.setAttribute('is_vod', ''));

      // "Most relevant" shelf
      if (cache['remove_sub_most_relevant']) {
        qsa('ytd-rich-section-renderer').forEach(section => {
          const title = qs('span#title, #title, h2', section);
          if (title?.innerText.trim().toLowerCase() === 'most relevant') {
            section.setAttribute('is_most_relevant', '');
          }
        });
      }

      // Reduce empty space.
      const subsRows = qsa('ytd-rich-grid-row');
      subsRows.forEach(row => {
        const contents = qs('#contents', row);
        if (!contents) return;
        const items = qsa('ytd-rich-item-renderer', contents);
        if (!items) return;
        const activeItems = items.filter(item => item.offsetParent);
        activeItems.forEach(item => item.style.setProperty('--ytd-rich-grid-items-per-row', activeItems.length));
        row.setAttribute('empty', activeItems.length === 0);
      });
    }

    // Hide shorts on the results page
    if (onResultsPage) {
      const shortResults = qsa('a[href^="/shorts/"]:not([marked_as_short])');
      shortResults.forEach(sr => {
        sr.setAttribute('marked_as_short', true);
        const result = sr.closest('ytd-video-renderer');
        result?.setAttribute('is_short', true);

        // Mobile
        const mobileResult = sr.closest('ytm-video-with-context-renderer');
        mobileResult?.setAttribute('is_short', true);
      });
    }

    // Click on "dismiss" buttons (only check occasionally, not every iteration)
    if (dynamicIters % 5 === 0) {
      const dismissButtons = qsa('#dismiss-button');
      dismissButtons.forEach(dismissButton => {
        if (dismissButton && dismissButton.offsetParent) {
          dismissButton.click();
        }
      });
    }

    // Disable autoplay
    if (cache['disable_autoplay'] === true) {
      const autoplayButton = qsa('.ytp-autonav-toggle-button[aria-checked=true]');
      autoplayButton?.forEach(e => {
        if (e && e.offsetParent) {
          e.click();
        }
      });

      // mobile
      const mAutoplayButton = qsa('.ytm-autonav-toggle-button-container[aria-pressed=true]');
      mAutoplayButton?.forEach(e => {
        if (e && e.offsetParent) {
          e.click();
        }
      });
    }

    // Disable ambient mode and annotations
    if (onVideo) {

      // Check if the video player is visible
      const video = qs('ytd-player');
      if (video && video.offsetParent && !settingsInit) {

        // Initialize the settings menu -- creates toggles for ambient mode and annotations.
        const checkMenuItems = qsa('.ytp-settings-menu .ytp-panel .ytp-panel-menu > div');
        if (checkMenuItems?.length === 0) {
          const settingsButton = qsa('#ytd-player button.ytp-settings-button');
          settingsButton.forEach(b => {
            if (b && b.offsetParent) {
              b.click();
              b.click();
              settingsInit = true;
            }
          });
        }
      }

      const menuItems = qsa('.ytp-settings-menu .ytp-panel .ytp-panel-menu > div');
      const checkBoxes = menuItems.filter(n => n.getAttribute('aria-checked'));
      // Find each toggle by its label. The menu doesn't always have all of
      // "Stable volume", "Ambient mode", and "Annotations", so position alone
      // can pick the wrong one. For non-English menus, fall back to position
      // only when all three are present.
      const toggleFor = (label, position) =>
        checkBoxes.find(n => qs('.ytp-menuitem-label', n)?.innerText.trim() === label) ||
        (checkBoxes.length === 3 ? checkBoxes[position] : undefined);
      const ambientToggle = toggleFor('Ambient mode', 1);
      const annotationsToggle = toggleFor('Annotations', 2);

      // Disable ambient mode
      if (cache['disable_ambient_mode'] === true) {
        if (ambientToggle?.getAttribute('aria-checked') === 'true') {
          qs('.ytp-menuitem-toggle-checkbox', ambientToggle)?.click();
        }
      }

      // Disable annotations
      if (cache['disable_annotations'] === true) {
        if (annotationsToggle?.getAttribute('aria-checked') === 'true') {
          qs('.ytp-menuitem-toggle-checkbox', annotationsToggle)?.click();
        }
      }
    }

    // Enable theater mode (retry until active, then respect manual exit until navigation)
    if (onVideo && cache['enable_theater'] && !theaterClicked) {
      const flexy = document.querySelector("ytd-watch-flexy");
      if (flexy?.hasAttribute("theater")) {
        theaterClicked = true;
      } else {
        const btn = document.querySelector(".ytp-size-button");
        if (flexy && btn) {
          btn.click();
          if (flexy.hasAttribute("theater")) {
            theaterClicked = true;
          }
        }
      }
    }

    // Skip through ads
    if (cache['auto_skip_ads'] === true) {
      skipAds();
    } else {
      restoreAdPlayback();
    }

    // Hide all but the timestamped comments
    if (cache['remove_non_timestamp_comments']) {
      const timestamps = qsa('yt-formatted-string:not(.published-time-text).ytd-comment-renderer > a.yt-simple-endpoint[href^="/watch"]');
      timestamps.forEach(timestamp => {
        const comment = timestamp.closest('ytd-comment-thread-renderer');
        comment?.setAttribute('timestamp_comment', '');
      });
    }

    // Show description
    if (cache['expand_description'] || cache['remove_comments']) {
      const expandButton = qsa('#description #expand.button');
      expandButton.forEach(b => {
        if (b && b.offsetParent) {
          b.click();
        }
      });
    }

    // Hide playlist suggestions
    if (cache['remove_playlist_suggestions']) {
      const identifier = qs('ytd-item-section-header-renderer[title-style="ITEM_SECTION_HEADER_TITLE_STYLE_PLAYLIST_RECOMMENDATIONS"]');
      if (identifier) {
        const section = identifier.closest('ytd-item-section-renderer');
        section?.setAttribute('is-playlist-suggestions', '');
      }
    }

    // Hide notification number in title
    if (cache['remove_notif_bell']) {
      // Only write when the count is present: every write to the title is a
      // DOM mutation, which other extensions can mistake for a navigation.
      const title = document.title.replace(/^\(\d+\)/g, '');
      if (title !== document.title) document.title = title;
    }

    // Grayscale color exceptions — pages belonging to an exempt channel
    // render in color. Channel pages match by URL; watch pages match by the
    // owner link once YouTube renders it (the loop re-checks each pass, so
    // SPA navigations self-correct).
    if (cache['grayscale_mode'] === true) {
      const handles = parseGrayscaleExemptChannels(cache['grayscale_exempt_channels']);
      let exempt = false;
      if (handles.length) {
        if (onChannel) {
          exempt = isGrayscaleExemptPath(location.pathname, handles);
        } else if (onVideo) {
          const owner = qs('ytd-video-owner-renderer ytd-channel-name a[href^="/@"]');
          exempt = isGrayscaleExemptPath(owner?.getAttribute('href'), handles);
        }
      }
      HTML.setAttribute('grayscale_exempt', exempt);
    }

    // Show video length when thumbnails are hidden
    if (cache['search_engine_mode'] || cache['remove_video_thumbnails']) {
      const thumbnails = qsa('ytd-thumbnail');
      thumbnails.forEach(thumbnail => {
        const videoRow = thumbnail.closest('ytd-video-renderer');
        if (!videoRow) return;
        const exists = qs('.inline-metadata-item[metadata-time]', videoRow);
        if (exists) return;

        const timeNode = qs('ytd-thumbnail-overlay-time-status-renderer #text', thumbnail);
        const time = timeNode?.innerText?.trim();
        if (!time) return;

        const metadata = qs('#metadata-line', videoRow);
        if (!metadata) return;
        const lastMetadataLine = qs('.inline-metadata-item:last-of-type', metadata);
        if (!lastMetadataLine) return;

        // length metadata goes between views and age.
        const metadataLine = lastMetadataLine.cloneNode(true);
        metadataLine.setAttribute('metadata-time', '');
        metadataLine.innerText = time;
        metadata.insertBefore(metadataLine, lastMetadataLine);
      });
    }

    // Hide all but the related tag in the sidebar
    if (onVideo && cache['remove_extra_sidebar_tags']) {
      // Keep "All" and "Related"; match by visible text, since the chips no
      // longer contain a titled yt-formatted-string.
      const keep = ['All', 'Related'];
      qsa('yt-chip-cloud-chip-renderer').forEach(chip => {
        chip.toggleAttribute('hide-chip', !keep.includes(chip.innerText.trim()));
      });
    }

    // Reveal suggestions boxes (check early iterations for creation; also keep
    // dynamic mounts like the sidebar box in sync across single/two-column resizes)
    REVEAL_BOX_CONFIGS.forEach(({ containerSelector, getMount, boxId, showAction, revealSetting }) => {
      if (closedRevealBoxes.has(boxId)) return;

      const existing = qs(`#${boxId}`);
      if (existing) {
        if (getMount) {
          const mount = getMount();
          if (mount && existing.parentElement !== mount.container) {
            if (mount.before) mount.container.insertBefore(existing, mount.before);
            else mount.container.appendChild(existing);
          }
        }
        return;
      }
      if (dynamicIters > 30) return;

      const mount = getMount
        ? getMount()
        : (qs(containerSelector) ? { container: qs(containerSelector), before: null } : null);
      if (!mount) return;

      const box = document.createElement('div');
      box.id = boxId;
      box.className = 'rys_reveal_box';
      box.innerHTML = `
        <div class="rys_reveal_actions">
          <a class="rys_reveal_dismiss">Don't show again</a>
          <button class="rys_reveal_close" aria-label="Close">&times;</button>
        </div>
        <a class="rys_reveal_show">Reveal suggestions</a>
      `;

      box.querySelector('.rys_reveal_show')?.addEventListener('click', showAction);
      box.querySelector('.rys_reveal_dismiss')?.addEventListener('click', () => {
        if (revealSetting) {
          updateSetting(revealSetting, false);
        }
      });
      box.querySelector('.rys_reveal_close')?.addEventListener('click', () => {
        closedRevealBoxes.add(boxId);
        box.remove();
      });

      if (mount.before) mount.container.insertBefore(box, mount.before);
      else mount.container.appendChild(box);
    });

    // Expand the "You" section in the left sidebar
    if (cache['only_show_playlists']) {
      const showMoreButton = qs('#section-items > ytd-guide-collapsible-entry-renderer yt-interaction');
      if (showMoreButton && showMoreButton.offsetParent) {
        showMoreButton.click();
      }
    }

    // Video Player: hide the 'clip' button.
    //   The path[d=...] selector selects scissor SVGs.
    if (cache['remove_clip_button']) {
      qsa('path[d^="M8 7c0 .55-.45 1-1 1s-1-.45-1-1"]').
        map(path => path.closest('#menu button')).
        forEach(b => b?.setAttribute('scissor_button', ''));
    }

  } catch (error) {
    console.log(error);
  }

  frameRequested = false;
  isRunning = false;
  requestRunDynamicSettings();
}


// Tag Members-only shelves (homepage/channel categories) and homepage category
// chips; individual Members-only video cards are hidden directly by CSS.
function hideMembersOnlyShelves() {
  qsa(MEMBERS_ONLY_SHELF_SELECTOR).forEach(shelf => {
    const title = qs('#title, h2, .yt-shelf-header-layout__title', shelf)?.textContent?.trim() ?? '';
    let isMembersShelf = /\bmembers[- ]only\b/i.test(title);
    if (!isMembersShelf) {
      const cards = qsa(MEMBERS_ONLY_CARD_SELECTOR, shelf)
        .filter(card => !card.parentElement?.closest(MEMBERS_ONLY_CARD_SELECTOR));
      if (cards.length > 0 && cards.every(card => !!qs(MEMBERS_ONLY_BADGE_SELECTOR, card))) {
        isMembersShelf = true;
      }
    }
    shelf.toggleAttribute('rys_members_only', isMembersShelf);
  });

  if (onHomepage) {
    qsa('ytd-browse[page-subtype="home"] yt-chip-cloud-chip-renderer').forEach(chip => {
      const text = chip.textContent?.trim() ?? '';
      chip.toggleAttribute('rys_members_only', /^members[- ]only$/i.test(text));
    });
  }
}


// Tag each video whose title has a blocked keyword; the CSS hides the tag.
// YouTube reuses these elements for new videos, so an item is re-checked
// whenever its title or the keyword list differs from the last check.
function hideKeywordBlockedVideos() {
  const source = cache['blocked_keywords'];
  if (source !== keywordSource) {
    keywordSource = source;
    keywordMatchers = compileBlockedKeywords(source);
  }

  qsa(KEYWORD_ITEM_SELECTOR).forEach(item => {
    if (item.parentElement?.closest(KEYWORD_ITEM_SELECTOR)) return;

    const title = qs(KEYWORD_TITLE_SELECTOR, item)?.textContent ?? '';
    const last = keywordChecked.get(item);
    if (last && last.title === title && last.source === source) return;

    keywordChecked.set(item, { title, source });
    item.toggleAttribute('rys_keyword_blocked', titleHasBlockedKeyword(title, keywordMatchers));
  });
}


// `#movie_player.ad-showing` is the player's own state flag. The ytp-ad-*
// classes are older signals, kept as a fallback.
function adShowing() {
  if (qs('#movie_player.ad-showing')) return true;
  return ['.ytp-ad-player-overlay-instream-info', '.ytp-ad-button-icon']
    .flatMap(selector => qsa(selector))
    .some(elt => window.getComputedStyle(elt).display !== 'none');
}

const AD_PLAYBACK_RATE = 10;

// Undo our ad mute and speed-up, restoring the user's pre-ad state. The speed
// is only reset if it is still ours, so a rate YouTube re-applies is kept.
function restoreAdPlayback() {
  if (!adHandled) return;
  const video = qs('video');
  if (video) {
    video.muted = mutedBeforeAd;
    if (video.playbackRate === AD_PLAYBACK_RATE) video.playbackRate = rateBeforeAd;
  }
  adHandled = false;
}

// Mute ads and play them at 10x. YouTube ignores scripted clicks on Skip
// (untrusted events), so the click below is best-effort. Never seeks: with
// server-stitched ads the video's timeline includes the content itself.
function skipAds() {

  // Close overlay ads.
  qsa('.ytp-ad-overlay-close-button').forEach(e => {
    if (e.offsetParent) e.click();
  });

  const video = qs('video');
  adActive = !!video && adShowing();
  if (!adActive) {
    restoreAdPlayback();
    return;
  }

  if (!adHandled) {
    mutedBeforeAd = video.muted;
    rateBeforeAd = video.playbackRate === AD_PLAYBACK_RATE ? 1 : video.playbackRate;
    adHandled = true;
  }
  video.muted = true;
  video.playbackRate = AD_PLAYBACK_RATE;

  // Click on "Skip ad" button
  qsa('.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-skip-ad button')
    .forEach(e => {
      if (e.offsetParent) e.click();
    });
}


function requestRunDynamicSettings() {
  if (frameRequested || isRunning) return;
  if (document.hidden) return; // Pause polling when tab is hidden
  frameRequested = true;
  // Start fast (100ms), slow down after the page settles. Ad skipping wants low
  // latency, so cap the backoff on video pages and poll hard while an ad is up.
  const skipping = onVideo && cache['global_enable'] === true && cache['auto_skip_ads'] === true;
  const delay = (skipping && adActive)
    ? 50
    : dynamicIters < 20 ? 100 : Math.min(skipping ? 250 : 500, 100 + dynamicIters * 10);
  setTimeout(() => runDynamicSettings(), delay);
}

// Resume polling when tab becomes visible
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    requestRunDynamicSettings();
  }
});


function injectAnnouncementBanners() {
  if (!onHomepage) return;
  if (!document.body) return;

  const logoUrl = browser.runtime.getURL('images/rys.svg');
  const banners = getActiveBanners('youtube_homepage');

  banners.forEach(banner => {
    initBanner(banner, logoUrl, () => ({
      element: document.body,
      insertMethod: 'prepend'
    }));
  });
}



function checkRedirects() {
  const on = cache['global_enable'] === true;
  if (
    on &&
    onHomepage &&
    !cache['redirect_off'] &&
    (!lastRedirect || Date.now() - lastRedirect > redirectInterval)
  ) {
    if (cache['redirect_to_subs']) {
      redirectHome(REDIRECT_URLS['redirect_to_subs'], 'a#endpoint[href="/feed/subscriptions"]');
    } else if (cache['redirect_to_wl']) {
      redirectHome(REDIRECT_URLS['redirect_to_wl']);
    } else if (cache['redirect_to_library']) {
      // The nav link moved from /feed/library to /feed/you.
      redirectHome(REDIRECT_URLS['redirect_to_library'], 'a#endpoint[href="/feed/you"], a#endpoint[href="/feed/library"]');
    }
  }
}

// Leave the homepage for `path`. Clicking the sidebar link keeps YouTube's
// in-app navigation, but the link is often missing: on a cold load the settings
// usually arrive before the sidebar renders, and the compact signed-out sidebar
// has no /feed/you link at all. Without a link, load the page directly.
function redirectHome(path, linkSelector) {
  if (hardRedirectPending) return;
  lastRedirect = Date.now();

  const link = linkSelector && qs(linkSelector);
  if (link) {
    link.click();
    return;
  }

  // Set even if the loop guard blocks the redirect, so that this visit stays on
  // the homepage instead of starting another round when the window expires.
  hardRedirectPending = true;
  if (homeRedirectLooping()) return;
  location.replace(path);
}

// If YouTube sends the redirect target straight back to the homepage, hard
// redirects would loop. Records this redirect, or returns true if this tab has
// already made HOME_REDIRECT_MAX of them within the window. Allows a few, since
// people do return to the homepage that quickly.
function homeRedirectLooping() {
  try {
    const now = Date.now();
    const recent = JSON.parse(sessionStorage.getItem(HOME_REDIRECT_KEY) || '[]')
      .filter(at => now - at < HOME_REDIRECT_WINDOW);
    if (recent.length >= HOME_REDIRECT_MAX) return true;
    sessionStorage.setItem(HOME_REDIRECT_KEY, JSON.stringify([...recent, now]));
  } catch (e) {
    // No sessionStorage: redirect without the loop guard.
  }
  return false;
}

// Send /shorts/<id> to the regular watch page. YouTube sometimes sends
// /watch?v=<id> straight back to /shorts/<id>; redirecting again would loop
// (and can leave a half-loaded page), so if we redirected this Short in this
// tab in the last few seconds, leave it alone.
function redirectShorts() {
  if (cache['global_enable'] !== true || !cache['normalize_shorts']) return;
  if (!shortsRegex.test(location.href)) return;
  // Build /watch?v=<id> directly; YouTube doesn't always redirect /watch/<id>.
  const id = location.pathname.split('/')[2];
  if (!id) return;
  try {
    const last = JSON.parse(sessionStorage.getItem(SHORTS_REDIRECT_KEY) || 'null');
    if (last && last.id === id && Date.now() - last.at < SHORTS_REDIRECT_WINDOW) return;
    sessionStorage.setItem(SHORTS_REDIRECT_KEY, JSON.stringify({ id, at: Date.now() }));
  } catch (e) {
    // No sessionStorage: redirect without the loop guard.
  }
  location.replace(`/watch?v=${id}`);
}

// Focus the search bar once per non-video page visit. YouTube's yt-searchbox
// input often renders after DOMContentLoaded, so the dynamic loop retries until
// it appears — without stealing focus if the user already focused something
// else or the search bar already has text.
function focusSearchBar() {
  if (searchFocused || onVideo) return;
  if (cache['global_enable'] !== true) return;
  if (!cache['autofocus_search'] && !cache['search_engine_mode']) return;

  const active = document.activeElement;
  if (active && active !== document.body && active !== document.documentElement) {
    searchFocused = true;
    return;
  }

  // YouTube's search field is now a textarea inside yt-searchbox.
  const searchBar = qs('input#search, yt-searchbox .ytSearchboxComponentInput');
  if (!searchBar) return;

  if (searchBar.value) {
    searchFocused = true;
    return;
  }

  searchBar.focus();
  if (document.activeElement === searchBar) {
    searchFocused = true;
  }
}

function handleNewPage() {
  const on = cache['global_enable'] === true;
  dynamicIters = 0;
  url = location.href;
  theaterClicked = false;
  searchFocused = false;
  restoreAdPlayback();
  adActive = false;
  onResultsPage = resultsPageRegex.test(url);
  onHomepage = homepageRegex.test(url);
  onShorts = shortsRegex.test(url);
  onVideo = videoPageRegex.test(url);
  onChannel = channelRegex.test(url);
  onSubs = subsRegex.test(url);
  settingsInit = false;

  // Mark whether or not we're on the search results page
  HTML.setAttribute('on_results_page', onResultsPage);

  // Mark whether or not we're on the homepage
  HTML.setAttribute('on_homepage', onHomepage);

  // Mark whether or not we're on a video page
  HTML.setAttribute('on_video', onVideo);

  // Reset the grayscale exemption on navigation; the dynamic loop re-derives
  // it for the new page (prevents a stale color/gray state carrying over).
  HTML.setAttribute('grayscale_exempt', false);

  // Refresh HTML attributes
  Object.entries(cache).forEach(([key, value]) => setHtmlSettingAttr(key, value));

  checkRedirects();

  redirectShorts();

  focusSearchBar();

  injectAnnouncementBanners();
  requestRunDynamicSettings();
}

function updateSetting(id, value) {
  HTML.setAttribute(id, value);
  cache[id] = value;
  browser.storage.local.set({ [id]: value });
}
