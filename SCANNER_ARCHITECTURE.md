# Contextual scanner

POST `/api/v1/scan`, `/scan`, or `/api/scan-text` with `{"text":"message or domain"}`. All three routes expose the same backend decisions and extension compatibility fields. Unknown inputs return 503 when the model or registry is unavailable.

## Score and warning rules

For both text-only and linked messages:

```
nlp_points = round(100 * model_score)
url_points = max(points for each actionable URL, default=0)  # bounded at 40
risk_score = min(100, nlp_points + url_points)
```

Appending a URL does not reduce the weight of the existing NLP output. The model can still produce a different output when the input text changes. Categories, tactics, and excerpts add no points.

The backend maps final scores to SAFE (0–20), LOW (21–45), MEDIUM (46–70), HIGH (71–89), or CRITICAL (90–100). Every override passes through this mapping. `model_warning` is a separate decision from the quantized model's saved threshold in `task_metadata.json`; it is not inferred from the risk band. The model's current threshold is 0.4 but is read from the file, never hardcoded into the pipeline or extension.

`display_status` is a backend action state: critical for CRITICAL risk, warning for MEDIUM/HIGH risk, an NLP warning, or a blacklist advisory; otherwise safe. A LOW result can therefore show “Suspicious text detected—verify before acting.” while retaining its LOW risk band.

## Registries and context

All links use their parsed, normalized hostnames, with blacklist precedence. Link paths, query strings, and user-info fields cannot create a trusted-domain match. All entity-name matches run for both linked and unlinked messages. General consumer-warning records are excluded from entity matching.

A blacklisted actionable domain sets risk to 100/CRITICAL and skips NLP/URL scoring. A pure trusted-domain URL skips NLP but still receives any applicable URL points; the explanation states that matching a hostname does not verify page content or sender identity. A trusted entity name never authenticates the sender and never reduces risk.

Entity context is a conservative local sentence/window check for warning/discussion versus a direct request to invest, pay, send money, or disclose credentials. A blacklisted entity requires both solicitation context and an NLP warning before a 100/CRITICAL override. Merely mentioning it, including “Avoid this company,” adds an advisory without inventing a score floor. Possible trusted-brand impersonation is separately described when a request and NLP warning coexist; its risk band still comes from the final score. These context rules are heuristics, not a trained intent classifier.

## URL weights

`url_scanner.py` checks HTTP transport (+10), IP literals (+20), frequently abused TLDs (+10), shorteners (+5), and protected Philippine brand impersonation/lookalikes (+20), capped at 40. Shortener points were reduced from 10 to 5 after the linked benign validation checks. No DNS or HTTP requests are performed by default. The optional legacy status checker can add five points for an HTTP error. URL signals are manually chosen risk indicators, not proof of fraud.

## Model and evidence

The CPU ONNX engine loads `web-application/xlmr_int8_linear_v2_retuned_deploy/model.onnx`. Its 18 logits are a sigmoid scam head, nine-class category softmax, and eight independent sigmoid tactic heads. Saved metadata supplies the label order, all warning thresholds, and 128-token window length. Longer inputs use overlapping windows and retain the highest-scoring window's analysis.

Responses include `nlp_analysis`, `scam_type`, `scam_category`, `techniques`, `evidence`, and `explanation`. The internal `scam_probability` field remains for compatibility, alongside `model_score` and `is_calibrated=false`. Display raw model scores and combined risk scores out of 100; do not describe them as calibrated chances. `confidence` is a deprecated compatibility fraction used for report storage and is explicitly marked `confidence_kind=risk_score_fraction`.

Evidence consists only of found lexical-support excerpts, with offsets into sanitized input. This export has no token evidence head. Excerpts are not model attribution. No matching excerpt means no quote is emitted. Category and tactic outputs remain independent findings.

## Extension contract

`risk-contract.js` is shared by the background worker, content script, and popup. It preserves the backend's score, level, and warning state; it does not calculate numeric risk bands. Missing backend decisions show unavailable or fail normalization rather than receiving synthetic scores. The local watchlist no longer bypasses backend context. Chat aggregation retains the highest returned score and its backend risk level, preserving warnings from any scanned message. It never substitutes 75/100 based on counts.

## Result presentation

The URL check now uses “Suspicious URL patterns found” or “No suspicious URL
patterns found—safety not guaranteed.” HTTP, shorteners and caution-list domain
extensions have explicit weak-signal explanations; their existing weights are
unchanged and each alone stays below the overall warning band with a zero message
score. The extension displays the internal SAFE band as “Minimal risk.”
Malformed URL candidates remain in the findings, produce unavailable coverage,
and do not crash scanning or silently receive a clean URL result. Valid findings
remain visible when other links are malformed. Checks do not visit destinations.

Controlled cases in `tests/test_url_scanner.py` cover official/ordinary hosts,
lookalikes, shorteners, IP literals, malformed addresses, duplicate/multiple links,
weak signals and fixed-NLP score preservation. An ordinary link contributes zero
points and cannot dilute a fixed message score. These tests do not guarantee that
the NLP model itself returns the same probability after its input text changes,
and are functional regression tests rather than a real-world accuracy benchmark.

The toolbar popup is 440px wide. Its default view shows a possible scam type, the backend risk index, one short explanation, at most two supported text indicators, advice, and the report action. The shield is a small inline icon. The three checks, model/rule values, remaining indicators, unconfirmed model suggestions, and full analyzed text are under the keyboard-accessible `View scan details` disclosure, collapsed for each new result. The 290px inline view has natural height; optional expanded details can scroll instead of being clipped by the previous 300px constraint.

`explanations.py` extracts exact text spans for payment-before-prize requests, sign-in requests, guarantees, deadlines, scarcity, secrecy, and other explicit wording. These `indicators` are explanatory rules only and add no points. A deadline is preferred over a repeated payment quote. The summary does not promote unsupported tactic predictions to confirmed warning signs; legacy excerpts must pass a wording check. Model-only suggestions remain qualified in details. Secrecy wording alone cannot become social proof or emotional pressure. Scores and risk bands are unchanged; the display says `Critical risk` rather than `Critical threat`.

## Verification

Run Python regression suites with the project's Python environment: `python -m unittest discover -s tests -p "test_*pipeline.py" -v`, `test_url_scanner.py`, `test_nlp_engine.py`, and `test_flask_supabase.py`. Run popup/contract regressions with `node tests/popup-risk.test.js`.

Run real-model validation with:

```
.venv/Scripts/python.exe scripts/validate-risk-scoring.py --csv web-application/xlmr_int8_linear_v2_retuned_deploy/validation_examples.csv --output tmp/risk-scoring-validation.json
```

The supplied CSV has 249 synthetic, draft/unreviewed examples (123 non-scam and 126 scam). The final run produced 119 true NLP/extension warnings, seven misses, and zero false warnings on original examples. Fixed-NLP URL sensitivity checks caused no benign alerts for the tested HTTP, shortener, or TLD combinations. Actual inference on 20 sampled benign messages with five URL variants produced one false model warning for an HTTPS shortener; the HTTP-shortener variant no longer triggered an overall warning after the shortener reduction. These 100 variants reuse 20 benign examples. This validation is not an independent real-world benchmark; live Supabase registry contents and installed-Chrome behavior were not validated by this script.

Install updated `web-application/requirements.txt` in the Flask environment, restart Flask, reload the extension, and reload scanned tabs so the shared content-script helper is loaded.
