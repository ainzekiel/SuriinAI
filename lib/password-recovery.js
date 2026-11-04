/* A normal signed-in session is not a password-recovery link. */
export function bindPasswordRecovery() {
  const form = document.getElementById('recovery-form');
  if (!form) return;
  const button = form.querySelector('button');
  const message = document.getElementById('recovery-message');
  const auth = window.__suriinSupabase?.auth;
  let ready = false, saved = false;
  const invalid = 'Your recovery link is missing or expired. Request a new link from the sign-in page.';
  message.textContent = 'Checking recovery link…';
  if (!auth) { message.textContent = 'Password recovery is unavailable. Refresh to retry.'; return; }
  auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY' && session) {
      ready = true; button.disabled = false; message.textContent = 'Enter your new password.';
    } else if (!ready && event === 'INITIAL_SESSION') {
      message.textContent = invalid;
    } else if (event === 'SIGNED_OUT' && !saved) {
      ready = false; button.disabled = true; message.textContent = invalid;
    }
  });
  // Initialization processes callback tokens and surfaces expired-link errors.
  auth.getSession().then(({ error }) => {
    if (!ready) message.textContent = invalid;
    if (error) { ready = false; button.disabled = true; }
  }).catch(() => { message.textContent = invalid; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!ready || saved || button.disabled) return;
    const password = document.getElementById('new-password').value;
    if (password.length < 8) { message.textContent = 'Use at least 8 characters.'; return; }
    if (password !== document.getElementById('confirm-password').value) {
      message.textContent = 'Passwords must match.'; return;
    }
    button.disabled = true;
    try {
      const { data, error } = await auth.getSession();
      if (error || !data.session) throw new Error(invalid);
      await window.suriinSession.updatePassword(password);
      saved = true; ready = false;
      form.querySelectorAll('input').forEach(input => { input.value = ''; input.disabled = true; });
      message.textContent = 'Password saved. You can sign in with your new password.';
      try { await window.suriinSession.signOut(); }
      catch (_) { message.textContent = 'Password saved. Sign out before signing in with your new password.'; }
    } catch (error) { message.textContent = error.message || 'Could not save your password. Please retry.'; }
    finally { button.disabled = saved || !ready; }
  });
}
