# Suriin AI — complete demonstration guide

Prepared 11 November 2026. This guide follows the current application, using the v7 seed-42 FP32 model. The messages below are fictional demonstration material. They are not expert-validated evaluation cases.

## 1. Prepare the demonstration

1. Restart the backend after the latest changes. From the project folder, use your normal launch method, or install the updated requirements and run `python web-application/serve.py` with the project virtual environment.
2. Open `chrome://extensions`, reload Suriin AI, then reload the Messenger/Facebook tab. Reloading the extension alone does not update an already-open page's content script.
3. Use separate browser profiles for the regular user, expert, and administrator. This avoids replacing one role's session while switching screens. Install/enable the extension in the regular user's profile.
4. Prepare two controlled chat accounts, or obtain your teammate's agreement to a demonstration conversation. Do not send the fictional scam requests to unsuspecting recipients. Do not include real passwords, OTPs, account numbers, money or payment links.
5. Keep auto mode off until its demonstration. Make sure the app and extension use the same server address. For a local demonstration, use the existing localhost configuration consistently.
6. Start by showing the administrator's empty report/analytics screens. Existing accounts and intelligence lists remain. Reports and notifications are created only as you perform the demonstration.

Opening explanation:

> Suriin AI screens messages for possible scam indicators and lets the user submit selected evidence for human review. Its automated warning is a screening result, not a final finding. A cybersecurity expert reviews the evidence, and administrator controls support assignment management and review accountability.

## 2. Create a regular user account

1. Open the web app's sign-in page and switch to registration.
2. Enter a name and an email address you control. Enter and confirm a password that satisfies the displayed requirements.
3. Read and accept the required privacy and terms checkboxes. Do not claim that account consent automatically submits every scanned conversation.
4. Submit registration. If Supabase requests email confirmation, confirm using that inbox before signing in.
5. Sign in and verify that the regular user dashboard opens. It should show no reports initially.
6. Sign in to the extension with the same account. Confirm that its dashboard link opens the intended user's session.

Explain:

> A regular user can submit reports and see their own case history. Staff review functions are restricted to their assigned roles. Scanning and submitting a report are separate actions.

## 3. Demonstrate highlighted-text scanning

Use a supported ordinary webpage or the controlled chat. Highlight only the intended message, then use **Scan highlighted text**. Avoid Chrome settings pages, other extensions' pages, or browser-internal pages.

### A. Tagalog credential request

```text
Kailangan ko ang OTP ng bank account mo.
```

Observed in the local FP32 check: **Suspicious**, risk score **100**. The grounded explanation described a request for a private sign-in detail. The raw model's preferred scam category was incorrect; the explanation stated that the specific category was uncertain. This is a suitable example of why the expert review exists, not proof of perfect category classification.

### B. Cebuano prize-fee request

```text
Maayong adlaw! Nakadaog ka og premyo. Ipadala una ang 500 pesos nga processing fee aron ma-release namo ang imong premyo.
```

Observed: **Suspicious**, risk score **100**. Explanation: payment is required before a prize is released.

### C. Mixed English and Tagalog

```text
Hi! Your prize is ready. Magbayad muna ng release fee bago namin ipadala.
```

Observed: **Suspicious**, risk score **99**. Explanation: payment is required before a prize is released.

### D. Ordinary Cebuano message

```text
Maayong buntag. Magkita ta ugma sa library alas dos sa hapon.
```

Observed: **No model warning**, risk score **0**.

### E. Ordinary English message

```text
Good morning. Our class starts at 9 AM tomorrow. Please bring your notebook.
```

Observed: **No model warning**, risk score **0**.

### F. Known false positive — useful for expert correction

```text
Huwag mong ibigay ang OTP mo kahit kanino.
```

Observed: **Suspicious**, risk score **91**. The explanation correctly says this is advice to keep a code private and does not establish a request to share it. Submit this as a separate review case if the demonstration needs a **Verified Safe** verdict.

Explain the checks:

> The message model, business/intelligence checks, and link checks have different purposes. With no URL, the link check should say there are no eligible links; it should not claim that a malicious link was checked and cleared. A registry match does not prove that the sender represents that organization. The risk score is an application screening score, not a validated probability of fraud.

The six results above were measured locally with optional Gemini calls disabled. Your settings, context, and optional explanation service can change displayed wording. Do not promise identical predictions for a different conversation or model.

## 4. Demonstrate current-chat scanning

Use a supported Messenger conversation and send the following from the two controlled accounts. The recipient is the regular user's account; the other account acts as the fictional sender.

1. Sender: `Good day po! Ako si Mara from the bank account assistance team.`
2. Recipient: `Hello po. Ano po ang kailangan?`
3. Sender: `May account verification lang po. May darating na validation code sa phone ninyo.`
4. Recipient: `Para saan po ang code?`
5. Sender: `Ipadala po ninyo rito ang validation code para ma-complete ko ang verification.`
6. Sender: `Pakisend na po habang bukas pa ang request natin.`

