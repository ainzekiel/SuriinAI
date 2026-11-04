# Supabase refactor and complete file inventory

The application now uses Supabase Auth and PostgreSQL through the JavaScript SDK.
Flask and the SEC jobs access a private, authenticated Node bridge. Browser pages
share one public client. Google login, email authentication, recovery, report review,
notifications, intelligence checks, analytics and exports use the new storage layer.

The canonical advisory table is `blacklist`. Upgrade SQL archives legacy records,
merges duplicate-purpose tables and removes them. Public intelligence reads, protected
admin writes, owned reports, expert claims and suspended-account restrictions use RLS.
Interactive queries fetch at most 20 records with stable cursors; complete analytics
and exports explicitly traverse those pages. See [MIGRATION.md](MIGRATION.md) for setup.

## Shared configuration, schema and tooling

| File | Change |
| --- | --- |
| `.env.example` | Public/server Supabase settings and private bridge configuration. |
| `.gitignore` | Ignore credentials, dependencies and Python/test artifacts. |
| `package.json` | Supabase runtime dependency, migration-only Firebase Admin development dependency, build/start/test commands. |
| `package-lock.json` | Updated dependency lock. |
| `schema.sql` | Complete fresh-project schema, RLS, indexes, triggers, RPCs and consolidation. |
| `sql/supabase-refactor.sql` | Transactional upgrade for the earlier migration schema. |
| `lib/supabase.js` | Single public Supabase client. |
| `lib/auth.js` | Google OAuth, logout and current-user helpers. |
| `lib/records.js` | Legacy field mapping and bounded compound-cursor queries. |
| `lib/browser-runtime.js` | Native Auth session handling, database access and Realtime subscriptions. |
| `scripts/supabase-bridge.js` | Private SDK-backed server service, token validation and privileged operations. |
| `scripts/build-web.js` | Bundle generation with initialization-error reporting. |
| `scripts/migrate-firebase-to-supabase.js` | Auth/document migration, UUID reference mapping and canonical blacklist routing. |
| `tests/migration.test.js` | Migration preservation and mapping checks. |
| `tests/supabase.test.js` | Source audit, cursor checks and executable PostgreSQL/RLS checks. |
| `tests/test_flask_supabase.py` | Flask authorization, repository paging, templates and evidence PDF checks. |
| `MIGRATION.md` | Database, environment, OAuth, migration, startup and verification instructions. |
| `SUPABASE_REFACTOR.md` | This change inventory. |

## Backend

| File | Change |
| --- | --- |
| `web-application/app.py` | Supabase repository calls, verified request identity and roles, canonical intelligence endpoints, notification ownership, recovery and expert provisioning. |
| `web-application/supabase_store.py` | Python repository adapter to the private Node service. |
| `web-application/lib/supabase.js` | Re-export the shared client. |
| `web-application/requirements.txt` | Remove Firebase Admin and declare supporting Python dependencies. |
| `web-application/sec_api.py` | SEC API reads through the repository. |
| `web-application/sec_utils.py` | Bounded canonical intelligence cache queries. |
| `web-application/sec_scraper.py` | Persist advisories to canonical blacklist. |
| `web-application/sec_whitelist_scraper.py` | Persist whitelist entries and normalized hostnames. |

## Browser scripts

Every file below replaces Firebase access with the shared Supabase runtime while
retaining its page behavior. Administrative, expert and user lists use bounded
queries; analytics/export paths explicitly traverse cursors when completeness is needed.

- `web-application/static/js/admin-analytics.js`
- `web-application/static/js/admin-audit-logs.js`
- `web-application/static/js/admin-dashboard.js`
- `web-application/static/js/admin-intelligence.js`
- `web-application/static/js/admin-settings.js`
- `web-application/static/js/admin-users.js`
- `web-application/static/js/audit-logger.js`
- `web-application/static/js/auth.js`
- `web-application/static/js/dashboard.js`
- `web-application/static/js/expert-analytics.js`
- `web-application/static/js/expert-dashboard.js`
- `web-application/static/js/expert-resolved.js`
- `web-application/static/js/expert-settings.js`
- `web-application/static/js/notification-bell.js`
- `web-application/static/js/settings.js`
- `web-application/static/js/supabase-runtime.js` — generated browser bundle.

## Templates

These pages remove Firebase CDN initialization and load public Supabase configuration
and the shared bundle. Inline authentication/logout code and storage descriptions
were updated where present.

- `web-application/templates/admin-analytics.html`
- `web-application/templates/admin-audit-logs.html`
- `web-application/templates/admin-dashboard.html`
- `web-application/templates/admin-intelligence.html`
- `web-application/templates/admin-settings.html`
- `web-application/templates/admin-users.html`
- `web-application/templates/expert-analytics.html`
- `web-application/templates/expert-dashboard.html`
- `web-application/templates/expert-resolved.html`
- `web-application/templates/expert-settings.html`
- `web-application/templates/help.html`
- `web-application/templates/index.html`
- `web-application/templates/partials/privacy-content.html`
- `web-application/templates/privacy.html`
- `web-application/templates/scam-awareness.html`
- `web-application/templates/settings.html`
- `web-application/templates/user-dashboard.html`
- `web-application/templates/password-recovery.html` — new recovery form.

## Chrome extension

| File | Change |
| --- | --- |
| `chrome-extension/background.js` | Authenticated notification updates and paginated blacklist cache through Flask. |
| `chrome-extension/content.js` | Relay Supabase session tokens and clear credentials on logout. |
| `chrome-extension/popup.js` | Updated authentication integration wording. |
| `chrome-extension/popup.html` | Updated backend/auth wording. |

## Deleted obsolete files

- `.firebaserc`
- `firebase.json`
- `firestore.rules`
- `firestore.indexes.json`
- `web-application/static/js/auth-new.js`

Existing unrelated changes to extension manifest/styles, application styles and model
assets were preserved. The unused pre-existing `dashboard.js.tail` fragment is not
part of the runtime or this implementation. Actual secrets were not changed.

## Verification and deployment limits

All 19 tests passed: seven migration checks, four Supabase/source/schema checks and
eight Flask checks. The browser bundle builds, Python sources parse and the application
source audit found no Firebase/Firestore imports or SDK calls outside the migration
script. Production npm dependencies have no reported vulnerabilities in the audit run.

The PostgreSQL checks run locally with stubbed Supabase Auth functions. Flask tests
mock remote database access and skip heavyweight ML initialization. Hosted Google OAuth,
Realtime delivery, model inference and live data migration require staging verification.
No hosted schema or production data changes were executed. Imported Firebase passwords,
sessions and provider credentials do not transfer through `auth.admin.createUser`;
the setup guide explains password recovery and Google account linking checks.
