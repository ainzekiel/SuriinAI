# Signup privacy and terms review — 1 November 2026

## Implemented

- Removed the “opens in a new tab” wording and separate review-summary button.
- Privacy links on the authentication page and an attempted checkbox selection open the agreement dialog. Opening the page does not open the dialog or grant agreement.
- The checkbox remains unchecked until Agree and continue. Cancel, Escape, and backdrop dismissal leave it unchecked.
- Signup without agreement opens the dialog with a required-agreement message. Acceptance resumes submission through normal form validation. No account call is made on cancellation.
- Full privacy and terms text are expandable inside the dialog. Agree and continue accepts the displayed agreement and terms; there is no additional checkbox inside the dialog. The dialog has keyboard focus handling, scrollable content, and visible actions on small screens.
- Email/password registration includes privacy/terms versions and acceptance timestamps in its existing signup metadata. Public `/terms` page and navigation links added.
- Operator/contact details are explicit placeholders, as requested, not invented addresses.

## Legal assessment and implementation gaps

Reviewed the [Data Privacy Act](https://privacy.gov.ph/data-privacy-act/), its [IRR](https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/2/70735), [NPC consent guidelines](https://privacy.gov.ph/wp-content/uploads/2023/11/NPC-Circular-No.-2023-04_Guidelines-on-Consent_07Nov2023.pdf), and [right-to-be-informed guidance](https://privacy.gov.ph/the-right-to-be-informed/). The policy distinguishes notice, specific processing agreement, optional preferences, and service terms. It explains automated assessments, recipients, rights, retention/deletion limitations, and unconfirmed hosting locations.

Separate terms are useful for this service's evidence-submission rules, account misuse, and limitations of automated/expert findings. This is a product recommendation, not a claim that RA 10173 universally requires a separate Terms page. The [Civil Code, Articles 1306 and 1318](https://elibrary.judiciary.gov.ph/thebookshelf/showdocs/2/53360) supplies the general contract framework. No blanket waiver of statutory rights or unrestricted rights over submitted content was added.

Before public deployment, confirm the legal operator, usable privacy contact, retention schedule, providers/hosting countries, and lawful grounds for each activity. Current corpus-copy/import features are not made lawful merely by a signup checkbox; assess those separately, including optional consent where needed and third-party information. The policy describes this gap instead of claiming anonymization or consent that the software does not implement. Current Google authentication prompts agreement but does not retain an equivalent server-side acceptance record. Email signup metadata is not a tamper-proof consent ledger or a server-enforced registration gate. Those controls need a separate implementation before production. These changes do not certify legal compliance.

## Checks performed

- 132 existing Python tests passed before adding the public-page regression; the updated route suite then passed all 32 tests.
- Three new consent unit tests passed; JavaScript syntax checked.
- Isolated Chromium with actual auth markup/scripts and mocked account services: no unsolicited popup, link/checkbox triggers, cancellation, required notice, displayed terms acceptance, automatic checking, exactly one stubbed signup, version metadata, and both themes at 320/390/1440px. No real accounts or emails created.
- Public Terms/Privacy/login routes render successfully in Flask tests. Mobile screenshots inspected; dialog content scrolls separately from the actions.

## Follow-up layout update

Landing navigation places the theme switch immediately before Login. Login/signup use a top-right control inside the auth body without a separate toolbar. Consent unit tests (3) and Flask route tests (32) passed. Updated isolated browser checks cover no modal checkbox, automatic checking, no auth toolbar, and landing control order at 320/390/1440px.