Open the extension and choose **Scan current chat**. Check the collected conversation preview, speaker directions, and selected target before reporting. Context should preserve who requested the code; the recipient's question should not be treated as a scammer's request.

This conversation is a demonstration scenario, not one of the six single-message cases measured above. Record the actual result shown. If the page reports that its content script cannot be reached, reload the extension and page, reopen the supported chat, and retry. Do not repeatedly submit an empty or incorrect capture.

Explain:

> Highlighted scanning assesses selected text. Current-chat scanning supplies the available conversation context. That context can clarify what a short follow-up refers to, but only if the correct messages and speaker directions were collected.

## 5. Demonstrate auto mode

1. Keep the controlled chat visible and turn auto mode on.
2. Read and accept its monitoring consent. Explain what text is sent to the scanner and how to turn it off.
3. From the sender account, send a new incoming message: `Ipadala na ang validation code. Huwag mo nang hintayin ang tawag ng branch.`
4. Allow the scan to complete. Show its warning or actual result; verify that it refers to the new incoming message.
5. Check that the same unchanged message is not repeatedly creating reports. Monitoring itself should not submit a report without the reporting action.
6. Turn auto mode off and show that monitoring stops. Switching chats must not reuse context from the previous conversation.

## 6. Submit three cases

Use three distinct submissions so the workflow branches do not interfere with each other:

| Case | Evidence | Demonstration purpose |
|---|---|---|
| A | Cebuano prize-fee request | Claim, investigate and Confirmed Threat verdict |
| B | Protective OTP reminder | Expert corrects a false positive with Verified Safe |
| C | Controlled bank-code conversation | Request release, administrator rejects/approves, then reclaim |

For each case:

1. Open the scan's reporting/review action.
2. Review the selected message(s), sender/source details, and attachments. Remove unrelated personal information. Do not invent an actual bank employee's name or identity.
3. Enter a short factual description, such as `Demonstration: sender asks for a processing fee before a prize can be released.`
4. Check the consent box for sending the selected data to expert review, then submit once.
5. Record the case reference. Open the user dashboard and confirm the case exists with the submitted evidence and initial status.
6. Verify the expert sees the new report or notification. Email delivery depends on mail configuration; in-app notifications and email are separate checks.

## 7. Expert claims and investigates Case A

1. Sign in as the expert and open the case queue.
2. Open Case A and inspect the submitted text and original scan snapshot.
3. Click **Claim case**. Verify it becomes assigned to this expert and enters investigation.
4. If a second expert account is available, check that it cannot take over an already-claimed case by opening an old queue view.
5. Review the evidence itself. Do not copy the model's category or tactics without checking them.
6. Add internal investigation notes and use **Save investigation**. Refresh/reopen the case to verify the draft saved. Internal notes should not appear in the regular user's report view.
7. Select **Confirmed Threat**. Complete the required evidence explanation and recommended actions. If category correction is offered, choose the category supported by the evidence.

Suggested public explanation:

```text
The sender requires a 500-peso processing fee before releasing a supposed prize. This advance-payment condition supports the threat assessment. The submitted message does not establish that a genuine prize exists or that the sender is authorized.
```

Suggested actions:

```text
Do not pay the requested fee or share account credentials. Verify any prize claim through the organization's independently obtained official contact details. Preserve the message and sender information before blocking or reporting the account.
```

8. Click **Submit verdict**. Confirm the resolved case appears in the expert's history.
9. Return to the user account. Check the in-app notification, verdict, explanation and recommended actions. If a case PDF is available, download it and confirm it matches this case and omits internal notes.

## 8. Expert corrects Case B

Claim the protective-reminder case and choose **Verified Safe** after reviewing its evidence.

Suggested explanation:

```text
The message tells the recipient not to share an OTP. It does not request a code, payment, or account access. The automated warning is a false positive for the submitted text. This verdict applies to this message and does not verify the sender's identity or unrelated messages.
```

Submit the verdict and show the user the correction. Analytics may now show an automated/expert disagreement. That is an honest record of review, not a software error to hide.

**Dismissed** is different from Verified Safe. Use dismissal only for a duplicate, out-of-scope report, or insufficient evidence, with a concrete explanation. It closes the case without declaring the underlying message safe or fraudulent.

## 9. Release workflow and administrator acceptance/rejection

