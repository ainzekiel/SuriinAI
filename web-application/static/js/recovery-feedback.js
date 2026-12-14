(() => {
  document.title = 'Reset password | Suriin AI';
  const form = document.getElementById('recovery-form');
  const password = document.getElementById('new-password');
  const confirm = document.getElementById('confirm-password');
  const rating = document.getElementById('reset-rating');
  const bar = form.querySelector('.reset-track span');
  const match = document.getElementById('reset-match');
  const message = document.getElementById('recovery-message');
  const save = form.querySelector('button[type="submit"]');

  // Older runtime bundles bind the first button as Save. Add the eyes after binding.
  for (const input of [password, confirm]) {
    const button = document.getElementById('reset-eye').content.firstElementChild.cloneNode(true);
    const name = input.labels[0].textContent.toLowerCase();
    button.setAttribute('aria-controls', input.id);
    button.setAttribute('aria-label', 'Show ' + name);
    button.addEventListener('click', () => {
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      button.setAttribute('aria-label', (reveal ? 'Hide ' : 'Show ') + name);
      button.querySelector('.reset-slash').setAttribute('visibility', reveal ? 'visible' : 'hidden');
    });
    input.parentElement.append(button);
  }

  function updateFeedback() {
    const value = password.value;
    const variety = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter(rule => rule.test(value)).length;
    let score = 0;
    if (value) {
      score = 1;
      if (value.length >= 8 && new Set(value).size >= 5) {
        score = 2;
        if (value.length >= 12 && variety >= 2) score = 3;
        if (value.length >= 16 && variety >= 3) score = 4;
      }
    }
    bar.style.width = (score * 25) + '%';
    bar.style.backgroundColor = ['transparent', '#f87171', '#edaa43', '#8981ff', '#29bd91'][score];
    rating.textContent = ['Password strength', 'Weak', 'Fair', 'Good', 'Strong'][score];
    const mismatch = confirm.value && value !== confirm.value;
    confirm.setCustomValidity(mismatch ? 'Passwords must match.' : '');
    match.textContent = confirm.value ? (mismatch ? 'Passwords do not match yet.' : 'Passwords match.') : '';
  }
  form.addEventListener('input', updateFeedback);
  updateFeedback();

  const observer = new MutationObserver(() => {
    if (password.disabled && confirm.disabled) {
      form.dataset.saved = 'true';
      message.tabIndex = -1;
      message.focus();
      observer.disconnect();
    } else if (!save.disabled) {
      save.textContent = 'Save password';
    }
  });
  observer.observe(form, {subtree: true, attributes: true, attributeFilter: ['disabled']});
  // Rebuilt runtimes already handle saving and navigation in bindPasswordRecovery.
  if (form.dataset.recoveryBound) return;
  form.addEventListener('submit', () => {
    if (save.disabled && !password.disabled) save.textContent = 'Saving password…';
  });
  window.__suriinSupabase?.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT' && password.disabled && confirm.disabled) {
      window.location.replace('/login?password_reset=success');
    }
  });
})();
