/* The public home page is also the existing Supabase redirect URL.
 * Hand callbacks to the account page, where the SDK consumes the session.
 * Keep credentials in the fragment; never send them to the Flask server.
 */
(() => {
  'use strict';
  const hash = new URLSearchParams(window.location.hash.slice(1));
  const query = new URLSearchParams(window.location.search);
  const callbackKeys = ['access_token', 'refresh_token', 'error', 'error_code', 'error_description'];
  const isCallback = callbackKeys.some(key => hash.has(key)) ||
    query.has('code') || query.has('error') || query.has('error_code');
  if (!isCallback) return;

  const destination = hash.get('type') === 'recovery' || query.get('type') === 'recovery'
    ? '/auth/recovery' : '/login';
  window.location.replace(destination + window.location.search + window.location.hash);
})();
