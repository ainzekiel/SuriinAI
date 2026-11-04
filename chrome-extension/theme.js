/* Extension preference is shared by popup and embedded popup instances. */
(() => {
  'use strict';
  const key = 'suriin_theme';
  let current = 'dark';
  let revision = 0;
  try { if (localStorage.getItem(key) === 'light') current = 'light'; } catch (_) {}
  function apply(theme) {
    current = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = current;
    try { localStorage.setItem(key, current); } catch (_) {}
    const button = document.querySelector('[data-theme-switch]');
    if (button) {
      button.setAttribute('aria-checked', String(current === 'dark'));
      button.title = `Switch to ${current === 'dark' ? 'light' : 'dark'} mode`;
      button.querySelector('[data-theme-label]').textContent = current === 'dark' ? 'Dark' : 'Light';
    }
  }
  apply(current);
  if (globalThis.chrome?.storage?.local) {
    chrome.storage.local.get(key, saved => {
      if (!chrome.runtime.lastError && revision === 0 && saved[key]) apply(saved[key]);
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[key]) { revision++; apply(changes[key].newValue); }
    });
  }
  document.addEventListener('DOMContentLoaded', () => {
    const bar = document.createElement('div');
    bar.className = 'theme-toolbar';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'theme-switch';
    button.dataset.themeSwitch = '';
    button.setAttribute('role', 'switch');
    button.setAttribute('aria-label', 'Dark mode');
    button.innerHTML = '<span class="theme-switch__track" aria-hidden="true"></span><span data-theme-label></span>';
    button.addEventListener('click', () => {
      revision++;
      apply(current === 'dark' ? 'light' : 'dark');
      if (globalThis.chrome?.storage?.local) chrome.storage.local.set({ [key]: current }, () => { void chrome.runtime.lastError; });
    });
    const actions = document.querySelector('#main-state .header-actions');
    const mainHeader = document.querySelector('#main-state .header');
    window.suriinPlaceThemeControl = view => {
      // Admins use a separate home view, but need the same notification controls.
      if (actions && mainHeader) {
        const homeHeader = view?.id === 'view-admin-diagnostics' ? view.querySelector('.header') : mainHeader;
        homeHeader?.append(actions);
      }
      const host = view?.querySelector('.header-actions') || view?.querySelector('.header');
      if (host) { host.append(button); bar.remove(); }
      else { bar.append(button); document.body.prepend(bar); }
    };
    window.suriinPlaceThemeControl(document.querySelector('.view:not(.hidden)'));
    apply(current);
  }, { once: true });
})();
