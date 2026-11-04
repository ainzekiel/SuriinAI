# Multilingual scanner check — 2026-11-01

## Method

Executed the deployed ONNX model through the shared RiskPipeline with an empty local registry and the platform threshold fixed at 50. No external registry calls, real reports, or emails. Model weights and raw model scores were not changed. A warning means display_status is not safe; it is not a claim that the model probability crossed its threshold.

The 72-message development set covers all eight scam categories and non_scam in English, Filipino, and Taglish. A further 48 examples exposed negation and wording problems and were subsequently used to refine the rules, so they are NOT an untouched holdout. The bundled 249-example synthetic validation set contains English, Taglish, and Bisaya, not Filipino; none of its rows are expert-reviewed. These are regression results, not estimates of real-world accuracy.

## Before and after

| Set | Before detected / scams | After detected / scams | Before false alarms | After false alarms |
|---|---:|---:|---:|---:|
| Multilingual development (48 scams, 24 legitimate) | 4/48 | 48/48 | 0 | 0 |
| Bundled validation (126 scams, 123 legitimate) | 118/126 | 126/126 | 0 | 0 |

### By scam category (six messages per category)

| Category | Detected before | Detected after |
|---|---:|---:|
| credential_phishing | 2/6 | 6/6 |
| investment | 0/6 | 6/6 |
| prize_advance_fee | 2/6 | 6/6 |
| job_task | 0/6 | 6/6 |
| shopping | 0/6 | 6/6 |
| romance | 0/6 | 6/6 |
| emergency_impersonation | 0/6 | 6/6 |
| other_scam | 0/6 | 6/6 |

### By language (16 scams and eight legitimate messages each)

| Language | Detected before | Detected after | False alarms after |
|---|---:|---:|---:|
| English | 3/16 | 16/16 | 0/8 |
| Filipino | 1/16 | 16/16 | 0/8 |
| Taglish | 0/16 | 16/16 | 0/8 |

## Additional examples and remaining limitations

The additional set detects 24/24 scams, with 1/24 legitimate messages incorrectly warned. No pre-change run was captured for this set.

Remaining false alarm: “We discuss guaranteed returns as a warning sign, not a promise. Consider the risk before investing.” The unchanged model produces risk score 46, which reaches the existing MEDIUM risk band. No contextual rule fires. A broad safe override or threshold increase could hide scams, so neither was introduced.

Overall category correctness is distinct from warning detection. Two legitimate development messages retain incorrect raw subtype labels (credential_phishing and investment) while correctly displaying safe. Raw NLP labels remain available for transparency; the contextual rule supplies the overall category only when it fires.

Rules require combinations of requested actions and suspicious context, with guards for advisories and negated deposit requirements. They do not provide general language understanding. Independent, expert-labeled multilingual evaluation and model retraining/calibration remain necessary, especially for paraphrases, quoted conversations, and mixed benign/malicious messages.

## Changes and checks

- Added contextual findings for code/password disclosure, guaranteed-return solicitations, prize fees, task deposits, off-platform shopping payments, romance payment requests, emergency impersonation, extortion, and recovery fees.
- Kept the raw NLP probability, raw subtype, and configured threshold unchanged. Matching rules set an independent minimum overall risk of 71 and supply one specific explanation.
- Updated the API compatibility payload to retain the raw model subtype separately from the overall assessment.
- Added multilingual fixtures and regression tests for legitimate controls, advisories, negation, and raw-model preservation.
- Verified identical raw model scores before/after for all 321 paired examples.
- Full Python suite: 132 tests passed (`python -m unittest discover -s tests -p 'test_*.py'`).
- Restarted local Flask. Live `/api/scan-text` returned HTTP 200, warning, risk 71, prize_advance_fee, and the code-disclosure explanation for the original prize-code solicitation.

Full per-message paired results: [scanner-multilingual-results.csv](scanner-multilingual-results.csv). Additional post-change results: [scanner-additional-results.json](scanner-additional-results.json).
