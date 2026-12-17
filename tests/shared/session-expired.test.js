const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert');
const { loadSourceFiles, resetStorage, setStorageData, getStorageData } = require('../setup');

// Helper to create a mock JWT token
function createMockJWT(payload, expiresInSeconds = 3600) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${encode(header)}.${encode({ ...payload, iat: now, exp: now + expiresInSeconds })}.fake-signature`;
}

function loadBackground(fetchImpl) {
  const browserMock = {
    storage: {
      local: {
        get: async keys => {
          const data = getStorageData();
          if (typeof keys === 'string') return { [keys]: data[keys] };
          if (Array.isArray(keys)) {
            const out = {};
            keys.forEach(k => { if (k in data) out[k] = data[k]; });
            return out;
          }
          return data;
        },
        set: async items => {
          setStorageData({ ...getStorageData(), ...items });
        },
        remove: async keys => {
          const data = getStorageData();
          (Array.isArray(keys) ? keys : [keys]).forEach(k => delete data[k]);
          setStorageData(data);
        },
      },
      onChanged: {
        addListener: () => {},
      },
    },
    alarms: {
      get: async () => null,
      create: () => {},
      onAlarm: {
        addListener: () => {},
      },
    },
    runtime: {
      OnInstalledReason: { INSTALL: 'install', UPDATE: 'update' },
      setUninstallURL: () => {},
      onStartup: { addListener: () => {} },
      onInstalled: { addListener: () => {} },
    },
    management: {
      getSelf: async () => ({ installType: 'development' }),
    },
    tabs: {
      create: () => {},
    },
    action: {
      setIcon: () => {},
    },
  };

  return loadSourceFiles(
    ['shared/config.js', 'shared/auth.js', 'shared/license.js', 'background/events.js'],
    {
      browser: browserMock,
      chrome: browserMock,
      fetch: fetchImpl,
    }
  );
}

describe('Session expired handling', () => {
  beforeEach(() => {
    resetStorage();
  });

  it('persists session_expired when a foreground checkLicense gets 401', async () => {
    setStorageData({
      session_token: 'expired-session',
      license_token: createMockJWT({ email: 'test@example.com', premium: true }, -3600),
      remove_video_thumbnails: true,
    });

    const context = loadSourceFiles(['shared/config.js', 'shared/auth.js', 'shared/license.js'], {
      fetch: async () => ({ ok: false, status: 401 }),
      recordEvent: () => {},
    });

    const result = await context.License.checkLicense();

    assert.strictEqual(result.signedOut, true);
    const data = getStorageData();
    assert.strictEqual(data.session_expired, true);
    assert.strictEqual(data.session_token, undefined);
    assert.strictEqual(data.license_token, undefined);
    assert.strictEqual(data.remove_video_thumbnails, true);
  });

  it('persists session_expired when a background refresh gets 401', async () => {
    setStorageData({
      session_token: 'expired-session',
      license_token: createMockJWT({ email: 'test@example.com', premium: true }, -3600),
      remove_video_thumbnails: true,
    });

    const ctx = loadBackground(async () => ({ ok: false, status: 401 }));
    await ctx.refreshLicenseInBackground();

    const data = getStorageData();
    assert.strictEqual(data.session_expired, true);
    assert.strictEqual(data.session_token, undefined);
    assert.strictEqual(data.remove_video_thumbnails, true);
  });

  it('persists session_expired when checkout or billing portal gets 401', async () => {
    const context = loadSourceFiles(['shared/config.js', 'shared/auth.js', 'shared/license.js'], {
      fetch: async () => ({ ok: false, status: 401 }),
      recordEvent: () => {},
    });

    setStorageData({ session_token: 'expired-session' });
    await assert.rejects(context.License.createCheckoutSession('monthly'), /Session expired/);
    assert.strictEqual(getStorageData().session_expired, true);

    setStorageData({ session_token: 'expired-session' });
    await assert.rejects(context.License.createBillingPortalSession(), /Session expired/);
    assert.strictEqual(getStorageData().session_expired, true);
  });

  it('clears session_expired on a manual sign out', async () => {
    setStorageData({
      session_token: 'sess',
      license_token: 'license',
      user_email: 'u@example.com',
      session_expired: true,
    });

    const context = loadSourceFiles(['shared/config.js', 'shared/auth.js']);
    await context.Auth.signOut();

    const data = getStorageData();
    assert.strictEqual(data.session_expired, undefined);
    assert.strictEqual(data.session_token, undefined);
  });

  it('clears session_expired after the user signs back in', async () => {
    setStorageData({ session_expired: true });

    const context = loadSourceFiles(['shared/config.js', 'shared/auth.js'], {
      fetch: async () => ({
        ok: true,
        json: async () => ({
          status: 'verified',
          session_token: 'new-token',
          email: 'verified@example.com',
        }),
      }),
    });

    const result = await context.Auth.pollForVerification('request-id');

    assert.strictEqual(result.success, true);
    const data = getStorageData();
    assert.strictEqual(data.session_expired, undefined);
    assert.strictEqual(data.session_token, 'new-token');
  });
});