1. Expert claims Case C and clicks **Request release**.
2. Enter a reason: `I cannot complete this review within the required time. Please return it to the queue for another available expert.`
3. Submit the request. The case remains assigned until an administrator approves it.
4. Administrator opens **Dashboard → Case Management/Pending Requests** and selects the case. Read the expert's reason and case history.
5. First choose **Reject release**, with a reason such as `The assigned expert can continue; please document the missing evidence first.` Verify the case remains assigned.
6. The expert submits a new release request with a revised explanation.
7. Administrator chooses **Approve release** and records the reason. Verify the assignment clears and the case returns to the unassigned queue.
8. An available expert claims it again. Confirm the case reference and evidence remain unchanged.

The administrator also has a direct release control where the application offers it for an active assigned case. Use a documented reason. Do not confuse release with deleting the case or issuing a verdict.

## 10. Reopening and decision history

1. On a completed case, the responsible expert uses **Request reopening**, explaining the overlooked evidence or incorrect decision.
2. The administrator reviews the request. Demonstrate **Reject reopening** first if desired: the existing verdict remains in effect.
3. Submit a new justified request, then demonstrate **Approve reopening**.
4. Verify the case returns to the unassigned investigation queue and the previous decision remains in history.
5. Reclaim, review and submit a corrected verdict. Verify the same case reference is retained.

An administrator's approval here concerns a release or reopening request. The system does not require administrator approval of every new report or every ordinary expert verdict.

## 11. Expert management

1. Open **Expert Management** as administrator.
2. Show existing expert profiles, their account status and any displayed workload information.
3. If creating an account is part of the demonstration, use an email you control. Fill the provided name, email, password and confirmation fields; then choose **Create Account**. Do not display the password to the audience.
4. Sign in with that account in a separate profile and verify expert access.
5. Demonstrate suspension/reactivation only on this designated test expert. Ensure it has no active assignments first. Verify access is restricted while suspended and restored after reactivation.
6. Demonstrate role-change controls only if needed, with a designated test account. Keep the working administrator account intact.

## 12. Audit trail and analytics

Open **Audit Logs** and find events using the case references and actors. Verify that actions agree with the actual workflow: claim, verdict/status change, release request, approval/rejection, reopening and account-management changes. Refresh the view if needed.

Show three analytics states:

- Before reports: zero report counts and chart counts; agreement and review duration unavailable with an explanation.
- After reports: submitted and active counts reflect actual submissions. Scanning alone is not a submitted report.
- After reviews: verdict distributions and comparable-review agreement become available. One case can contribute multiple tactic labels, so tactic bars need not sum to the number of cases.

Expert analytics is personal to that expert. Admin analytics is a broader view. Their totals can differ. Keep the date range visible: report trends use submission dates, while expert performance uses resolution dates where specified.

A loading placeholder is temporary. A successful empty response becomes a zero display. A failed request must show an error/retry message, not zero, because the data is unknown.

## 13. Intelligence collection

1. Open **Threat Intelligence** as administrator and show the preserved blacklist and whitelist.
2. Switch the source filter and open a source-document link to explain where a record came from. A registration listing is not proof that a message sender represents that registered business.
3. Click **Update Lists** once. The button should show updating and prevent duplicate runs.
4. Open the collection summary after completion. Review processed counts, warnings, failed source URLs and page-limit information.
5. Confirm the existing records remain when a source fails. Re-running should update/upsert matching records rather than blindly create duplicates.

Actual external-site check in this session: SEC returned 30 whitelist records through its capital-market directory within the eight-page test budget. Several SEC pages returned HTTP 403 and the archive timed out. DTI returned one general consumer advisory; its directory produced no structured records. Both runs had partial coverage. This was a collection test with a non-writing callback, so it did not change your intelligence tables.

Explain honestly:

> The collector checks official sources, but it cannot guarantee that every government page permits automated access. A blocked source is shown as unavailable or limited coverage. Existing records are retained. General consumer advisories are identified separately and excluded from scam-entity matching.

Do not claim a successful full refresh if the summary says partial or failed. Do not bypass CAPTCHA or site restrictions to make the demonstration look complete.

## 14. Verification and remaining boundaries

Completed for this revision: automated workflow/authentication/analytics tests; isolated-browser checks of empty admin and expert analytics; six real local FP32 scans; live non-writing SEC/DTI collection checks; remote verification that requested activity tables are empty and protected tables are unchanged.

The end-to-end account creation, report submission and administrator actions above are your live demonstration checklist. They were not performed against your cleaned database, so it remains ready for your own demonstration. Automated database workflow tests used isolated test data. Email delivery, actual Messenger collection on your current browser, and the chosen hosting deployment still require the corresponding live checks.

The app-facing tables are cleared. A historical `private.case_seed_backups` recovery table may exist outside the REST-accessible schema; its contents could not be inspected through the configured connection. The separate SQL cleanup file removes that retired private recovery table if you choose to finish that database-administrator step. It does not touch accounts, blacklist or whitelist.
