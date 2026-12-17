const { describe, it } = require('node:test');
const assert = require('node:assert');
const { loadSourceFiles } = require('../setup');

function makeElement() {
  const attrs = new Map();
  const listeners = {};
  return {
    attrs,
    setAttribute(name, value) { attrs.set(name, value); },
    removeAttribute(name) { attrs.delete(name); },
    hasAttribute(name) { return attrs.has(name); },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    click() { (listeners.click || []).forEach(fn => fn()); },
  };
}

describe('Session expired notice', () => {
  function setup(initialStorage) {
    const storage = { ...initialStorage };
    const removedKeys = [];
    const notice = makeElement();
    notice.setAttribute('hidden', '');
    const signInButton = makeElement();
    const dismissButton = makeElement();
    let signInCalls = 0;

    const context = loadSourceFiles(['shared/config.js', 'shared/session-notice.js']);
    const controller = context.initSessionExpiredNotice({
      notice,
      signInButton,
      dismissButton,
      storage: {
        get: async key => ({ [key]: storage[key] }),
        remove: async key => {
          removedKeys.push(key);
          delete storage[key];
        },
      },
      storageKey: context.PREMIUM_CONFIG.STORAGE_KEYS.SESSION_EXPIRED,
      onSignIn: () => { signInCalls++; },
    });

    return {
      controller,
      notice,
      signInButton,
      dismissButton,
      storage,
      removedKeys,
      getSignInCalls: () => signInCalls,
    };
  }

  it('shows the notice when the stored flag is true', async () => {
    const s = setup({ session_expired: true });

    await s.controller.sync();

    assert.strictEqual(s.notice.hasAttribute('hidden'), false);
  });

  it('keeps the notice hidden when the stored flag is absent', async () => {
    const s = setup({});

    await s.controller.sync();

    assert.strictEqual(s.notice.hasAttribute('hidden'), true);
  });

  it('hides the notice and opens sign-in when the action button is clicked', async () => {
    const s = setup({ session_expired: true });
    await s.controller.sync();

    s.signInButton.click();

    assert.strictEqual(s.notice.hasAttribute('hidden'), true);
    assert.strictEqual(s.getSignInCalls(), 1);
  });

  it('hides the notice and clears the stored flag when dismissed', async () => {
    const s = setup({ session_expired: true });
    await s.controller.sync();

    s.dismissButton.click();
    await new Promise(r => setImmediate(r));

    assert.strictEqual(s.notice.hasAttribute('hidden'), true);
    assert.deepStrictEqual(s.removedKeys, ['session_expired']);
    assert.strictEqual(s.storage.session_expired, undefined);
  });
});
