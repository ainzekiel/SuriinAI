# Suriin AI

Suriin AI helps people check suspicious messages in English, Filipino and Cebuano before sending money or sharing information. A Chrome extension analyzes selected text or a conversation. The web application lets users submit evidence, follow an expert review and download the outcome. A risk score is a warning, not proof of fraud.

[Open the web app](https://suriin-ai.duckdns.org/) · [Extension and installation](https://suriin-ai.duckdns.org/extension/) · [Chrome ZIP](https://suriin-ai.duckdns.org/SuriinAI-Scanner.zip) · [Demo with captions](https://suriin-ai.duckdns.org/extension/#demo) · [User manual (PDF)](https://suriin-ai.duckdns.org/extension/downloads/SuriinAI-Manual.pdf)

## Evaluate the hosted system

1. Download and extract the Chrome ZIP. Open `chrome://extensions`, enable Developer mode, select **Load unpacked** and choose the folder containing `manifest.json`. Pin the scanner and refresh any open chat tabs.
2. Sign in to the hosted site in the same Chrome profile. Use separate profiles for the reporter, expert and administrator. Request authorized test access from the team privately.
3. Try a fictional message such as “You won a prize. Pay a processing fee to claim it.” Compare highlighted text, current chat and automatic scanning. Review the evidence before submitting a test report.
4. Claim the report as an expert, record a verdict and check the reporter's notification, history and PDF. As administrator, locate the case, review the audit entries and compare the analytics export. Use only approved test records and inboxes.

## Features and source guide

Each link opens the corresponding implementation on this branch.

| Area | Workflow | Implementation |
| --- | --- | --- |
| Public pages | Learn how scans work, review safety guidance, privacy and terms, get help, switch themes and download the scanner | [Homepage](web-application/templates/landing.html), [resources](web-application/templates/), [extension site](suriin-extension-site/public/index.html), [theme](web-application/static/js/theme.js) |
| Registration and verification | Accept terms, register, confirm email, resend verification, sign in with email or Google and route by role | [Authentication](web-application/static/js/auth.js), [registration](sql/pending-signups.sql), [profiles](sql/verified-registration-profiles.sql) |
| Password recovery | Request an email link, validate the recovery session, choose a new password and receive feedback | [Recovery logic](lib/password-recovery.js), [reset page](web-application/templates/password-recovery.html), [feedback](web-application/static/js/recovery-feedback.js) |
| Chrome scanner | Highlight text, scan current chat, use automatic monitoring, review buffered conversation context and control what is shared | [Popup](chrome-extension/popup.js), [content script](chrome-extension/content.js), [automatic mode](chrome-extension/conversation-auto.js), [privacy](chrome-extension/conversation-privacy.js), [background](chrome-extension/background.js) |
| Risk assessment | Combine multilingual model results, message patterns, links and registry checks into warning signs and next steps | [Flask routes](web-application/app.py), [analysis modules](web-application/lib/), [risk contract](chrome-extension/risk-contract.js) |
| General user | Submit reports, avoid duplicate submissions, track history, inspect expert outcomes and preview or download PDFs | [Reports](web-application/static/js/dashboard.js), [submission](sql/submit-chat-report-once.sql), [outcomes](web-application/static/js/user-report-view.js), [PDF preview](web-application/static/js/pdf-preview.js) |
| Expert | Claim and investigate cases, record private notes, assess evidence, request release, submit verdicts, revisit resolved cases and inspect performance | [Queue](web-application/static/js/expert-dashboard.js), [assessment](web-application/static/js/expert-assessment.js), [notes](sql/expert-private-notes.sql), [resolved cases](web-application/static/js/expert-resolved.js), [analytics](web-application/static/js/expert-analytics.js) |
| Staff provisioning | Invite experts and administrators, verify invitations, replace temporary credentials and manage account status | [Management](web-application/static/js/admin-users.js), [activation](web-application/staff_activation.py), [first login](web-application/static/js/staff-first-login.js) |
| Admin operations | Inspect queues, workload and recent activity, manage case assignments and reopening requests, filter analytics and export PDFs | [Overview](web-application/static/js/admin-dashboard.js), [oversight](web-application/static/js/admin-case-oversight.js), [analytics](web-application/static/js/admin-analytics.js) |
| Threat intelligence | Search and refresh SEC and DTI reference lists and monitor collection status | [Lists](web-application/static/js/intelligence-lists.js), [API](web-application/intelligence_api.py), [collectors](web-application/scrapers/) |
| Real-time notifications | Deliver role-specific alerts, update badges, reconcile inbox read status and manage email preferences | [Inbox](web-application/static/js/notification-bell.js), [service](web-application/notification_service.py), [preferences](web-application/static/js/email-preferences.js), [email](web-application/email_notifications.py) |
| Activity logs and audit trail | Record session and case events, associate actions with actors and targets, search and inspect history | [Event capture](web-application/activity_audit.py), [database audit](sql/section4-audit.sql), [audit viewer](web-application/static/js/admin-audit-logs.js) |
| Settings | Manage personal profiles, role preferences and platform controls | [User](web-application/static/js/settings.js), [expert](web-application/static/js/expert-settings.js), [administrator](web-application/static/js/admin-settings.js) |

## Architecture and requirements

- Use Git, Python 3.12 or 3.13, Node.js 22 with npm, and desktop Chrome. The commands below use Windows PowerShell.
- Flask serves HTML, CSS and JavaScript and starts a private [Node bridge](scripts/supabase-bridge.js) on loopback. Supabase provides PostgreSQL, authentication and live updates. The browser runtime is bundled with esbuild.
- XLM-RoBERTa v7 uses Transformers and ONNX Runtime. spaCy supports entity extraction. ReportLab generates PDFs. Waitress serves the production application.
- Local inference requires the team's **v7 seed-42 FP32** ONNX export and sufficient memory for the model and tokenizer. Obtain the weights from the project owner through an authorized channel. The repository includes tokenizer files and metadata. The hosted system works without a local model.

## Install locally

~~~powershell
git clone --single-branch --branch suriin-ai-deployment https://github.com/ainzekiel/SuriinAI.git
cd SuriinAI
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r web-application/requirements.txt
.\.venv\Scripts\python.exe -m spacy download en_core_web_sm
npm ci
npm run build:web
Copy-Item .env.example .env
~~~

Place the matching weights at `web-application/xlmr_v7_seed42_fp32_testing/model.onnx`. Keep the bundled tokenizer and task metadata together with the weights.

### Database and authentication

1. Create a separate Supabase project for development. Run [schema.sql](schema.sql) once in the SQL Editor. It already includes the base tables, policies, case review, oversight, platform controls, notification audit and expert invitations.
2. For a fresh setup, review the [SQL updates](sql/) against the installed definitions. Apply missing updates in groups, starting with `profile-details.sql`, `pending-signups.sql` and `verified-registration-profiles.sql`, then `expert-private-notes.sql` and `expert-suspension-reason.sql`, then `section4-audit.sql` and `section4-session-end.sql`. Check each result before continuing. Other scripts include historical replacements and cleanup operations. Avoid blindly replaying the folder or running initialization on production.
3. Enable email confirmation and add the local site URL `http://127.0.0.1:5000/` and recovery URL `http://127.0.0.1:5000/auth/recovery` to the allowed redirects. For Google sign-in configure the Google provider with the callback shown in Supabase. Verify Realtime publication for user and staff notifications.
4. Have the database owner provision the initial administrator for a verified account. Use staff management for subsequent invitations. Keep row-level security enabled.

### Environment

Edit the local copy of [.env.example](.env.example). Use one Supabase project across the web client and server.

| Setting | Value or purpose |
| --- | --- |
| `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL` | Same project URL |
| `SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Same public project key |
| `SUPABASE_SERVICE_ROLE_KEY` | Privileged server key. Never expose to the browser |
| `SUPABASE_BRIDGE_SECRET`, `SUPABASE_BRIDGE_PORT` | Generate a unique private value with `py -c "import secrets; print(secrets.token_urlsafe(32))"`. Default port is 8787 |
| `PUBLIC_APP_URL` | Public HTTPS origin without a trailing slash for hosted email links. Leave blank for local development |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Flask staff and application email provider. For Brevo use its SMTP login and SMTP key |
| `SMTP_FROM_EMAIL`, `SMTP_FROM_NAME`, `SMTP_USE_TLS`, `SMTP_USE_SSL` | Verified sender and transport. Use STARTTLS on 587 or SSL on 465 |
| `MAIL_SUPPRESS_SEND` | Keep true for offline tests. Set false only for intentional delivery. Configure Supabase Auth email separately |
| `GEMINI_API_KEY`, `SURIIN_GEMINI_MODEL` | Optional server-side explanation service |
| `SEC_*`, `DTI_*` | Optional official registry source overrides |
| `GOOGLE_APPLICATION_CREDENTIALS` | Legacy migration only. Leave unset for a new Supabase installation |

Never commit live environment files, service-account JSON, SMTP keys, passwords or database exports.

### Run and test

~~~powershell
.\.venv\Scripts\python.exe web-application/app.py
~~~

Open [the local homepage](http://127.0.0.1:5000/) and check [extension status](http://127.0.0.1:5000/api/extension/status). Keep Flask running. For local scanning, load the repository's `chrome-extension` directory in Chrome and disable any other Suriin scanner copy. Use the same browser profile and hostname for sign-in and scanning.

From a second terminal at the project root, run the automated checks against isolated test resources.

~~~powershell
node --test tests/*.test.js
.\scripts\test-backend.ps1 -Pattern 'test_*.py'
~~~

If scanning is unavailable, check the model path and server startup output. If the popup shows a disconnected session, confirm the extension origin, reload the extension and refresh the chat tab. For missing emails, check which service sent the message and whether delivery is suppressed.

## Deployment

See the [server build guide](docs/DEPLOY_V7.md) and [extension site guide](suriin-extension-site/README.md). Keep the bridge private and expose only the HTTPS web application. The scanner ZIP, manual, demo video and model weights are distributed separately from source.

## Development team

| Member | Role |
| --- | --- |
| Arnel D. Dalogdog | System Developer |
| Mark Bryan S. Delos Santos | Project Manager |
| Miles B. Paradero | System Analyst |
