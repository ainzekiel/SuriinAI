# Chrome Web Store readiness review

Reviewed 9 November 2026. **Not ready for public store submission yet.** This is a code/policy gap review, not a guarantee of Google approval or legal certification.

## Launch blockers

| Area | Project finding | Required before publication |
|---|---|---|
| Production service | Extension API, login, and privacy links still point to loopback HTTP. The production URL is undecided. | Deploy HTTPS web/API services, replace development origins consistently in manifest, background, popup, and credential-origin allowlist, then retest login, scans, reports, and logout. Do not ship the development build. |
| Operator/contact | Policy and terms contain explicit unconfirmed operator and public contact fields. User confirmed these are undecided. | Publish actual controller/operator identity, privacy/support email, provider recipients, deployment regions, retention periods, and rights-request process. Keep public legal pages accessible without sign-in. |
| Store disclosure | No production store listing or completed dashboard disclosure has been verified. | Declare the single purpose (scam assessment and submitted-report review), all data categories actually processed, permissions, server processing, and human review. Provide the production privacy-policy URL and reviewer test instructions/accounts. |
| Permissions | Content scripts and embedded popup resources match `<all_urls>`. `tabs`, `activeTab`, `scripting`, `storage`, and `alarms` are requested. | Narrow persistent site access to supported monitoring sites and trusted app origins, or implement optional site permissions. Use activeTab for explicitly requested manual scans where possible. Explain each remaining permission with the actual feature; test before removing permissions. |
| Data minimization | Email/password signup now requires phone, address, and a gender selection as requested. These fields are not used by the scam-scoring pipeline. | Establish and disclose a necessary account-service purpose for each required field, or make it optional/remove it before launch. A checked terms box does not by itself justify unrelated collection. “Prefer not to say” is available for gender. |
| Retention/deletion | Account deletion detaches reports; evidence may remain. No comprehensive retention schedule or erasure workflow has been verified. | Set and enforce a retention schedule, handle erasure/withdrawal requests, and review evidence, corpus records, backups, caches, and operational logs. Avoid claims that account deletion erases all content. |
| Training data | The application no longer stores or exports a report-training corpus. Older installations may retain its database table. | Apply `sql/training-privacy.sql` to remove the legacy table and its records. Review backups and historical exports separately. |

## Training preference decision

Do **not** add a simple account-wide “use my reports for AI training” toggle in this release. Automatic report-to-training collection and historical report import are now disabled, and the admin collection switch is removed. Existing curated datasets are not deleted.

A future contribution feature would need default-off, separate informed consent; a clear purpose restricted to improving scam detection; review/redaction of direct and indirect identifiers; treatment of other participants' information; provenance and consent-version tracking; withdrawal/deletion rules; retention; restricted access; and a human review workflow. User consent does not remove Chrome Limited Use restrictions or grant rights over everyone else's messages. A per-report contribution preview is more appropriate than silently reusing the entire account history.

## Current implementation observations

- Manifest V3 and a self-only extension script CSP are present. The extension package search found no external script tags, `eval()` or `new Function` execution. Server-side inference is not itself remotely hosted extension JavaScript. This is a scoped inspection, not a complete security audit.
- Automatic scanning has an explicit enable action. Its disclosure now names server processing, supported page content, incoming messages, optional two-sided context, local caches, and report submission. Short settings copy does not replace that disclosure.
- Report evidence is reviewed by authorized staff. Report submission and review access need to remain disclosed prominently.
- Privacy and terms have separate summaries and full-content pages. Closing summaries does not select checkboxes. Both signup and first-login acceptance require manual choices, and the login redirect waits for those choices.
- Browser feedback no longer uses native JavaScript alerts in the popup. Remote Google Fonts loading was removed from popup CSS.
- Credentials are synchronized only from allowlisted application origins and held in extension storage. Production access scope, token expiry, logout cleanup, and session cache retention still require deployment testing.
- The export summary excludes physical address, phone, and gender. Incident evidence can still contain personal information; the export includes a prominent confidentiality notice.

## Official references consulted

- [Chrome Web Store Privacy Policies](https://developer.chrome.com/docs/webstore/program-policies/privacy): keep disclosures accurate and provide a public policy link in the developer dashboard.
- [Chrome Web Store Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use): restrict use to the disclosed purpose, including derived/de-identified data; restrictions on human access and transfers still apply.
- [Use of Permissions](https://developer.chrome.com/docs/webstore/program-policies/permissions): request the narrowest permissions needed for implemented functionality.
- [Manifest V3 requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements): extension logic must be reviewable from the package; server processing can be allowed without remote executable code.
- [Privacy and secure-handling FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq): disclosures and affirmative choices must be in the product when required.
- [Philippine Data Privacy Act](https://privacy.gov.ph/data-privacy-act/): transparency, legitimate purpose, proportionality, lawful grounds, and data-subject rights require an operational assessment.

## Intelligence link findings

SEC main-site advisory and lending-list requests returned 403 during this review; the appointment archive request timed out. DTI's `https://trustmark.dti.gov.ph/obd` loaded. This does not establish permanent availability in the user's browser. The UI now distinguishes exact source documents, recorded scraped list/index URLs, and explicitly labeled publisher-directory fallbacks. New collection records preserve the fetched URL and parent index, including PDF parents. Old entries without provenance are marked as such; update lists to populate it. No fabricated replacement evidence URLs or claims that a directory proves an individual entry are used.
