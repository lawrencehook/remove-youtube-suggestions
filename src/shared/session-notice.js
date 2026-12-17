// Inline notice shown on the options page when a 401 signed the user out

function initSessionExpiredNotice({ notice, signInButton, dismissButton, storage, storageKey, onSignIn }) {
  if (!notice) {
    return { show() {}, hide() {}, async sync() { return false; } };
  }

  const hide = () => notice.setAttribute('hidden', '');
  const show = () => notice.removeAttribute('hidden');

  if (signInButton) {
    signInButton.addEventListener('click', () => {
      hide();
      if (typeof onSignIn === 'function') onSignIn();
    });
  }

  if (dismissButton) {
    dismissButton.addEventListener('click', async () => {
      hide();
      if (storage) await storage.remove(storageKey);
    });
  }

  return {
    show,
    hide,
    async sync() {
      const data = storage ? await storage.get(storageKey) : null;
      const expired = !!(data && data[storageKey]);
      if (expired) show();
      else hide();
      return expired;
    },
  };
}
