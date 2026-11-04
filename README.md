# Suriin AI — partial-dataset development branch

This branch is a development snapshot using a **partial dataset**. The actual requested dataset has not arrived yet. Model scores, demo assessments and test results must not be presented as validation on that requested dataset or as production accuracy measurements.

## Requirements

- Git, Node.js 22+, npm, and Python (the current local setup uses Python 3.13).
- A Supabase project and its public key, server service-role key, and database schema.
- Chrome for the unpacked scanner extension.
- The team's model artifact, supplied separately. Model weights are excluded from Git because they exceed GitHub's normal file-size limit. Do not upload private datasets or credentials.

## Local setup (Windows PowerShell)

```powershell
git clone --branch codex/partial-dataset-development https://github.com/ainzekiel/SuriinAI.git
cd SuriinAI
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r web-application/requirements.txt
npm ci
Copy-Item .env.example .env
```

Edit `.env` locally with the values provided securely by the project owner. Set `SUPABASE_URL`, the public key variables, `SUPABASE_SERVICE_ROLE_KEY`, and a random `SUPABASE_BRIDGE_SECRET`. Keep the service-role key and bridge secret server-only. Never commit `.env`.

For an existing team database, ask its administrator to confirm the installed schema; do not rerun migrations or seed scripts blindly. For a fresh database, start with `schema.sql` and follow [MIGRATION.md](MIGRATION.md), [INTELLIGENCE_SETUP.md](INTELLIGENCE_SETUP.md), and the relevant feature SQL in `sql/`. Demo seed scripts contain specific user references and are optional; adapt them to your own test accounts. Regular accounts start as users; obtain expert/admin access through the project administrator.

Obtain the matching partial-dataset model package from the project owner. Place `model.onnx` in `web-application/xlmr_int8_linear_v2_retuned_deploy/`, alongside its matching `task_metadata.json` and tokenizer files. Do not substitute weights from another model version. Without the model, the app may start but NLP scanning is unavailable.

```powershell
npm run build:web
.\.venv\Scripts\python.exe web-application/app.py
```

Open http://127.0.0.1:5000/. Flask automatically starts the private Node bridge on loopback (default port 8787). Keep the terminal running. Use the same hostname consistently for login and extension testing. On macOS/Linux, use `python3 -m venv .venv` and `.venv/bin/python` in place of the Windows Python paths.

## Authentication and extension

Configure Supabase Auth redirect URLs for `http://127.0.0.1:5000/` and `http://127.0.0.1:5000/auth/recovery`. Google login also requires configuring the Google provider and its Supabase callback; see MIGRATION.md.

In Chrome, open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select `chrome-extension/`. Sign in to the web app, then open the scanner on a supported page. Reload the extension and refresh Facebook after extension changes. Separate tabs in the same Chrome profile share authentication; use separate profiles when comparing user, expert and admin sessions.

## Checks and known limitations

```powershell
node --test tests/*.test.js
.\scripts\test-backend.ps1 -Pattern 'test_*.py'
Invoke-RestMethod http://127.0.0.1:5000/api/health
```

The JavaScript suite and 138 backend tests passed during the November 4, 2026 local check; the ONNX model and Supabase connection also started successfully. These checks do not establish full hosted-service or browser workflow coverage. Live expert/admin workflows and Facebook reporting still require complete end-to-end validation.

Email notifications are unfinished and excluded from the current review. Keep `MAIL_SUPPRESS_SEND=true`; do not claim email delivery works. Public email links will need a real HTTPS `PUBLIC_APP_URL` before delivery testing.

If startup fails, confirm `.env`, `npm ci`, Python dependencies, and model files. Run `npm run supabase:bridge` separately to inspect bridge startup errors. Never publish logs containing secrets. The Flask development server is intended for local work, not production deployment.

Do not merge this partial-dataset snapshot into a final release until the requested dataset arrives, model/data provenance is confirmed, and the remaining workflows are verified.
