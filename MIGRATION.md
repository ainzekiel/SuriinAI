# Run SuriinAI with Supabase

The Flask backend, browser pages, SEC scrapers and extension integration now use
Supabase. Browser and server operations share @supabase/supabase-js; Flask connects
to a private Node service on loopback. Firebase Admin is a development-only dependency
for scripts/migrate-firebase-to-supabase.js. See SUPABASE_REFACTOR.md for the full file list.
The newer SEC/DTI integration standardizes intelligence as `whitelist` and `blacklist`.
See **INTELLIGENCE_SETUP.md** for its upgrade SQL, source configuration and complete
task-specific file list.

## Database

- Fresh project: execute **schema.sql**, then **sql/expert-private-notes.sql** in Supabase SQL Editor. The latter keeps investigation notes in staff-only storage and installs the bounded staff notes RPC used by the review screens.
- Existing expert-review installations: apply **sql/expert-review-reason.sql**, then **sql/expert-private-notes.sql**. Existing investigation notes are preserved in private storage and removed from reporter-readable report JSON; evidence and verdicts remain unchanged.
- Project that already uses `sec_whitelist` and canonical text-ID `blacklist`: run
  **sql/intelligence-standardization.sql** once instead. For the oldest migration
  schema with `blacklists`/`sec_watchlist`, first run **sql/supabase-refactor.sql**,
  then **sql/intelligence-standardization.sql**. The first upgrade copies legacy rows into a protected archive,
  merges blacklists/sec_blacklist/sec_watchlist into **blacklist**, and removes the old
  tables transactionally. Name collisions retain both records with a source-prefixed ID.
- The unused settings and legacy notifications tables are archived before removal.
  Current settings live in users.data; current notifications use user_notifications and
  staff_notifications. Do not delete the migration archive or UID map until migration
  verification and reference reconciliation are finished.

Public whitelist/blacklist reads, admin writes, owned reports, expert review and immutable
audit logs are enforced by RLS. New profiles always start with role=user, regardless of
Auth metadata. Privileged role/suspension changes require an admin or trusted backend.
Report claiming uses a locked PostgreSQL transaction. Suspended users cannot access
private report/notification data even with an unexpired access token.

The schema also configures Realtime for reports, notifications and audit logs. The local
PostgreSQL tests exercise these policies with Supabase Auth schemas/functions stubbed;
they do not exercise your hosted Auth or Realtime service.

## Environment and startup

Use Node.js 22+ and a Python environment compatible with the existing model dependencies
(Python 3.11 is suitable for the pinned Torch release).

1. Copy .env.example to .env and set the project URL, public anon/publishable key,
   service_role key and a randomly generated SUPABASE_BRIDGE_SECRET. Public keys can use
   NEXT_PUBLIC_SUPABASE_URL/NEXT_PUBLIC_SUPABASE_ANON_KEY or SUPABASE_URL/SUPABASE_ANON_KEY.
   The server bridge needs SUPABASE_URL explicitly.
2. Keep the service_role key and bridge secret server-only. The Flask template processor
   exposes only the URL, public key and application OAuth return URL.
3. Run `npm install`, `npm run build:web`, and install web-application/requirements.txt
   in your Python environment.
4. Run `python web-application/app.py`. It starts the private Node bridge automatically
   if needed, then starts Flask. A running bridge is reused.
5. For deployments that import Flask through a WSGI server instead of launching
   app.py directly, run `npm run supabase:bridge` separately alongside the server.
6. Open http://127.0.0.1:5000/. Reload the unpacked Chrome extension after its code update.

The generated browser bundle is included. Rebuild it after changing lib/supabase.js,
lib/auth.js, lib/records.js or lib/browser-runtime.js. No Firebase CDN scripts are loaded.
The Node service binds only to 127.0.0.1 and accepts requests authenticated by the private
bridge secret. It must run alongside Flask on the same host. Trusted backend operations
use the service role, so Flask verifies caller identity/role/ownership before those writes.

## Google and password recovery

1. In Google Cloud Console, select a Web application OAuth client and add
   `https://<project-id>.supabase.co/auth/v1/callback` to **Authorized redirect URIs**.
2. Enable Google in Supabase Authentication > Providers and save the client ID/secret.
3. Configure the Supabase Site URL and allow these application URLs for development:
   `http://127.0.0.1:5000/` and `http://127.0.0.1:5000/auth/recovery`.
   Add your deployment URLs too. SUPABASE_OAUTH_REDIRECT selects the application return URL.
4. Configure Auth email delivery for confirmation and password-reset messages.

The browser initializes returned OAuth/recovery tokens through the SDK. Google login
redirects to the application; password-reset links open /auth/recovery. Email signup
supports projects with confirmation enabled. Session changes use onAuthStateChange;
profile reads are scheduled outside that callback. Refreshed access tokens are relayed
to the extension, and logout clears its stored credentials.

## Transfer existing Firebase data

Back up Firebase and pause source writes for the final traversal. Configure
GOOGLE_APPLICATION_CREDENTIALS to reference a service-account JSON outside public assets.
From the repository root:

```powershell
node --env-file=.env scripts/migrate-firebase-to-supabase.js --dry-run
node --env-file=.env scripts/migrate-firebase-to-supabase.js
```

Auth users are paged in groups of 1,000 and created through auth.admin.createUser.
Documents are upserted in batches of 50. Original document paths and payloads are retained
in firestore_documents. Known collections become application tables; unknown roots,
subcollections and unused legacy collections remain in the protected archive. The
recursive traversal also discovers children below missing parent documents.

Original IDs remain text IDs except users.id and the unified intelligence list IDs,
which are UUIDs. Intelligence originals remain in the archive and `data.legacy_id`.
firebase_uid_map
and users.firebase_uid retain the source identity. Typed owner/assignee/actor columns and
reviewer/history references use the mapped UUIDs. Original JSON owner/actor references are
preserved in the archive and overridden by typed columns when records are read.

The script can resume after interruption. It stops for unresolved user references or
account email collisions rather than silently dropping or relinking records. Reruns
upsert data; they do not propagate deleted source documents. Dry-run checks transformations
but cannot validate hosted Auth creation or database constraints. Invalid legacy risk
scores/statuses must be reviewed explicitly. Disabled users are created banned; reconcile
later changes to disabled state manually.

createUser does not transfer Firebase passwords, active sessions, MFA enrollment or
Google provider credentials. Password users need recovery. Google users authenticate
again; verify Supabase identity linking retains their mapped account UUID, especially for
unverified source emails. The source providers recorded in metadata are informational.

## Checks

```powershell
npm run test:migration
npm run test:supabase
python -m unittest discover -s tests -p test_flask_supabase.py -v
```

The Flask tests mock the remote repository and skip heavyweight ML initialization. They
check authorization, report identity, notification ownership, public-only configuration,
cursor traversal and PDF output. Hosted OAuth, Realtime delivery and model inference
require staging checks with your configured project and model assets. No live data
migration or hosted schema changes have been run by this refactor.

Interactive lists request at most 20 rows and use cursor pagination, with load-more
controls for reports, user management, logs and training data. Dashboard totals use an
RLS-aware aggregate function. Analytics, JSONL exports and cached detection datasets
explicitly traverse 20-row pages when they need complete data; they do not use an
unbounded select or a 1,000-row shortcut.

Official references: [Google OAuth](https://supabase.com/docs/guides/auth/social-login/auth-google),
[createUser](https://supabase.com/docs/reference/javascript/auth-admin-createuser),
[identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking), and
[auth events](https://supabase.com/docs/reference/javascript/auth-onauthstatechange).
