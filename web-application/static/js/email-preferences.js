/* One preference controller for user and expert email settings. */
(() => {
  'use strict';
  window.SuriinEmailPreferences = {
    async bind({ user, db, inputId, wrapperId, key, legacyKey, toast }) {
      const input = document.getElementById(inputId);
      const button = document.getElementById(wrapperId);
      if (!input || !button || button.dataset.emailBound) return;
      button.dataset.emailBound = 'true';
      let saved = false;
      const reflect = value => {
        input.checked = value;
        button.setAttribute('aria-pressed', String(value));
      };
      const busy = value => {
        button.disabled = value; input.disabled = value;
        button.setAttribute('aria-busy', String(value));
      };
      busy(true);
      try {
        if (!db || !user?.id) throw new Error('Account unavailable');
        const doc = await db.table('users').record(user.id).get();
        if (!doc.exists) throw new Error('Account unavailable');
        const data = doc.data(), prefs = data.preferences || {};
        const storedKey = `preferences.${key}`;
        // The JSONB patch RPC stores the dotted field as a literal top-level key.
        saved = Object.hasOwn(data, storedKey) ? data[storedKey] === true : Object.hasOwn(prefs, key) ? prefs[key] === true : !!legacyKey && data[legacyKey] === true;
        reflect(saved);
      } catch (_) {
        toast('Could not load email preferences. Refresh to retry.', 'error');
        button.setAttribute('aria-busy', 'false');
        return; // Do not overwrite an unknown preference with a guessed value.
      }
      busy(false);
      button.addEventListener('click', event => {
        event.preventDefault();
        if (button.disabled) return;
        reflect(!saved);
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
      input.addEventListener('change', async () => {
        if (button.disabled) return;
        const next = input.checked;
        busy(true);
        try {
          const patch = { [`preferences.${key}`]: next };
          if (legacyKey) patch[legacyKey] = next;
          await db.table('users').record(user.id).update(patch);
          saved = next;
          toast('Saved', 'success');
        } catch (_) {
          toast('Could not save email preference. Please retry.', 'error');
        } finally {
          reflect(saved); busy(false);
        }
      });
    }
  };
})();
