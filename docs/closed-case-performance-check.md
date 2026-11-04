# Closed-case risk and loading improvements — 2026-11-01

## Changes

- Original risk used a plain Bootstrap badge, inheriting white text without a contrasting badge background. Added existing semantic badge variants with theme-token colors, wrapping, and a neutral missing-score fallback. Recorded zero remains visible; the expert verdict does not replace the original score.
- Removed continuous glow animation from these static historical risk badges.
- Closed-case initialization now binds modal/filter/tab handlers only once. Repeated auth-ready events for the same expert retain the existing subscription. Switching expert identity still reloads the data.
- Removed redundant sorting before the table's existing filter/sort pass.
- Shared record subscriptions coalesce realtime event bursts for 150 ms and serialize reads. Changes received during a request trigger one subsequent refresh. Duplicate load-more requests cannot overlap. Unsubscribing clears scheduled work and suppresses late results/errors.
- Minified and rebuilt the shared browser runtime: 802,798 → 232,726 bytes (71% smaller, uncompressed). Runtime error reporting remains intact.

## Verification

- All 26 JavaScript test files passed.
- New subscription regression tests: 20 events during the initial read produce one follow-up read, no concurrent reads; duplicate load-more and unsubscribe cleanup verified.
- Isolated Chromium, actual closed-case template/styles/scripts with synthetic records: light/dark themes at 390px and 1440px, populated legacy score, versioned snapshot with 0%, and missing score. Three auth-ready events create one subscription. No page JavaScript errors. Mobile table retains horizontal scrolling. Screenshots inspected.
- Shared assessment tests preserve original snapshot precedence and missing-data semantics.
- No real reports, accounts, notification settings, or emails changed. Browser tests stub authentication and database records; they do not establish live Supabase round-trip latency.

## Remaining performance work

Measure production p50/p95 scan and page latency before changing scanner execution or database indexes. Long case histories still use the existing bounded load-more pagination. Database events during history browsing retain the existing first-page refresh behavior. Minification reduces transferred source size, not inference time; measure ONNX inference and registry lookups separately. Use a production WSGI server and appropriate static compression when deploying.

Supabase channel behavior was checked against the [official subscribe reference](https://supabase.com/docs/reference/javascript/subscribe); no database schema, RLS policy, or SDK version changes were needed.
