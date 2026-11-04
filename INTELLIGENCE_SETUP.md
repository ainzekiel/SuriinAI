# SEC / DTI intelligence integration

## Enable the update

1. For an existing SuriinAI database that used `sec_whitelist` and the text-ID
   `blacklist`, run **sql/intelligence-standardization.sql** once in Supabase SQL
   Editor. For a fresh project, run **schema.sql** once instead. Do not run both.
   The upgrade archives original rows, then consolidates domain and domainless
   duplicates. Original IDs are kept in the archive and `data.legacy_id`; live list
   IDs become UUIDs as requested. The upgrade is transactional, but is not a
   repeatable seed script.
2. Install the declared requirements in the Python environment used to launch Flask:
   `python -m pip install -r web-application/requirements.txt`.
3. Restart Flask. A direct `python web-application/app.py` launch now starts the
   private Node bridge if it is stopped. For WSGI deployments, run
   `npm run supabase:bridge` as a separate service.
   The rebuilt browser bundle is included; use `npm run build:web` after editing it.
4. Open Admin Intelligence, select **Whitelist** or **Blacklist**, and filter by
   source. Click **Update Lists / Scrape Now** to collect the official sources.
   A compact status shows whether coverage is complete. **View update summary**
   stays collapsed and shows source counts and readable coverage notes. Raw URLs
   and technical errors remain in server-side job results/logs, not the dashboard.

Only the public key belongs in browser configuration. `SUPABASE_URL` must be the
project base URL, such as `https://<project-id>.supabase.co`, without `/rest/v1/`.
The Node bridge retains the server key and private bridge secret. Actual `.env`
credentials have not been modified. The example environment file now uses placeholders.

## Schema and deduplication

`whitelist` and `blacklist` have the requested UUID IDs, typed source constraints,
indexed lowercase domains, metadata fields and timestamps. A JSON `data` column
also retains original payloads and evidence URLs. Domain is unique per table;
the atomic `upsert_intelligence` RPC uses `ON CONFLICT(domain) DO UPDATE` when a
domain exists. Domainless entities are unique by source and case-insensitive name.
Reruns preserve IDs and original `created_at`, and update `updated_at`.

When two agencies identify the same domain, the table contains one domain row:
the latest import supplies the source and current fields. A single `source` field
does not model simultaneous multiple-agency verification. A domain can appear in
both tables; the detection API gives blacklist matches precedence.

All list reads are public at the SQL layer. Writes require an active admin under
RLS or the private service-role bridge. Scraper writes use the JS SDK through the
bridge, not a separate direct Python database connection. Collection jobs do not
remove entries absent from a later source page. Source registration/verification
evidence is not a guarantee of current license validity or business safety.

## Collection behavior and source limits

The SEC collector discovers public lending/financing lists, table-based PDFs,
capital-market institutions and advisory pages. The official eRAMP institutional
table is supported; its personal-professional table is excluded. The official
DTI collector supports business-name/Trustmark tables with merchant URLs,
registration numbers, and public consumer warnings.

Each collection is bounded (20 pages by default, maximum 100 from the API), uses
timeouts, rate spacing, redirect validation and a 12 MB response cap. Override
source URLs with comma-separated **official HTTPS URLs** in the following variables:

- `SEC_WHITELIST_URLS`: lending and recorded-platform list pages/PDFs.
- `SEC_FINANCING_URLS`: financing list pages/PDFs.
- `SEC_CAPITAL_MARKET_URLS`: capital-market institution lists.
- `SEC_BLACKLIST_URLS`: advisory listing/detail pages or structured advisory PDFs.
- `DTI_WHITELIST_URLS`: public Trustmark/business-name records or table-based exports.
- `DTI_BLACKLIST_URLS`: public consumer advisory listing/detail pages or PDFs.
- `DTI_BUSINESS_NAMES`: optional semicolon-separated exact registered names for
  BNRS verification. The collector requests only these explicit names with
  `criteria=exact`; it never performs random name enumeration. Verification pages
  that require CAPTCHA or do not expose records are reported as notices.

SEC page requests can return HTTP 403; the collector reports this and keeps
existing data. For the main advisory page it also collects the accessible official
SEC appointment-site archive, retaining publication dates and identifying records
as historical advisories in the dashboard. This does not establish current status.
Whitelist and blacklist pages alternate so registry pagination cannot consume the
entire shared page budget. The DTI parser selects the article's main title rather
than its category header; general enforcement alerts remain consumer warnings.
The DTI public Online Business Database is a search interface and
did not expose merchant rows to the read-only verification run. This integration
does not enumerate private BNRS records, bypass CAPTCHA, or claim complete DTI
registry coverage. Configure published official record pages/exports when available.
Scanned PDFs require OCR and are reported as having no structured records.

Missing entity domains remain NULL. Warning text is never used to infer a
business domain. General or impersonation warnings are stored as domainless
consumer-warning records for the admin view and excluded from automatic entity
matching. Structured tables can identify specific subjects and domains. Records
with a clear advisory-against subject or a company-heading SEC enforcement notice
can identify an entity without supplying an unverified domain. Impersonation
warnings remain consumer-warning records.
Records
with explicitly expired/revoked/suspended/pending/inactive status are skipped by
the whitelist parser. No domain is guessed from an entity name.

