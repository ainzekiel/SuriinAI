/* A normal signed-in session is not a password-recovery link. */
export function bindPasswordRecovery() {
  const form = document.getElementById('recovery-form');
  if (!form || form.dataset?.recoveryBound) return;
  if (form.dataset) form.dataset.recoveryBound = 'true';
  const button = form.querySelector('button[type="submit"]');
  const message = document.getElementById('recovery-message');
  const auth = window.__suriinSupabase?.auth;
  let ready = false, saved = false, saving = false;
  const invalid = 'Your recovery link is missing or expired. Request a new link from the sign-in page.';
  message.textContent = 'Checking recovery link…';
  if (!auth) { message.textContent = 'Password recovery is unavailable. Refresh to retry.'; return; }
  auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY' && session) {
      if (saved || saving) return;
      ready = true; button.disabled = false; message.textContent = 'Enter your new password.';
    } else if (!ready && event === 'INITIAL_SESSION') {
      message.textContent = invalid;
    } else if (event === 'SIGNED_OUT' && !saved) {
      ready = false; button.disabled = true; message.textContent = invalid;
    }
  });
  // Initialization processes callback tokens and surfaces expired-link errors.
  auth.getSession().then(({ error }) => {
    if (!ready && !saved) message.textContent = invalid;
    if (error) { ready = false; button.disabled = true; }
  }).catch(() => { message.textContent = invalid; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!ready || saved || saving || button.disabled) return;
    const password = document.getElementById('new-password').value;
    if (password.length < 8) { message.textContent = 'Use at least 8 characters.'; return; }
    if (password !== document.getElementById('confirm-password').value) {
      message.textContent = 'Passwords must match.'; return;
    }
    button.disabled = true;
    saving = true;
    button.textContent = 'Saving password…';
    message.textContent = 'Saving your new password…';
    try {
      const { data, error } = await auth.getSession();
      if (error || !data.session) throw new Error(invalid);
      await window.suriinSession.updatePassword(password);
      saved = true; ready = false;
      form.querySelectorAll('input').forEach(input => { input.value = ''; input.disabled = true; });
      message.textContent = 'Password saved. You can sign in with your new password.';
      if (message.dataset) message.dataset.state = 'success';
      button.textContent = 'Password saved';
      try {
        await window.suriinSession.signOut();
        window.location?.replace('/login?password_reset=success');
      }
      catch (_) { message.textContent = 'Password saved. Sign out before signing in with your new password.'; }
    } catch (error) { message.textContent = error.message || 'Could not save your password. Please retry.'; }
    finally {
      saving = false;
      button.disabled = saved || !ready;
      if (!saved) button.textContent = 'Save password';
    }
  });
}
// Served as the recovery page module and shared with the browser runtime.
