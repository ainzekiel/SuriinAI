/* Runs before paint; authentication and network access are not required. */
(() => {
  'use strict';
  const key = 'suriin_theme';
  const root = document.documentElement;
  let current = 'dark';
  try { if (localStorage.getItem(key) === 'light') current = 'light'; } catch (_) { /* Private browsing. */ }

  function apply(theme, persist = false) {
    current = theme === 'light' ? 'light' : 'dark';
    root.dataset.theme = current;
    root.classList.toggle('dark-theme', current === 'dark');
    document.querySelectorAll('[data-theme-switch]').forEach(button => {
      button.setAttribute('aria-checked', String(current === 'dark'));
      button.title = `Switch to ${current === 'dark' ? 'light' : 'dark'} mode`;
      button.querySelector('[data-theme-label]').textContent = current === 'dark' ? 'Dark' : 'Light';
    });
    const checkbox = document.getElementById('theme-toggle');
    if (checkbox) checkbox.checked = current === 'dark';
    if (persist) {
      try { localStorage.setItem(key, current); } catch (_) { /* Keep the switch usable. */ }
    }
    window.dispatchEvent(new CustomEvent('suriin:themechange', { detail: { theme: current } }));
  }
  window.SuriinTheme = { set: theme => apply(theme, true), get: () => current };
  apply(current);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply(event.newValue);
  });
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'theme-switch';
    button.dataset.themeSwitch = '';
    button.setAttribute('role', 'switch');
    button.setAttribute('aria-label', 'Dark mode');
    button.innerHTML = '<span class="theme-switch__track" aria-hidden="true"></span><span data-theme-label></span>';
    button.addEventListener('click', () => apply(current === 'dark' ? 'light' : 'dark', true));
    const host = document.querySelector('[data-theme-host]') || document.querySelector('.header-user__actions, .lp-nav');
    if (host) host.prepend(button);
    else {
      const bar = document.createElement('div');
      bar.className = 'theme-toolbar';
      bar.append(button);
      document.body.prepend(bar);
    }
    const checkbox = document.getElementById('theme-toggle');
    if (checkbox) checkbox.addEventListener('change', () => apply(checkbox.checked ? 'dark' : 'light', true));
    apply(current);
  }, { once: true });
})();
