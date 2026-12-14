/* Shared accessible navigation; existing role-specific form handlers remain in charge. */
(() => {
  const tabs = [...document.querySelectorAll('.settings-tabs [role="tab"]')];
  function select(tab) {
    for (const item of tabs) {
      const active = item === tab;
      item.setAttribute('aria-selected', String(active));
      item.tabIndex = active ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).hidden = !active;
    }
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', event => {
      const next = { ArrowRight:(index + 1) % tabs.length, ArrowLeft:(index + tabs.length - 1) % tabs.length, Home:0, End:tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault(); select(tabs[next]); tabs[next].focus();
    });
  });
  const theme = document.getElementById('theme-toggle');
  if (theme) {
    const status = document.createElement('p');
    status.className = 'settings-save-status'; status.setAttribute('role', 'status');
    theme.closest('.content-card').append(status);
    let timer;
    theme.addEventListener('change', () => setTimeout(() => {
      clearTimeout(timer);
      try {
        status.textContent = localStorage.getItem('suriin_theme') === (theme.checked ? 'dark' : 'light') ? 'Saved' : 'Applied for this visit';
      } catch (_) { status.textContent = 'Applied for this visit'; }
      timer = setTimeout(() => { status.textContent = ''; }, 2500);
    }, 0));
  }
})();
