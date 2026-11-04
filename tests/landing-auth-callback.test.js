import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../web-application/static/js/landing-auth-callback.js', import.meta.url), 'utf8');
function redirect(search = '', hash = '') {
  const destinations = [];
  runInNewContext(source, {
    URLSearchParams,
    window: { location: { search, hash, replace: value => destinations.push(value) } }
  });
  return destinations;
}

test('ordinary landing visits and section links stay on the landing page', () => {
  for (const hash of ['', '#features', '#how-it-works', '#questions']) {
    assert.deepEqual(redirect('?utm_source=test', hash), []);
  }
});

test('implicit OAuth callback reaches the SDK with tokens still in the fragment', () => {
  const fragment = '#access_token=dummy&refresh_token=dummy-refresh&token_type=bearer';
  assert.deepEqual(redirect('', fragment), ['/login' + fragment]);
});

test('PKCE callbacks preserve their code and query context', () => {
  assert.deepEqual(redirect('?code=dummy-code&extension=true'), ['/login?code=dummy-code&extension=true']);
});

test('provider errors reach the authentication page', () => {
  assert.deepEqual(redirect('', '#error=access_denied&error_description=Cancelled'), [
    '/login#error=access_denied&error_description=Cancelled'
  ]);
  assert.deepEqual(redirect('?error=access_denied'), ['/login?error=access_denied']);
});

test('recovery callbacks use the dedicated recovery page', () => {
  const fragment = '#access_token=dummy&type=recovery';
  assert.deepEqual(redirect('', fragment), ['/auth/recovery' + fragment]);
});

test('callback cannot select an external redirect target', () => {
  const query = '?code=dummy&next=https://example.invalid';
  assert.deepEqual(redirect(query), ['/login' + query]);
});

test('landing loads callback handoff before styles and external resources', () => {
  const html = readFileSync(new URL('../web-application/templates/landing.html', import.meta.url), 'utf8');
  assert.ok(html.indexOf('/static/js/landing-auth-callback.js') < html.indexOf('rel="stylesheet"'));
});
