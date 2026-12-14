# Deploy the Suriin v7 FP32 server and Chrome extension

## Build from the project root

Use separate archives for the web server and the browser. The server build reads the local selected FP32 model, including its Git-ignored ONNX weights. A checkout without those weights must first receive the matching seed-42 FP32 package.

```sh
python scripts/build-release.py server Suriin-server.zip
python scripts/build-release.py extension Suriin-extension.zip --origin https://YOUR-PUBLIC-DOMAIN
```

Replace the example origin with the actual HTTPS root of the web app. The extension build configures the API, sign-in origin, host permission and privacy links together. Extract the extension ZIP to load it with Chrome's Load unpacked option. The development checkout continues to use the local server.

## Start the web server

1. Extract the server ZIP on a host with Python, Node.js 22 or newer, and npm. The runtime has one ONNX model instance per server process. Allow memory for both the FP32 model and tokenizer. Use a writable application directory for the SEC watchlist cache.
2. From the extracted root, create and activate a Python virtual environment. Install the dependencies and the English entity model used by the SEC extraction endpoint.

```sh
npm ci --omit=dev
python -m pip install -r web-application/requirements.txt
python -m spacy download en_core_web_sm
```

3. Supply SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BRIDGE_SECRET and PUBLIC_APP_URL through the host's secret/configuration settings. Use the existing application's Supabase schema and migrations. Point Supabase Auth's site and allowed redirect URLs to the production login and recovery paths. Configure SMTP if email delivery is enabled. Gemini explanations use GEMINI_API_KEY and SURIIN_GEMINI_MODEL when configured. Browser clients receive only the public Supabase configuration.
4. Use the following start command under the hosting service's process supervisor. The server loads the selected model and starts the private Node bridge. Expose only the web port through HTTPS. The bridge listens on loopback. PORT defaults to 5000 and FLASK_HOST defaults to 0.0.0.0 in the production entry point.

```sh
python web-application/serve.py
```

5. Check /login, /privacy, and /api/extension/status. Test a highlighted message and a current conversation from the production-origin extension. Sign in with dedicated test user, expert and admin accounts and verify report submission, assignment, resolution and report export. Complete operator contact and retention fields in the privacy and terms pages before a public launch.
