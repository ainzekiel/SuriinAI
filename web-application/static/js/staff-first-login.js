const firstLoginForm = document.getElementById('login-form');
let useNormalSignIn = false;
firstLoginForm.addEventListener('submit', async event => {
  if (useNormalSignIn) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const button = document.getElementById('login-btn');
  if (button.disabled) return;
  button.disabled = true;
  let staffServiceError = '';
  try {
    const response = await fetch('/auth/staff-first-login', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        email: document.getElementById('login-email').value,
        password: document.getElementById('login-password').value
      })
    });
    if (response.ok) {
      location.replace('/auth/activate-expert');
      return;
    }
    if (response.status === 403 || response.status === 410) {
      const box = document.getElementById('login-error');
      box.textContent = (await response.json()).error;
      box.classList.add('visible');
      button.disabled = false;
      return;
    }
    if (response.status !== 404) {
      const result = await response.json();
      staffServiceError = result.error || 'Staff sign-in is temporarily unavailable.';
    }
  } catch {
    staffServiceError = 'Unable to reach staff sign-in. Check your connection and try again.';
  }
  button.disabled = false;
  if (staffServiceError && new URLSearchParams(location.search).get('staff') === '1') {
    const box = document.getElementById('login-error');
    box.textContent = staffServiceError;
    box.classList.add('visible');
    return;
  }
  useNormalSignIn = true;
  try { firstLoginForm.requestSubmit(); }
  finally { useNormalSignIn = false; }
}, true);
