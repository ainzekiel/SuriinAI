import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';

function fixture(file, saved, blocked = false) {
  const handlers = {}, attrs = {}, storage = new Map(saved ? [['suriin_theme', saved]] : []);
  const checkbox = { checked: false, addEventListener(type, fn) { handlers['checkbox:' + type] = fn; } };
  const label = { textContent: '' };
  let button;
  const root = { dataset: {}, classList: { toggle() {} } };
  const document = {
    documentElement: root,
    body: { prepend() {} },
    querySelectorAll: () => button ? [button] : [],
    querySelector: selector => selector === '[data-theme-switch]' ? button : null,
    getElementById: () => checkbox,
    addEventListener: (type, fn) => { handlers[type] = fn; },
    createElement(tag) {
      const element = { dataset: {}, append() {}, setAttribute(k, v) { attrs[k] = v; }, querySelector: () => label, addEventListener(type, fn) { handlers[tag + ':' + type] = fn; } };
      if (tag === 'button') button = element;
      return element;
    },
  };
  const window = { addEventListener: (type, fn) => { handlers[type] = fn; }, dispatchEvent() {} };
  const chrome = { runtime: {}, storage: {
    local: { get(key, fn) { handlers.chromeGet = fn; }, set(value, callback) { handlers.savedChrome = value; callback(); } },
    onChanged: { addListener(fn) { handlers.chromeChange = fn; } },
  } };
  vm.runInNewContext(readFileSync(file, 'utf8'), {
    document, window, chrome, CustomEvent: class {},
    localStorage: { getItem: key => { if (blocked) throw Error('blocked'); return storage.get(key); }, setItem: (key, value) => { if (blocked) throw Error('blocked'); storage.set(key, value); } },
  });
  return { root, handlers, attrs, checkbox, storage, window, label };
}

test('web starts dark, switches with keyboard-compatible button, and persists', () => {
  const f = fixture('web-application/static/js/theme.js');
  assert.equal(f.root.dataset.theme, 'dark');
  f.handlers.DOMContentLoaded();
  assert.equal(f.attrs['aria-checked'], 'true');
  f.handlers['button:click']();
  assert.equal(f.root.dataset.theme, 'light');
  assert.equal(f.storage.get('suriin_theme'), 'light');
  assert.equal(f.checkbox.checked, false);
  f.checkbox.checked = true; f.handlers['checkbox:change']();
  assert.equal(f.attrs['aria-checked'], 'true');
});
test('web restores saved theme, responds to other tabs, and tolerates blocked storage', () => {
  const f = fixture('web-application/static/js/theme.js', 'light');
  assert.equal(f.root.dataset.theme, 'light');
  f.handlers.storage({ key: 'suriin_theme', newValue: 'dark' });
  assert.equal(f.root.dataset.theme, 'dark');
  const privateMode = fixture('web-application/static/js/theme.js', null, true);
  privateMode.handlers.DOMContentLoaded(); privateMode.handlers['button:click']();
  assert.equal(privateMode.root.dataset.theme, 'light');
});
test('extension restores storage and shares changes with embedded popups', () => {
  const f = fixture('chrome-extension/theme.js'); f.handlers.DOMContentLoaded();
  f.handlers.chromeGet({ suriin_theme: 'light' });
  assert.equal(f.root.dataset.theme, 'light');
  f.handlers.chromeChange({ suriin_theme: { newValue: 'dark' } }, 'local');
  assert.equal(f.attrs['aria-checked'], 'true');
  f.handlers['button:click']();
  assert.equal(f.handlers.savedChrome.suriin_theme, 'light');
});
test('late extension storage read cannot undo an explicit switch', () => {
  const f = fixture('chrome-extension/theme.js'); f.handlers.DOMContentLoaded();
  f.handlers['button:click'](); f.handlers.chromeGet({ suriin_theme: 'dark' });
  assert.equal(f.root.dataset.theme, 'light');
});
test('every full web template initializes theme before styles and includes its palette', () => {
  for (const file of readdirSync('web-application/templates').filter(file => file.endsWith('.html'))) {
    const html = readFileSync('web-application/templates/' + file, 'utf8');
    if (!html.includes('<head>')) continue;
    assert.ok(html.indexOf('/static/js/theme.js') < html.indexOf('rel="stylesheet"'), file);
    assert.ok(html.includes('/static/css/theme.css'), file);
  }
});