Official references: [SEC eRAMP](https://eramp.sec.gov.ph/capital-market-participants),
[SEC advisories](https://www.sec.gov.ph/investors-education-and-information/advisories),
[DTI Online Business Database](https://trustmark.dti.gov.ph/obd), and
[DTI Trustmark](https://trustmark.dti.gov.ph/faqs). [BNRS search](https://bnrs.dti.gov.ph/search)
allows exact-name verification and prohibits random searches.

## APIs and scheduled execution

All API requests below need an admin Bearer token. Non-admin callers are rejected.

- `GET /api/v1/admin/whitelist?source=SEC&cursor=<uuid>`
- `GET /api/v1/admin/blacklist?source=DTI&cursor=<uuid>`
- `POST /api/v1/admin/scrapers/run`, JSON body:
  `{"sources":["SEC","DTI"],"max_pages":20}`. Returns 202 and a job ID.
- `GET /api/v1/admin/scrapers/status`: latest job and per-source results.

List responses contain `records` and `pagination.has_more/next_cursor`. Every
database page is limited to 20, ordered by UUID ID. Filter changes reset the cursor.
An exactly full final page may lead to one empty final request. BSP is a whitelist
source only under the requested constraints: its blacklist filter returns an
empty list. BSP/GOV/COMMUNITY/REPORTS are supported table sources, but this task
provides only SEC and DTI collectors.

The web trigger runs a real background job, rejects concurrent triggers within
the same Flask process, logs results and polls status in the dashboard. Its latest
job state is in memory: use one Flask worker for this on-demand runner. For
multi-worker coordination or durable job state, use an external job queue. Avoid
overlapping web and scheduled runs; SQL upserts remain atomic if overlap occurs.

For cron or Windows Task Scheduler, start from `web-application` with the private
Node bridge running, and execute:

```text
python -m scrapers.runner --sources SEC DTI --max-pages 100
```

The CLI returns a nonzero exit code for failed or partial collection, so schedulers
can report missing coverage. A page cap sets `truncated=true`; inspect that flag
before treating the result as complete. No recurring schedule has been created.

## Verification and complete change list

Offline checks cover source parsing, normalization, admin authorization, job
validation, stable 20-row cursor pages, SQL execution/RLS and atomic rerun behavior.
The latest blacklist fix passed 20 focused checks: fourteen intelligence parser/API
checks and six Supabase/schema checks. Earlier migration and Flask regressions also
passed. A read-only live check parsed 77 official SEC archive advisories and two
DTI warning articles, without writing to Supabase.
The live parser check used a no-op writer and performed no Supabase writes.
No hosted schema upgrade or authenticated dashboard session was executed.

After updating scraper code, restart Flask, refresh Admin Intelligence and click
**Update Lists / Scrape Now** again. Existing environment overrides that specify
only the SEC main advisory page still activate the official archive fallback when
that page returns 403. Blocked current sources can keep the overall status partial
even when archive advisories have been successfully imported.

```text
npm run test:supabase
npm run test:migration
python -m unittest discover -s tests -p test_intelligence.py -v
```

Modified files:

- `.env.example` — sanitized credentials and configurable official source placeholders.
- `MIGRATION.md` — points existing installations to the correct intelligence upgrade sequence.
- `schema.sql` — incorporates the unified schema upgrade for fresh projects.
- `lib/records.js` — canonical table names, typed columns and legacy presentation aliases.
- `scripts/supabase-bridge.js` — atomic intelligence upserts through the JS SDK.
- `web-application/supabase_store.py` — distinguishes bridge outages from invalid sessions.
- `scripts/migrate-firebase-to-supabase.js` — maps legacy intelligence to the canonical RPC.
- `web-application/app.py` — registers APIs, protects v1 admin routes, normalizes detection lookups and replaces the placeholder sync trigger.
- `web-application/requirements.txt` — declares PDF table extraction dependency.
- `web-application/sec_scraper.py` — compatibility entry point for official SEC collection.
- `web-application/sec_whitelist_scraper.py` — compatibility entry point for official SEC collection.
- `web-application/sec_utils.py` — new cache version and consumer-warning exclusions.
- `web-application/static/js/admin-intelligence.js` — retains corpus tools; removes obsolete SEC-only list/cache code.
- `web-application/static/js/supabase-runtime.js` — rebuilt canonical-table browser bundle.
- `web-application/templates/admin-intelligence.html` — unified tabs, filters, badges and scraper controls.
- `tests/supabase.test.js` — canonical schema/RPC/RLS tests.
- `tests/test_flask_supabase.py` — v1 admin authorization and rendered dashboard controls.

New files:

- `sql/intelligence-standardization.sql` — transactional existing-project upgrade.
- `web-application/intelligence_api.py` — list, trigger and status endpoints.
- `web-application/bridge_runtime.py` — automatic private bridge startup for direct Flask launches.
- `web-application/static/favicon.svg` — browser icon served by the favicon route.
- `web-application/scrapers/__init__.py` — collector package.
- `web-application/scrapers/common.py` — normalized parsing, safe fetching and bridge writes.
- `web-application/scrapers/sec_scraper.py` — SEC collector.
- `web-application/scrapers/dti_scraper.py` — DTI collector.
- `web-application/scrapers/runner.py` — scheduler-friendly CLI.
- `web-application/static/js/intelligence-lists.js` — source filters, cursor navigation and job UI.
- `tests/test_intelligence.py` — parsing and API regression checks.
- `INTELLIGENCE_SETUP.md` — this setup guide and full task-specific file inventory.
