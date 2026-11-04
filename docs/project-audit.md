# Project review — 31 October 2026

## Fixed in this review

- Expert verdicts reuse the existing pending and verdict badge classes rather
  than a separate palette and border style.
- Shared account-name, email, and avatar rendering uses DOM text/attributes,
  removing HTML interpolation of profile values. Three expert templates received
  the same email-rendering correction.
- Invalid mail-suppression values keep mail disabled. Public email-link URLs
  reject unexpected paths and malformed ports.
- Removed test-only dependency path overrides that masked the missing PDF parser.
  Installed the already-declared pdfplumber dependency into the project .venv.
- Direct app.py startup defaults to loopback with debugging off; deliberate
  development overrides use FLASK_HOST and FLASK_DEBUG.

## Checks and limits

120 Python tests passed; 118 JavaScript tests across 22 suites passed. Relevant
JavaScript suites were rerun after edits. Python dependency consistency passed.
Isolated report-modal browser checks passed at 320/1440px in both themes. No real
emails, account creation, or report mutations were performed. These checks are
not a complete security audit or a production deployment test; hosted provider
configuration and every live browser flow were not exercised.

## Add before public deployment

1. Configure the real HTTPS domain and authentication redirects. Replace the
   extension's hardcoded localhost API addresses and matching host permissions
   through a single build configuration. Keep development and production separate.
2. Add request size limits and rate limiting at the application or reverse proxy,
   especially for public scan endpoints. Existing field checks do not limit the
   complete request before parsing or protect model capacity from repeated calls.
3. Add a durable per-recipient email outbox and retries, with preference rechecks,
   if reliable email delivery is required. Current failures are best-effort logs.
4. Finalize privacy operator/contact details, retention and deletion behavior,
   including evidence and training-corpus records. Account detachment is not full
   erasure of personal information embedded in text or images.
5. Add server-enforced, versioned consent records across password and OAuth
   signup. Current UI acknowledgement and password-signup metadata are not a
   server-side enforcement boundary or a complete OAuth consent audit trail.
6. Add a production process configuration for Flask and the private bridge,
   health monitoring, backups and a restore test. Keep the development debugger off.
7. Put the full test suites in CI with a reproducible Python environment and
   dependency/security review. The requirements currently mix fixed and ranged
   versions; passing pip check does not establish absence of vulnerabilities.

## Remove or consolidate

- Exclude local logs, QA screenshots and temporary files under tmp/ from release
  packaging after reviewing them; do not bulk-delete unrelated working files.
- Review unused model directories and dashboard.js.tail before removing them;
  the active model is xlmr_int8_linear_v2_retuned_deploy.
- Consolidate duplicated expert-header and account rendering into shared code.
- Remove migration-only Firebase tooling from production runtime packaging;
  preserve it separately while migration verification still needs it.
- Avoid adding another badge/theme implementation or repeated assessment cards;
  retain the shared badge tokens and the existing original-check disclosure.

MAIL_SUPPRESS_SEND remains true. The public domain remains unset until deployment.
