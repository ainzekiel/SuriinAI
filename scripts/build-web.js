import { build } from 'esbuild';

// Preserve initialization errors for auth.js so a failed client cannot leave
// the page behind its loading overlay indefinitely.
await build({
  entryPoints: ['lib/browser-runtime.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  outfile: 'web-application/static/js/supabase-runtime.js',
  banner: { js: 'try {' },
  footer: { js: `} catch (error) {
    window.__suriinRuntimeError = 'Authentication initialization failed: ' + error.message;
    console.error('[SuriinAI Runtime]', error);
  }` }
});
