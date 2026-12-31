// GA4 Measurement Protocol client (replaces bundled Mixpanel SDK).
(() => {
    const GA_MEASUREMENT_ID = 'G-BFWF8355VP';
    const GA_API_SECRET = 'Oblma8MEQfCvAwS_L7D9Iw';
    const GA_ENDPOINT = `https://www.google-analytics.com/mp/collect?measurement_id=${GA_MEASUREMENT_ID}&api_secret=${GA_API_SECRET}`;
    const PAGE_ORIGIN = 'https://extension.rein.app';
    const CLIENT_ID_KEY = 'ga4_client_id';
    const SESSION_KEY = 'ga4_session';
    const SESSION_TTL_MS = 30 * 60 * 1000;

    function getBrowserName() {
        try {
            const root = typeof browser !== 'undefined' && browser.runtime && browser.runtime.getURL
                ? browser.runtime.getURL('/') : '';
            if (root.startsWith('moz-')) return 'Firefox';
            if (root.startsWith('chrome-')) return 'Chrome';
        } catch {}
        return null;
    }

    function getPageInfo(rawName) {
        const loc = (typeof window !== 'undefined' && window.location) || {};
        const pathname = String(loc.pathname || '');
        const lowerName = String(rawName || '').toLowerCase();

        if (pathname.includes('/feedback') || lowerName.includes('feedback')) {
            return { page_title: 'Rein — Feedback', page_location: `${PAGE_ORIGIN}/feedback` };
        }
        if (pathname.includes('/donors') || lowerName.includes('donors')) {
            return { page_title: 'Rein — Donors', page_location: `${PAGE_ORIGIN}/donors` };
        }
        if (pathname.includes('/options') || lowerName.includes('options')) {
            return { page_title: 'Rein — Options', page_location: `${PAGE_ORIGIN}/options` };
        }
        const fallbackTitle = (typeof document !== 'undefined' && document.title) || 'Rein';
        const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
        return {
            page_title: fallbackTitle,
            page_location: `${PAGE_ORIGIN}${cleanPath}`,
        };
    }

    function getClientId() {
        try {
            let cid = localStorage.getItem(CLIENT_ID_KEY);
            if (!cid) {
                const rand = (typeof crypto !== 'undefined' && crypto.randomUUID)
                    ? crypto.randomUUID()
                    : `${Math.random().toString(36).slice(2)}${Date.now()}`;
                cid = `${rand}.${Math.floor(Date.now() / 1000)}`;
                localStorage.setItem(CLIENT_ID_KEY, cid);
            }
            return cid;
        } catch {
            return `ephemeral.${Math.floor(Date.now() / 1000)}`;
        }
    }

    function getSession() {
        const now = Date.now();
        try {
            const raw = localStorage.getItem(SESSION_KEY);
            if (raw) {
                const s = JSON.parse(raw);
                if (s && s.id && (now - s.ts) < SESSION_TTL_MS) {
                    localStorage.setItem(SESSION_KEY, JSON.stringify({ id: s.id, ts: now }));
                    return { id: String(s.id), isNew: false };
                }
            }
            const id = String(Math.floor(now / 1000));
            localStorage.setItem(SESSION_KEY, JSON.stringify({ id, ts: now }));
            return { id, isNew: true };
        } catch {
            return { id: String(Math.floor(now / 1000)), isNew: true };
        }
    }

    function sanitizeName(raw) {
        let s = String(raw || 'event')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '');
        if (!s || !/^[a-z]/.test(s)) s = 'e_' + s;
        return s.slice(0, 40);
    }

    function normalizeEventName(raw) {
        const name = sanitizeName(raw);
        if (name === 'page_view' || name.startsWith('page_view_')) return 'page_view';
        return name;
    }

    function sanitizeParams(props, sessionId, pageInfo) {
        const out = {
            session_id: sessionId || getSession().id,
            engagement_time_msec: 100,
        };
        if (pageInfo) {
            if (pageInfo.page_title) out.page_title = String(pageInfo.page_title).slice(0, 300);
            if (pageInfo.page_location) out.page_location = String(pageInfo.page_location).slice(0, 420);
        }
        if (!props || typeof props !== 'object') return out;
        for (const [k, v] of Object.entries(props)) {
            if (v === undefined || v === null) continue;
            const key = sanitizeName(k);
            if (key === 'session_id' || key === 'engagement_time_msec') continue;
            if (typeof v === 'boolean') out[key] = v ? 1 : 0;
            else if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
            else {
                const maxLen = (key === 'page_location' || key === 'page_title') ? 300 : 100;
                out[key] = String(v).slice(0, maxLen);
            }
        }
        return out;
    }

    function buildPayload(name, props = {}) {
        const session = getSession();
        const pageInfo = getPageInfo(name);
        const browserName = getBrowserName();
        const events = [];

        if (session.isNew) {
            events.push({
                name: 'campaign_details',
                params: {
                    session_id: session.id,
                    engagement_time_msec: 100,
                    source: browserName ? browserName.toLowerCase() : 'extension',
                    medium: 'referral',
                    campaign: 'extension',
                },
            });
        }

        events.push({
            name: normalizeEventName(name),
            params: sanitizeParams(props, session.id, pageInfo),
        });

        const payload = {
            client_id: getClientId(),
            events,
        };
        if (browserName) payload.device = { browser: browserName };
        return payload;
    }

    function track(name, props = {}) {
        const payload = buildPayload(name, props);
        try {
            fetch(GA_ENDPOINT, {
                method: 'POST',
                body: JSON.stringify(payload),
                keepalive: true,
            }).catch(() => {});
        } catch {}
    }

    window.gaAnalytics = {
        track,
        buildPayload,
        sanitizeName,
        normalizeEventName,
        sanitizeParams,
        getPageInfo,
        getBrowserName,
    };
})();

function recordEvent(name, props = {}) {
    const logEnabled = document.documentElement.getAttribute('log_enabled') || 'false';
    if (logEnabled !== 'true') return;

    const payload = Object.assign({}, props);
    payload.extension_version = browser.runtime.getManifest().version;
    window.gaAnalytics.track(name, payload);
}
