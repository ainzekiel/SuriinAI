# Cleanup and regression review — 31 October 2026

## Changes

- Removed unused `web-application/static/js/dashboard.js.tail`, a comment-only
  fragment with no runtime references, and obsolete `firebase-debug.log`.
- Ignored tmp/ and log files so local test output and debugging artifacts are not
  accidentally added to source control. Existing temporary work was preserved.
- Removed 28 unused imports from app.py, including obsolete mail MIME helpers,
  PDF layout imports, concurrency imports and unused watchlist helpers.
- Removed 14 unreferenced UI functions: dashboard's old AI/expert badge builders,
  score/risk-bar helpers, three date formatters, report hash generator, hideToast,
  and obsolete risk-factor modal handlers; audit-log PDF style injection;
  expert-dashboard capitalizePlatform; resolved-page risk-factor title builder.
- Standardized expert navigation to “Expert Portal” and account role text to
  “Expert.” Kept “Expert verdict,” “Automated assessment,” and “Original automated
  assessment” distinct because they describe different information.
- Fixed dashboard feedback silently disappearing: showToast referenced an absent
  element. It now appends individual accessible messages to toast-container and
  removes each after its own timeout.

## Deliberately preserved

Database field names, persisted status/verdict values, API paths, form IDs,
extension message names, auth bindings and migration contracts were not renamed.
Compatibility scraper entry points, migration tooling, SQL scripts, model assets,
historical documentation and credentials were not removed merely because they
are not referenced by a page. Generated supabase-runtime.js remains required.
Unrelated existing checkout changes were preserved; nothing was staged or committed.

## Verification

- 120 Python tests passed after import cleanup.
- 118 existing JavaScript tests passed after dead-function removal, plus one new
  dashboard-feedback regression test (119 total).
- Literal static asset references in all Flask templates resolve to existing files.
- Isolated browser checks cover user/expert/admin theme switches, signup consent,
  help/privacy responsive layout, and active/resolved report modals in light/dark
  at 320px and 1440px. Authentication is mocked; no real signup or mail is used.
- Real application mail remains suppressed.

This is verified cleanup, not a guarantee that every remaining function is live
or every possible workflow is bug-free. Live OAuth, actual email delivery,
production hosting, real account deletion, scraper network runs and every Chrome
conversation layout were not exercised. See project-audit.md for deployment work
that still needs completion.
