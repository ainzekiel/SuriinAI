# Academic web-only deployment

Run `python deployment/prepare_vercel.py` from the repository root. The generated `tmp/vercel-web` directory is ignored by Git and contains the deployable web-only copy. The script refuses to overwrite a previous copy. No commit is needed.

## Deploy

1. Keep your existing Supabase project running. Vercel does not replace its database, Auth, tables, SQL policies, or stored records. Verify those still exist after deleting the droplet. Do not reset a populated database.
2. Install the Vercel CLI, sign in, change directory to `tmp/vercel-web`, and run `vercel`. Choose a new project, Other framework, and no build command or output directory. The folder contains Python and Node functions, not a static export.
3. In the Vercel project environment settings configure `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and a long random `SUPABASE_BRIDGE_SECRET`. Only the URL and anon key are public; keep the service key and bridge secret server-side.
4. Set `SUPABASE_BRIDGE_URL` to `https://YOUR-PRODUCTION-PROJECT.vercel.app/api/bridge`. Use your fixed production hostname. The private bridge checks the secret on every operation. Deployment Protection must allow the production URL to be reached by Flask and your evaluator; its secret remains required even when the deployment is publicly accessible.
5. Configure the existing SMTP environment settings if report emails are required. Supabase Auth email delivery is configured separately in Supabase.
6. In Supabase Auth URL Configuration, set Site URL to the production HTTPS address and allow its `/auth/recovery` redirect. Configure any other redirect paths actually used by your Auth settings.
7. From the generated folder run `vercel --prod`. This uploads local files without committing or pushing your repository.
8. Test login, logout, each permitted role's dashboard, existing reports, review actions, settings, password recovery, PDF export, and email delivery with your own test accounts. Verify that an ordinary account cannot access admin APIs. Check Vercel logs for failed requests. This preparation has not verified a live deployment or your Supabase configuration.

## What works and what is intentionally separate

The generated copy serves Flask pages and retains the existing Supabase-backed operations through a secret-protected Node function. AI packages and weights are excluded. Scan requests return an explicit 503 web-only message, never a fabricated assessment. Scheduled/background scraping is not provided. Existing intelligence records remain in Supabase. Other scanner-dependent endpoints may remain unavailable; this is a web-only submission, not a fully hosted detection system.

Vercel's Python function bundle limit is 500 MB; keeping the transformer model separate avoids bundling it and its runtime. Hosting plans and inactivity policies can change: verify Vercel and Supabase account limits before submission and check the link periodically. A free deployment is not a guarantee of permanent availability.

## Submit three artifacts

- **Web application:** the stable production URL, a short feature/limitation note, and evaluator credentials shared privately with appropriate roles. Do not submit your personal admin password.
- **Chrome extension:** a ZIP of `chrome-extension` with instructions to extract it, open `chrome://extensions`, enable Developer mode, choose Load unpacked, and select the extracted directory. Include a recorded end-to-end demonstration. The extension needs the locally running backend/model for detection; the hosted web-only link cannot supply AI scans. Check its backend URL, host permissions, and `web-origins.js` against the local demonstration setup. Do not claim it is Chrome Web Store published.
- **Model and reproducibility:** a separate download folder containing the selected v7 model package with its tokenizer/config/metadata files, requirements, launch instructions, model description, evaluation results and limitations, and the training notebook where appropriate. Include checksums and distinguish FP32 from INT8. Use the existing local full-system launcher and `docs/DEMONSTRATION_GUIDE.md` as the basis for a tested demonstration. Do not include `.env`, service credentials, private user records, or identifiable conversations.

Ask the instructor whether a web-only hosted interface plus downloadable full-system artifacts and a video satisfies the rubric. If live detection is mandatory, the model needs a separately reachable inference host; this deployment alone does not meet that requirement.

References: https://vercel.com/docs/functions/runtimes/python and https://vercel.com/docs/functions/limitations
