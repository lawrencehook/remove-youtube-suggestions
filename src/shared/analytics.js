// GA4 Measurement Protocol client (replaces bundled Mixpanel SDK).
(() => {
    const GA_MEASUREMENT_ID = 'G-BFWF8355VP';
    const GA_API_SECRET = 'Oblma8MEQfCvAwS_L7D9Iw';
    const GA_ENDPOINT = `https://www.google-analytics.com/mp/collect?measurement_id=${GA_MEASUREMENT_ID}&api_secret=${GA_API_SECRET}`;
    const CLIENT_ID_KEY = 'ga4_client_id';
    const SESSION_KEY = 'ga4_session';
    const SESSION_TTL_MS = 30 * 60 * 1000;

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

    function getSessionId() {
        const now = Date.now();
        try {
            const raw = localStorage.getItem(SESSION_KEY);
            if (raw) {
                const s = JSON.parse(raw);
                if (s && s.id && (now - s.ts) < SESSION_TTL_MS) {
                    localStorage.setItem(SESSION_KEY, JSON.stringify({ id: s.id, ts: now }));
                    return String(s.id);
                }
            }
            const id = String(Math.floor(now / 1000));
            localStorage.setItem(SESSION_KEY, JSON.stringify({ id, ts: now }));
            return id;
        } catch {
            return String(Math.floor(now / 1000));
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

    function sanitizeParams(props) {
        const out = {
            session_id: getSessionId(),
            engagement_time_msec: 100,
        };
        if (!props || typeof props !== 'object') return out;
        for (const [k, v] of Object.entries(props)) {
            if (v === undefined || v === null) continue;
            const key = sanitizeName(k);
            if (key === 'session_id' || key === 'engagement_time_msec') continue;
            if (typeof v === 'boolean') out[key] = v ? 1 : 0;
            else if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
            else out[key] = String(v).slice(0, 100);
        }
        return out;
    }

    function track(name, props = {}) {
        const payload = {
            client_id: getClientId(),
            events: [{
                name: sanitizeName(name),
                params: sanitizeParams(props),
            }],
        };
        try {
            fetch(GA_ENDPOINT, {
                method: 'POST',
                body: JSON.stringify(payload),
                keepalive: true,
            }).catch(() => {});
        } catch {}
    }

    window.gaAnalytics = { track, sanitizeName, sanitizeParams };
})();

function recordEvent(name, props = {}) {
    const logEnabled = document.documentElement.getAttribute('log_enabled') || 'false';
    if (logEnabled !== 'true') return;

    const payload = Object.assign({}, props);
    payload.extension_version = browser.runtime.getManifest().version;
    window.gaAnalytics.track(name, payload);
}
