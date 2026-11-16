/**
 * expert-dashboard.js — Active triage workflow for expert users.
 */

'use strict';

let triageReports = [];
let selectedReportId = null;
let selectedReport = null;
let currentExpertId = null;
let resolvedTodayCount = 0;
let allReports = [];
let platformChart = null;
let pendingAction = null;

/**
 * formatReporterID — Anonymize user UID to #USR-<FIRST_6_CHARS>
 */
function formatReporterID(uid) {
  if (!uid) return '#USR-UNKNOWN';
  const first6 = String(uid).substring(0, 6).toUpperCase();
  return `#USR-${first6}`;
}

/**
 * formatDateForTimeline — Format date for resolution history timeline
 * Returns: MM/DD/YYYY<br>HH:MM AM/PM
 */
function formatDateForTimeline(isoString) {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    // Format: MM/DD/YYYY with leading zeros
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const year = d.getFullYear();
    const date = `${month}/${day}/${year}`;
    // Time on next line: HH:MM AM/PM
    const time = d.toLocaleTimeString('en-US', { 
      hour: '2-digit', 
      minute: '2-digit',
      hour12: true 
    });
    return `${date}<br>${time}`;
  } catch {
    return isoString;
  }
}

// ── Template helpers ─────────────────────────────────────────────────────────
// Provisional editorial templates: see EXPERT_REVIEW_TEMPLATES.md for sources and review limits.
const REVIEW_TEMPLATES = {
  "non_scam": [
    "Non-scam",
    "1. Continue only through the official app or a website you open independently, rather than a link supplied in the conversation.\n\n2. Keep passwords, one-time codes and recovery codes private. Verify any new payment request separately; this review applies only to the submitted evidence.",
    "The submitted evidence is consistent with a legitimate communication rather than a scam solicitation. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "credential_phishing": [
    "Credential phishing",
    "1. Do not open the supplied sign-in link, download its attachments, or disclose passwords, verification codes or recovery codes. Open the service’s official app directly.\n\n2. If you entered credentials, change the password through the official service using a trusted device. Change reused passwords elsewhere, sign out unfamiliar sessions, review recovery details and enable multi-factor authentication, preferably a passkey or security key where supported.\n\n3. If you installed software or allowed remote access, stop using that device for sensitive accounts until it has been checked. Update security software and run a scan; contact trusted technical support if needed.\n\n4. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n5. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with an authentic account notification rather than an attempt to collect sign-in credentials. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "investment": [
    "Investment",
    "1. Stop deposits and do not pay additional tax, unlocking or withdrawal fees demanded by the contact. An on-screen balance is not proof that funds exist.\n\n2. Check the entity and the specific investment authorization through official SEC records and advisories. A company registration or DTI business name alone does not authorize public investment solicitation or guarantee the offer.\n\n3. Keep the offer, promised returns, account details, receipts and transaction references. Report suspected investment solicitation through the SEC’s official channels.\n\n4. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n5. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with the independently verified offer described in the submitted evidence rather than a deceptive investment solicitation. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "prize_advance_fee": [
    "Prize / advance fee",
    "1. Do not pay processing, delivery, tax or release fees demanded to claim an unexpected prize. Do not send account credentials or verification codes.\n\n2. Verify the promotion with the organizer using contact details obtained independently. Do not use the phone number or link in the prize message.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with the verified promotion terms rather than an advance-fee demand. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "job_task": [
    "Job / task",
    "1. Stop sending deposits or top-ups to complete tasks or unlock commissions. Do not borrow money to clear a negative balance shown by the task platform.\n\n2. Verify the vacancy directly through the employer’s official recruitment channel. Do not provide further identity documents to the unverified recruiter.\n\n3. Preserve the job offer, task instructions, displayed earnings, wallet addresses and payment references. Small initial payouts do not establish that the job is legitimate.\n\n4. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n5. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with a verified recruitment or work arrangement rather than a deposit-to-earn task scheme. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "shopping": [
    "Shopping",
    "1. Stop further off-platform payments and avoid additional delivery, insurance or refund-release fees requested by the seller.\n\n2. Open the marketplace directly and use its order, dispute and buyer-protection tools. Preserve the listing, order confirmation, messages and receipts before the seller removes them.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with a verified order or seller interaction rather than a fraudulent payment request. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "romance": [
    "Romance",
    "1. Stop sending money, gifts, cryptocurrency or identity documents to the contact. Do not receive or forward money for them.\n\n2. Pause contact and speak with someone you trust. Check profile images and inconsistent identity claims independently; a familiar profile or video call alone does not verify a financial request.\n\n3. Preserve the conversation and payment records, then report the profile to the dating or social platform and block further contact.\n\n4. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n5. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with the independently verified interaction reviewed here rather than a deceptive financial request. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "emergency_impersonation": [
    "Emergency impersonation",
    "1. Pause the payment or disclosure. Call the person or organization on a previously known number or a number found independently on its official website.\n\n2. Confirm the claimed emergency through another trusted contact. Do not trust caller ID, a familiar voice, logos or screenshots as proof of identity.\n\n3. Do not send verification codes, install remote-access software, or move funds to a so-called safe account on the caller’s instruction.\n\n4. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n5. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with an independently confirmed request rather than impersonation. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "other_scam": [
    "Other scam",
    "1. Stop the requested payment, download or disclosure and do not continue negotiating with the sender.\n\n2. Verify the claim through an independent official channel. Do not use contact details or links supplied by the suspicious account.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with a legitimate purpose within the reviewed scope. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "urgency": [
    "Time pressure",
    "1. Pause the transaction. Do not let a deadline prevent independent verification.\n\n2. Contact the organization through its official app or a known number and confirm the deadline and request before acting.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with a verified deadline rather than pressure to bypass security checks. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "fear_threat": [
    "Fear / threats",
    "1. Do not send money or credentials in response to threats of account closure, arrest or exposure.\n\n2. Contact the named organization through an independently obtained official channel. Preserve threatening messages; contact appropriate local authorities if there is a credible threat to personal safety.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with a verified notification rather than a coercive threat. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "authority_claim": [
    "Claimed authority",
    "1. Verify the claimed staff member or agency through a known official switchboard or website. Do not rely on badges, email display names, logos or caller ID.\n\n2. Do not install remote-access software or share codes because the sender claims to be support staff or an official.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with an independently verified identity and authority. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "scarcity": [
    "Scarcity",
    "1. Do not pay because the sender claims only a few slots or items remain. Take time to check the offer independently.\n\n2. Use the seller’s official checkout and verify terms and refund policies. Do not move to an unprotected payment channel to reserve a slot.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with verified availability terms rather than fabricated scarcity. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "reward_lure": [
    "Reward lure",
    "1. Do not pay to unlock a reward or send credentials to claim it.\n\n2. Verify the campaign independently with the named organizer. Ignore testimonials or account-balance screenshots as proof of a payout.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with a verified promotion rather than a payment-for-reward lure. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "social_proof": [
    "Social proof",
    "1. Do not treat testimonials, group-chat endorsements, follower counts or profit screenshots as verification.\n\n2. Check the organization and offer through independent sources, including relevant regulator records. Do not transfer funds solely because other members say they have earned money.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with independently supported facts rather than testimonials alone. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "emotional_pressure": [
    "Emotional pressure",
    "1. Pause the financial request and discuss it with someone you trust. You do not need to act immediately to prove loyalty or concern.\n\n2. Verify the person’s identity and story through a separate established contact before considering any payment or disclosure.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with verified circumstances rather than emotional coercion. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ],
  "secrecy": [
    "Secrecy",
    "1. Do not follow instructions to hide a payment, account change or verification request from family, your bank or support staff.\n\n2. Consult a trusted person and verify the request independently. Never coach yourself to give a false reason for a transfer.\n\n3. If you already paid, contact your bank, card issuer, e-wallet or payment provider immediately through its official channel. Report the suspected scam and ask whether the transfer can be stopped, recalled or disputed; recovery is not guaranteed.\n\n4. Save relevant messages, account or website details, dates and transaction references. Report the account to the platform, then block it. For suspected crime in the Philippines, use official PNP, NBI or CICC reporting channels. Do not pay anyone promising guaranteed recovery.",
    "The submitted evidence is consistent with a verified confidentiality requirement rather than concealment of fraud. This assessment is supported by [verified evidence and independent source]. The reported concern was addressed by [checks performed and findings].\n\nThis conclusion applies only to the messages and transaction reviewed; it does not guarantee future requests or overall account safety. Continue through independently verified official channels and keep passwords and verification codes private."
  ]
};
function getSafetyTemplateText(key) { return REVIEW_TEMPLATES[key]?.[2] || ''; }
function getRemediationTemplateText(key) { return REVIEW_TEMPLATES[key]?.[1] || ''; }
function populateReviewTemplates() {
 for(const id of ['safety-templates','remediation-templates']) {
  const select=document.getElementById(id);if(!select)continue;
  select.replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent='Choose category or tactic…';select.append(blank);
  for(const [key,[label]] of Object.entries(REVIEW_TEMPLATES)){const option=document.createElement('option');option.value=key;option.textContent=label;select.append(option);}
 }
}

window.addEventListener('suriin:auth-ready', async (e) => {
  const { role, user } = e.detail;

  if (role !== 'expert') {
    window.location.href = getRoleHome(role);
    return;
  }

  currentExpertId = user.id;
  ensureOverlayHidden();

  setupModalControls();
  setupActions();

  await loadAllReports();
  await loadTriageReports();
  await loadResolvedTodayCount();
  await loadAnalytics();
  renderStats();

  // ── Open modal from URL param (if present) ──────────────────────────────
  const params = new URLSearchParams(window.location.search);
  const targetReportId = params.get('report_id');
  if (targetReportId) {
    await openReviewModal(targetReportId);
  }
});

function setupActions() {
  populateReviewTemplates();
  const submitReviewBtn    = document.getElementById('submit-review-btn');
  const claimBtn           = document.getElementById('claim-investigation-btn');
  const dismissBtn         = document.getElementById('dismiss-btn');
  const sortSelect         = document.getElementById('sort-risk');
  const platformFilter     = document.getElementById('filter-platform');
  const statusFilter       = document.getElementById('filter-status');
  const remPlanEl          = document.getElementById('modal-remediation-plan');
  const verdictToggles     = document.querySelectorAll('.verdict-toggle');

  if (submitReviewBtn)    submitReviewBtn.addEventListener('click', submitReview);
  if (claimBtn)           claimBtn.addEventListener('click', claimInvestigation);
  if (sortSelect)         sortSelect.addEventListener('change', renderTriageTable);
  if (platformFilter)     platformFilter.addEventListener('change', renderTriageTable);
  if (statusFilter)       statusFilter.addEventListener('change', renderTriageTable);

  // ── Binary Verdict Toggle Buttons ──────────────────────────────────────────
  if (verdictToggles.length > 0) {
    verdictToggles.forEach(toggle => {
      toggle.addEventListener('click', () => {
        const verdict = toggle.dataset.verdict; // 'Verified Safe' or 'Confirmed Threat'
        const statusInput = document.getElementById('modal-status');
        const notesEl = document.getElementById('modal-expert-notes');
        const safetySection = document.getElementById('safety-justification-section');
        const safetyEl = document.getElementById('modal-safety-justification');
        const remPlanEl = document.getElementById('modal-remediation-plan');
        const remSection = document.getElementById('remediation-plan-section');
        const overrideBanner = document.getElementById('override-warning-banner');

        // Update hidden input
        if (statusInput) statusInput.value = verdict;

        // Update active state on buttons
        verdictToggles.forEach(t => t.classList.remove('active'));
        toggle.classList.add('active');


        if (verdict === 'Verified Safe') {
          // Show Safety Justification, hide and clear Recommended actions
          if (safetySection) safetySection.style.display = 'block';
          if (remSection) remSection.style.display = 'none';


          // Show override warning if AI risk was critical
          const aiRiskLevel = selectedReport?.risk_level || selectedReport?.aiRiskLevel || '';
          const aiRiskScore = selectedReport?.risk_score || 0;
          const isCriticalAI = ExpertAssessment.band(selectedReport) === 'CRITICAL';
          if (overrideBanner) overrideBanner.style.display = isCriticalAI ? 'block' : 'none';

        } else if (verdict === 'Confirmed Threat') {
          // Show Recommended actions; hide and clear Safety Justification
          if (remSection) remSection.style.display = 'block';
          if (safetySection) safetySection.style.display = 'none';

          // Hide override warning for Confirmed Threat
          if (overrideBanner) overrideBanner.style.display = 'none';
        }

        const dismissing = verdict === 'Dismissed';
        document.getElementById('case-review-actions').hidden = !dismissing;
        if (dismissing) {
          safetySection.style.display = remSection.style.display = 'none';
          if (overrideBanner) overrideBanner.style.display = 'none';
        }
        verdictToggles.forEach(item=>item.setAttribute('aria-pressed',String(item===toggle)));
        // Update submit button state
        validateSubmitButton();
      });
    });
  }

  // ── Recommended actions Validation ───────────────────────────────────────────
  if (remPlanEl) {
    remPlanEl.addEventListener('input', validateSubmitButton);
  }

  // ── Safety Justification Validation ───────────────────────────────────────
  const safetyEl = document.getElementById('modal-safety-justification');
  if (safetyEl) {
    safetyEl.addEventListener('input', validateSubmitButton);
  }

  // ── Quick Templates: Safety Justification ─────────────────────────────────
  const safetyTpl = document.getElementById('safety-templates');
  if (safetyTpl) {
    safetyTpl.addEventListener('change', () => {
      const val = safetyTpl.value;
      if (!val) return;
      const target = document.getElementById('modal-safety-justification');
      if (target) {
        target.value = getSafetyTemplateText(val);
        showModalToast('Replace the template placeholders with verified evidence and your case-specific findings before saving.', 'info');
        target.focus();
        validateSubmitButton();
      }
    });
  }

  // ── Quick Templates: Recommended actions ─────────────────────────────────────
  const remTpl = document.getElementById('remediation-templates');
  if (remTpl) {
    remTpl.addEventListener('change', () => {
      const val = remTpl.value;
      if (!val) return;
      const target = document.getElementById('modal-remediation-plan');
      if (target) {
        target.value = getRemediationTemplateText(val);
        target.dataset.templateText = target.value;
        showModalToast('Edit these recommended actions to fit this case before saving.', 'info');
        target.focus();
        validateSubmitButton();
      }
    });
  }

  function validateSubmitButton() { validateSubmitButtonState(); }

  // ── Tabs & Pagination ──────────────────────────────────────────────────────
  const tabAll = document.getElementById('tab-all-reports');
  const tabMine = document.getElementById('tab-my-investigations');
  const tabOpen = document.getElementById('tab-open-cases');
  const btnPrev = document.getElementById('pagination-prev');
  const btnNext = document.getElementById('pagination-next');

  if (tabAll && tabMine) {
    const statusFilterLabel = document.getElementById('status-filter-label');
    const statusFilter = document.getElementById('filter-status');

    function updateTabStyles() {
      const requests=currentTab==='requests';
      document.getElementById('triage-panel').hidden=requests;
      document.getElementById('request-panel').hidden=!requests;
      document.getElementById('triage-count').hidden=requests;
      document.getElementById('my-requests').setAttribute('aria-pressed',String(requests));
      const isAll = currentTab === 'all';
      if(tabOpen){tabOpen.style.borderBottomColor=currentTab==='open'?'var(--clr-accent)':'transparent';tabOpen.style.color=currentTab==='open'?'var(--clr-accent)':'var(--clr-text-secondary)';tabOpen.setAttribute('aria-pressed',String(currentTab==='open'));}
      tabAll.setAttribute('aria-pressed',String(isAll));tabMine.setAttribute('aria-pressed',String(currentTab==='mine'));
      tabAll.style.borderBottomColor = isAll ? 'var(--clr-accent)' : 'transparent';
      tabAll.style.color = isAll ? 'var(--clr-accent)' : 'var(--clr-text-secondary)';
      tabMine.style.borderBottomColor = currentTab==='mine' ? 'var(--clr-accent)' : 'transparent';
      tabMine.style.color = currentTab==='mine' ? 'var(--clr-accent)' : 'var(--clr-text-secondary)';

      // Hide status filter in "My Investigations" tab (all are investigating)
      if (statusFilterLabel) statusFilterLabel.style.display = isAll ? '' : 'none';
      if (statusFilter) statusFilter.style.display = isAll ? '' : 'none';
    }
    document.getElementById('my-requests').onclick=()=>{
      currentTab='requests';updateTabStyles();loadMyRequests();
    };
    tabOpen?.addEventListener('click',()=>{currentTab='open';document.getElementById('filter-status').value='all';triageCurrentPage=1;updateTabStyles();renderTriageTable();});
    // Set initial styles
    updateTabStyles();
    tabAll.addEventListener('click', () => {
      currentTab = 'all';
      triageCurrentPage = 1;
      updateTabStyles();
      renderTriageTable();
    });
    tabMine.addEventListener('click', () => {
      currentTab = 'mine';
      triageCurrentPage = 1;
      updateTabStyles();
      renderTriageTable();
    });
  }

  if (btnPrev) {
    btnPrev.addEventListener('click', () => {
      if (triageCurrentPage > 1) {
        triageCurrentPage--;
        renderTriageTable();
      }
    });
  }

  if (btnNext) {
    btnNext.addEventListener('click', () => {
      triageCurrentPage++;
      renderTriageTable();
    });
  }

}

// (Deprecated) getVerdictTemplates removed in favor of explicit Quick Templates

// Mark for dismissal without writing to PostgreSQL; prefill notes and enable submit
function prepareDismiss() {
  if (!selectedReportId || !selectedReport) return;
  pendingAction = 'dismiss';

  const statusInput = document.getElementById('modal-status');
  const notesEl = document.getElementById('modal-expert-notes');
  const remPlanEl = document.getElementById('modal-remediation-plan');
  const remSection = document.getElementById('remediation-plan-section');
  const verdictToggles = document.querySelectorAll('.verdict-toggle');

  // Clear verdict selection since this is a dismissal
  if (statusInput) statusInput.value = '';
  if (verdictToggles && verdictToggles.length) verdictToggles.forEach(t => t.classList.remove('active'));

  // Replace notes content with dismissal template on every click
  if (notesEl) {
    notesEl.value = 'Dismissed as Invalid. Reason: ';
    notesEl.focus();
  }

  // Hide remediation plan area for dismissals
  if (remSection) remSection.style.display = 'none';
  if (remPlanEl) remPlanEl.value = '';

  // Enable submit button since a decision (dismiss) is selected
  const submitBtn = document.getElementById('submit-review-btn');
  if (submitBtn) {
    submitBtn.disabled = false;
    submitBtn.style.opacity = '1';
    submitBtn.style.cursor = 'pointer';
  }
  try { (function(){
    const statusInput = document.getElementById('modal-status');
    const remPlanEl = document.getElementById('modal-remediation-plan');
    const remSection = document.getElementById('remediation-plan-section');
    const submitBtn = document.getElementById('submit-review-btn');
    const hint = document.getElementById('remediation-required-hint');

    if (!submitBtn) return;

    const verdict = statusInput ? statusInput.value : '';
    const hasVerdict = ['Verified Safe', 'Confirmed Threat'].includes(verdict);
    const hasRemediation = remPlanEl ? remPlanEl.value.trim().length > 0 : false;
    const isRemVisible = remSection && remSection.style.display !== 'none';

    const resolveValid = hasVerdict && (verdict === 'Verified Safe' || (isRemVisible ? hasRemediation : true));

    submitBtn.disabled = !resolveValid;
    if (hint) hint.style.display = (hasVerdict && verdict === 'Confirmed Threat' && isRemVisible && !hasRemediation) ? '' : 'none';

    submitBtn.style.opacity = resolveValid ? '1' : '0.5';
    submitBtn.style.cursor = resolveValid ? 'pointer' : 'not-allowed';
  })(); } catch(_) {}
}

/**
 * dismissReport — dismisses the report as a false positive
 * Sets status to 'Dismissed', verdict to 'False Positive'
 * Does not require remediation plan
 */
async function dismissReport() {
  // New unified flow: this button only marks intent and pre-fills notes.
  prepareDismiss();
}

function setupModalControls() {
  const overlay = document.getElementById('review-modal-overlay');
  const closeBtn = document.getElementById('review-modal-close-btn');
  const cancelBtn = document.getElementById('review-modal-cancel-btn');

  if (closeBtn) closeBtn.addEventListener('click', closeReviewModalUI);
  if (cancelBtn) cancelBtn.addEventListener('click', closeReviewModalUI);

  if (overlay) {
    overlay.addEventListener('pointerdown', event => {
      if (!selectedReport || ['resolved','reviewed','dismissed','confirmed'].includes(String(selectedReport.status).toLowerCase()) || selectedReport.assigned_to === window.__suriinAuth?.user?.id) return;
      if (event.target.closest('.expert-review-column')) {
        showModalToast(selectedReport.assigned_to ? 'This case belongs to another expert. Only the assigned expert can investigate it.' : 'Claim this case first using Claim Investigation before investigating or editing the report.', 'error');
      }
    }, true);
    overlay.addEventListener('click' , (event) => {
      if (event.target === overlay) {
        closeReviewModalUI();
      }
    });
  }

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isReviewModalOpen()) {
      closeReviewModalUI();
    }
  });
}

function openReviewModalUI() {
  const overlay = document.getElementById('review-modal-overlay');
  if (!overlay) return;

  overlay.style.display = 'flex';
  document.body.style.overflow = 'hidden';
}

function closeReviewModalUI() {
  const overlay = document.getElementById('review-modal-overlay');
  if (!overlay) return;

  overlay.style.display = 'none';
  document.body.style.overflow = '';
}

function isReviewModalOpen() {
  const overlay = document.getElementById('review-modal-overlay');
  return Boolean(overlay && overlay.style.display !== 'none');
}

let unsubscribe_loadTriageReports;
async function loadTriageReports() {
  const db = window.__suriinRecords;
  if (!db) return;
  if (unsubscribe_loadTriageReports) unsubscribe_loadTriageReports();
  return new Promise(resolve => {
    unsubscribe_loadTriageReports = db.table('scam_reports').sort('created_at','desc').limit(20).subscribe(snapshot => {
      triageReports = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })); updatePlatformFilterOptions(); renderTriageTable(); renderStats();
      resolve();
    }, error => { console.error('Unable to load records:', error); resolve(); });
  });
}

async function loadResolvedTodayCount() {
  const day = new Date(); day.setHours(0,0,0,0);
  const { data, error } = await window.__suriinSupabase.rpc('suriin_dashboard_stats', { p_day_start: day.toISOString() });
  if (!error) resolvedTodayCount = data.resolved_today;
}

async function renderStats() {
  const day = new Date(); day.setHours(0,0,0,0);
  const { data, error } = await window.__suriinSupabase.rpc('suriin_dashboard_stats', { p_day_start: day.toISOString() });
  if (error) { console.error(error); return; }
  setText('stat-unassigned', String(data.pending));
  setText('stat-my-investigating', String(data.my_investigating));
  setText('stat-resolved-today', String(data.resolved_today));
}

function updatePlatformFilterOptions() {
  const filter = document.getElementById('filter-platform');
  if (!filter) return;

  const platforms = [...new Set(triageReports.map((report) => extractPlatform(report.url)))].sort();
  filter.innerHTML = '<option value="all">All Platforms</option>';

  platforms.forEach((platform) => {
    const opt = document.createElement('option');
    opt.value = platform;
    opt.textContent = platform;
    filter.appendChild(opt);
  });
}

let currentTab = 'all';
let triageCurrentPage = 1;
const reportsPerPage = 10;

// ── Helper function for validation ───────────────────────────────────────────
function validateSubmitButtonState() {
  const button=document.getElementById('submit-review-btn');if(!button)return;
  const mine=selectedReport?.assigned_to===window.__suriinAuth?.user?.id;
  const canSubmit = mine && !selectedReport?.release_request && !['resolved','reviewed','dismissed','confirmed'].includes(String(selectedReport?.status).toLowerCase());
  button.disabled=!canSubmit;button.style.opacity=canSubmit?'1':'.5';button.style.cursor=canSubmit?'pointer':'not-allowed';
  for(const id of ['remediation-required-hint','safety-required-hint']){const el=document.getElementById(id);if(el)el.style.display='none';}
}

function getVisibleReports() {
  const sortMode = document.getElementById('sort-risk')?.value || 'newest';
  const platform = document.getElementById('filter-platform')?.value || 'all';
  const statusFilter = document.getElementById('filter-status')?.value || 'all';
  const auth = window.__suriinAuth;

  const cases=new Map(allReports.map(report=>[report.id,report]));
  for(const report of triageReports)cases.set(report.id,report);
  const filtered = [...cases.values()].filter((report) => {
    if (!['Unassigned','Under Investigation'].includes(normalizeStatus(report.status))) return false;
    if (platform !== 'all' && extractPlatform(report.url) !== platform) return false;
    if (statusFilter !== 'all' && normalizeStatus(report.status) !== statusFilter) return false;
    
    if(currentTab==='open')return !report.assigned_to && normalizeStatus(report.status)==='Unassigned';
    if (currentTab === 'mine') {
      if (!auth || !auth.user) return false;
      return report.assigned_to === auth.user.id;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortMode === 'risk-asc') {
      return normalizeRisk(a.risk_score) - normalizeRisk(b.risk_score);
    }

    if (sortMode === 'newest') {
      return toMillis(b.created_at) - toMillis(a.created_at);
    }

    if (sortMode === 'oldest') {
      return toMillis(a.created_at) - toMillis(b.created_at);
    }

    return normalizeRisk(b.risk_score) - normalizeRisk(a.risk_score);
  });

  return filtered;
}

let requestListVersion=0;
async function loadMyRequests(){
  const version=++requestListVersion;
  const rows=document.getElementById('my-request-rows'),state=document.getElementById('my-request-state');
  rows.replaceChildren();state.textContent='Loading requests…';
  try{
    const {data,error}=await window.__suriinSupabase.rpc('my_case_requests');
    if(error)throw error;
    if(version!==requestListVersion)return;
    for(const request of data){
      const row=rows.insertRow(),button=document.createElement('button');
      button.type='button';button.className='btn btn--ghost btn--sm';button.textContent=ExpertAssessment.shortRef(request.case_id);
      const status=request.decision==='Approved'?'Accepted':request.decision;
      const submitted=new Date(request.submitted_at).toLocaleString();
      row.insertCell().append(button);
      for(const value of [request.request_type,submitted,status])row.insertCell().textContent=value;
      row.onclick=()=>{
        const list=document.getElementById('my-request-list');
        list.replaceChildren();
        for(const [label,value] of [['Case ID',request.case_id],['Request type',request.request_type],['Submitted',submitted],['Status',status],['Request explanation',request.explanation],['Supervisor decision reason',request.decision_reason]]){
          if(!value)continue;
          const title=document.createElement('strong'),detail=document.createElement('p');
          title.textContent=label;detail.textContent=value;list.append(title,detail);
        }
        document.getElementById('my-request-dialog').showModal();
      };
    }
    state.textContent=data.length?'':'No requests yet. Your release and reopening requests will appear here after you submit them.';
  }catch{if(version===requestListVersion)state.textContent='Requests are unavailable. Refresh and check the case review migration.';}
}

function renderTriageTable() {
  const tbody = document.getElementById('triage-tbody');
  const emptyState = document.getElementById('triage-empty');
  const countEl = document.getElementById('triage-count');
  const table = document.getElementById('triage-table');

  if (!tbody) return;

  const visibleReports = getVisibleReports();
  tbody.innerHTML = '';

  if (countEl) {
    countEl.textContent = `${visibleReports.length} case${visibleReports.length !== 1 ? 's' : ''}`;
  }

  if (!visibleReports.length) {
    if (table) table.style.display = 'none';
    if (emptyState) emptyState.style.display = '';
    const paginationContainer = document.getElementById('triage-pagination');
    if (paginationContainer) paginationContainer.style.display = 'none';
    return;
  }

  if (table) table.style.display = '';
  if (emptyState) emptyState.style.display = 'none';

  // --- Pagination Logic ---
  const totalPages = Math.ceil(visibleReports.length / reportsPerPage);
  if (triageCurrentPage > totalPages) triageCurrentPage = totalPages;
  if (triageCurrentPage < 1) triageCurrentPage = 1;

  const startIndex = (triageCurrentPage - 1) * reportsPerPage;
  const paginatedReports = visibleReports.slice(startIndex, startIndex + reportsPerPage);

  // Update Pagination UI
  const paginationContainer = document.getElementById('triage-pagination');
  const btnPrev = document.getElementById('pagination-prev');
  const btnNext = document.getElementById('pagination-next');
  const pageNumbersContainer = document.getElementById('pagination-numbers');

  if (paginationContainer) {
    paginationContainer.style.display = totalPages > 1 ? 'flex' : 'none';

    // Show/hide Previous button (hidden on page 1)
    if (btnPrev) btnPrev.style.display = triageCurrentPage > 1 ? 'inline-flex' : 'none';

    // Show/hide Next button (hidden on last page)
    if (btnNext) btnNext.style.display = triageCurrentPage < totalPages ? 'inline-flex' : 'none';

    // Generate page number buttons
    if (pageNumbersContainer) {
      pageNumbersContainer.innerHTML = '';
      for (let i = 1; i <= totalPages; i++) {
        const pageBtn = document.createElement('button');
        pageBtn.className = 'btn btn--sm';
        pageBtn.textContent = i;
        pageBtn.style.minWidth = '32px';
        pageBtn.style.padding = '4px 8px';
        pageBtn.style.borderRadius = '4px';
        pageBtn.style.fontSize = 'var(--font-xs)';
        pageBtn.style.fontWeight = '500';

        if (i === triageCurrentPage) {
          // Active page styling
          pageBtn.style.background = 'var(--clr-accent, #6C63FF)';
          pageBtn.style.color = '#fff';
          pageBtn.style.border = '1px solid var(--clr-accent, #6C63FF)';
        } else {
          // Inactive page styling
          pageBtn.style.background = 'transparent';
          pageBtn.style.color = 'var(--clr-text-secondary)';
          pageBtn.style.border = '1px solid var(--clr-border)';
          pageBtn.style.cursor = 'pointer';
          pageBtn.addEventListener('click', () => {
            triageCurrentPage = i;
            renderTriageTable();
          });
        }
        pageNumbersContainer.appendChild(pageBtn);
      }
    }
  }

  paginatedReports.forEach((report) => {
    const tr = document.createElement('tr');

    const risk = normalizeRisk(report.risk_score);
    const platform = extractPlatform(report.url);
    const rawStatusStr = report.status || 'Unassigned';
    const status = (rawStatusStr === 'Pending') ? 'Unassigned'
      : (rawStatusStr === 'Under Review' || rawStatusStr === 'Investigating') ? 'Under Investigation'
      : (rawStatusStr === 'Reviewed') ? 'Resolved'
      : rawStatusStr;
    // Construct row with requested column order:
    // Date | Platform | Threat Level | Risk Factors | Reporter | Assigned To | Status
    const platformDomain = extractPlatform(report.url);
    const threatHtml = buildThreatBadge(report);
    const factorsHtml = escapeHtml(ExpertAssessment.category(report));
    const reporter = formatReporterID(report.user_id || report.reporter_email || report.reporter || 'anonymous');

    tr.dataset.reportId = report.id;
    tr.style.cursor = 'pointer';

    const assignedEmail = report.assigned_email || '';
    const assignedShort = report.assigned_to === window.__suriinAuth?.user?.id ? 'You' : report.assigned_name || (assignedEmail ? '@' + String(assignedEmail).split('@')[0] : report.assigned_to ? 'Assigned expert' : 'Unassigned');

    tr.innerHTML = `
      <td class="text-preview" title="${escapeHtml(report.id)}">${escapeHtml(ExpertAssessment.shortRef(report.id))}</td>
      <td class="expert-received">${escapeHtml(new Date(report.created_at).toLocaleDateString())}<small>${escapeHtml(new Date(report.created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}))}</small></td>
      <td style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 120px;" title="${escapeHtml(platformDomain)}">${escapeHtml(/facebook|messenger/.test(platformDomain)?'Facebook':platformDomain)}</td>
      <td><span class="badge badge--${ExpertAssessment.band(report)==='CRITICAL'?'critical':'warning'}">${escapeHtml((ExpertAssessment.band(report)||'Not recorded').replace('SAFE','Low concern').toLowerCase().replace(/^./,c=>c.toUpperCase()))} · ${ExpertAssessment.score(report)===null?'Not recorded':Math.round(ExpertAssessment.score(report))+'/100'}</span></td>
      <td style="word-break: break-word; overflow-wrap: break-word;">${factorsHtml}</td>
      <td>${escapeHtml(assignedShort)}</td>
      <td>${buildStatusBadge(status)}</td>
    `;

    tbody.appendChild(tr);
  });

  // Delegate row click -> open modal (preserve single-click behavior for row open)
  tbody.removeEventListener('click', rowClickHandler);
  tbody.addEventListener('click', rowClickHandler);

  renderStats();
}

async function rowClickHandler(event) {
  const tr = event.target.closest('tr');
  if (!tr || !tr.dataset || !tr.dataset.reportId) return;
  await openReviewModal(tr.dataset.reportId);
}

async function openReviewModal(reportId) {
  // Reset pending action state on each open
  pendingAction = null;

  // Try triageReports first
  let report = triageReports.find((item) => item.id === reportId);
  
  // If not found, try allReports
  if (!report) {
    report = allReports.find((item) => item.id === reportId);
  }
  
  // If still not found, fetch from PostgreSQL
  if (!report) {
    try {
      const db = window.__suriinRecords;
      if (db) {
        const doc = await db.table('scam_reports').record(reportId).get();
        if (doc.exists) {
          report = { id: doc.id, ...doc.data() };
          // Add to arrays for future use
          triageReports.push(report);
          allReports.push(report);
          // Re-render table to show the new report
          renderTriageTable();
        }
      }
    } catch (err) {
      console.error('[SuriinAI Expert] Failed to fetch report from PostgreSQL:', err);
    }
  }
  
  if (!report) {
    showDashboardToast('Report not found. Please refresh the page.', 'error');
    return;
  }

  if(['Resolved','Dismissed'].includes(normalizeStatus(report.status))){
    location.assign('/expert-resolved?report_id='+encodeURIComponent(reportId));
    return;
  }
  selectedReportId = reportId;
  selectedReport = report;

  const auth = window.__suriinAuth;
  const riskEl        = document.getElementById('modal-risk-score');
  const factorsEl     = document.getElementById('modal-risk-factors');
  const evidenceEl    = document.getElementById('modal-raw-evidence');
  const evidenceLinkEl = document.getElementById('modal-evidence-link');
  const imageWrapper  = document.getElementById('modal-image-wrapper');
  const imageEl       = document.getElementById('modal-image');
  const statusEl      = document.getElementById('modal-status');
  const notesEl       = document.getElementById('modal-expert-notes');
  const remPlanEl     = document.getElementById('modal-remediation-plan');
  const safetyEl      = document.getElementById('modal-safety-justification');
  const submitBtn     = document.getElementById('submit-review-btn');
  const claimBtn      = document.getElementById('claim-investigation-btn');
  const dismissBtn    = document.getElementById('dismiss-btn');

  const riskPercent  = Math.round(normalizeRisk(report.risk_score) * 100);
  const evidenceLink = String(report.url || report.link || '').trim();
  const imageSource  = String(report.imageUrl || report.image_url || '').trim();

  // ── Platform & Source Identifier ───────────────────────────────────────────
  const platformName = report.platform || normalizePlatform(report);
  const sourceIdentifier = report.source_identifier || 'Unknown suspect';
  const userContext = report.user_context || '';

  // ── Metadata Header ────────────────────────────────────────────────────────
  const modalTitle = document.getElementById('review-modal-title');
  const reportedByEl = document.getElementById('modal-reported-by');
  const assignedToEl = document.getElementById('modal-assigned-to');
  const statusBadgeEl = document.getElementById('modal-status-badge');
  const aiRiskBadgeEl = document.getElementById('modal-ai-risk-badge');

  // Dynamic title with Report ID
  if (modalTitle) modalTitle.textContent = `Case Review: #${reportId.slice(-6).toUpperCase()}`;

  // Date Submitted
  const dateSubmittedEl = document.getElementById('modal-date-submitted');
  if (dateSubmittedEl) dateSubmittedEl.textContent = report.created_at ? formatDate(report.created_at) : '—';

  // Reported by (anonymized)
  if (reportedByEl) {
    const reporterUID = report.user_id || 'unknown';
    const anonymizedID = formatReporterID(reporterUID);
    reportedByEl.textContent = `Reported by: ${anonymizedID}`;
  }

  // Assigned To (show if claimed, hide if not)
  if (assignedToEl) {
    if (report.assigned_to && report.assigned_email) {
      const assignedShort = '@' + String(report.assigned_email).split('@')[0];
      assignedToEl.textContent = `Assigned To: ${assignedShort}`;
      assignedToEl.style.display = '';
    } else {
      assignedToEl.style.display = 'none';
    }
  }

  // Status badge
  const statusForBadge = normalizeStatus(report.status);
  if (statusBadgeEl) {
    statusBadgeEl.textContent = statusForBadge;
    // Update badge color based on status
    statusBadgeEl.className = 'badge';
    if (statusForBadge === 'Under Investigation') {
      statusBadgeEl.style.background = 'rgba(108,99,255,0.15)';
      statusBadgeEl.style.color = '#6C63FF';
      statusBadgeEl.style.border = '1px solid rgba(108,99,255,0.3)';
    } else if (statusForBadge === 'Unassigned') {
      statusBadgeEl.style.background = 'rgba(245,158,11,0.15)';
      statusBadgeEl.style.color = '#f59e0b';
      statusBadgeEl.style.border = '1px solid rgba(245,158,11,0.3)';
    } else {
      statusBadgeEl.style.background = 'var(--clr-bg-secondary)';
      statusBadgeEl.style.color = 'var(--clr-text-secondary)';
    }
  }

  // AI Risk badge
  if(aiRiskBadgeEl)aiRiskBadgeEl.hidden=true;

  // Risk Threat badge (replaces risk score)
  const riskThreatEl = document.getElementById('modal-risk-threat');
  if (riskThreatEl) {
    const threatHtml = buildThreatBadge(report);
    riskThreatEl.innerHTML = threatHtml;
  }

  if (factorsEl) factorsEl.innerHTML = buildRiskFactorHtml(report);
  if (evidenceEl) evidenceEl.textContent = report.evidence || report.text || 'No raw evidence provided.';
  if (evidenceEl && report.report_scope === 'conversation') {
    evidenceEl.textContent = report.summary || report.evidence || '';
    for (const item of report.evidence_items || []) {
      const evidence = document.createElement('blockquote');
      evidence.textContent = `${report.is_group ? 'Participant '+String.fromCharCode(64+item.participant_number)+' · ' : ''}Message ${item.message_number || (report.evidence_items.indexOf(item)+1)}\n${item.text}`;
      evidence.style.whiteSpace = 'pre-wrap';
      evidenceEl.appendChild(evidence);
    }
  }


  // ── AI Confidence ──────────────────────────────────────────────────────────
  ExpertAssessment.render(report);

  // ── Platform & Source Display ──────────────────────────────────────────────
  const platformNameEl = document.getElementById('modal-platform-name');
  const sourceIdentifierEl = document.getElementById('modal-source-identifier');
  const userContextSectionEl = document.getElementById('modal-user-context-section');
  const userContextEl = document.getElementById('modal-user-context');
  if (platformNameEl) platformNameEl.textContent = platformName;
  if (sourceIdentifierEl) sourceIdentifierEl.textContent = sourceIdentifier;

  // Display user context section only if it has content (styled like raw evidence)
  if (userContextSectionEl) {
    if (userContext) {
      if (userContextEl) userContextEl.textContent = userContext;
      userContextSectionEl.style.display = '';
    } else {
      userContextSectionEl.style.display = 'none';
    }
  }

  if (imageWrapper && imageEl) {
    if (imageSource) {
      imageEl.src = imageSource;
      imageWrapper.style.display = '';
    } else {
      imageEl.removeAttribute('src');
      imageWrapper.style.display = 'none';
    }
  }

  // Reset verdict toggle buttons
  const verdictToggles = document.querySelectorAll('.verdict-toggle');
  verdictToggles.forEach(t => {t.classList.remove('active');t.setAttribute('aria-pressed','false');});

  // Always reset button labels/icons to defaults to avoid stuck loading
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px;"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
      Submit verdict
    `;
  }
  if (claimBtn) {
    claimBtn.disabled = false;
    claimBtn.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px;"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>
      Claim case
    `;
  }

  // Hide override warning banner by default
  const overrideBanner = document.getElementById('override-warning-banner');
  if (overrideBanner) overrideBanner.style.display = 'none';

  // Get existing verdict (map old verdicts to new binary system)
  let existingVerdict = ''; // An unresolved review always starts without a selected verdict.
  // Map old verdicts to binary: Safe -> Safe, Warning/Critical -> Confirmed Threat
  if (existingVerdict === 'Warning' || existingVerdict === 'Critical') {
    existingVerdict = 'Confirmed Threat';
  }

  const remSection    = document.getElementById('remediation-plan-section');
  const safetySection = document.getElementById('safety-justification-section');

  if (statusEl) {
    if (['Safe', 'Verified Safe', 'Confirmed Threat'].includes(existingVerdict)) {
      statusEl.value = existingVerdict;
      // Activate corresponding toggle
      const matchingToggle = document.querySelector(`.verdict-toggle[data-verdict="${existingVerdict}"]`);
      if (matchingToggle) matchingToggle.classList.add('active');

      // Show/hide remediation plan based on verdict
      if (remSection) {
        remSection.style.display = existingVerdict === 'Confirmed Threat' ? 'block' : 'none';
      }
      if (safetySection) {
        safetySection.style.display = (existingVerdict === 'Safe' || existingVerdict === 'Verified Safe') ? 'block' : 'none';
      }

      // Show override warning if Safe but AI was critical
      if ((existingVerdict === 'Safe' || existingVerdict === 'Verified Safe') && overrideBanner) {
        const aiRiskLevel = report?.risk_level || report?.aiRiskLevel || '';
        const aiRiskScore = report?.risk_score || 0;
        const isCriticalAI = ExpertAssessment.band(report) === 'CRITICAL';
        overrideBanner.style.display = isCriticalAI ? 'block' : 'none';
      }
    } else {
      statusEl.value = '';
      // Hide sections by default for new unreviewed reports
      if (remSection) remSection.style.display = 'none';
      if (safetySection) safetySection.style.display = 'none';
    }
  }

  if (notesEl)  notesEl.value  = report.expert_notes || report.expertNotes || '';
  const categoryInput=document.getElementById('expert-category');if(categoryInput){const stored=report.expert_category||'';if(stored&&![...categoryInput.options].some(o=>o.value===stored)){const old=document.createElement('option');old.value=stored;old.textContent='Previously saved: '+stored;categoryInput.append(old);}categoryInput.value=stored;categoryInput.disabled=report.assigned_to!==auth?.user?.id;}

  // Restore remediation plan field from any previously saved value
  if (remPlanEl) remPlanEl.value = report.remediation_plan || report.remediationPlan || '';
  // Restore safety justification from any previously saved value
  const reasonEl = document.getElementById('modal-verdict-reason');
  if (reasonEl) reasonEl.value = report.verdict_reason || '';
  if (safetyEl) safetyEl.value = report.safety_justification || report.safetyJustification || (existingVerdict === 'Verified Safe' ? report.verdict_reason : '') || '';

  // Validate submit button state
  validateSubmitButtonState();

  // --- TICKET LOCKING LOGIC ---
  const lockedBanner = document.getElementById('modal-locked-banner');

  const currentStatus = normalizeStatus(report.status);
  const assignedTo = report.assigned_to;
  const releaseButton=document.getElementById('expert-release-case');
  if(releaseButton){releaseButton.hidden=!!report.release_request||assignedTo!==window.__suriinAuth?.user?.id||['resolved','reviewed','dismissed','confirmed'].includes(String(report.status).toLowerCase());releaseButton.onclick=openExpertRelease;}

  const currentUid = auth?.user?.id;


  // Default: enabled state (claimed by me)
  if (lockedBanner) lockedBanner.style.display = 'none';
  if (claimBtn) claimBtn.style.display = 'none';
  if (submitBtn) submitBtn.style.display = 'inline-flex';
  if (notesEl) notesEl.disabled = false;
  if (remPlanEl) remPlanEl.disabled = false;
  verdictToggles.forEach(t => t.disabled = false);

  if (currentStatus === 'Unassigned' || currentStatus === 'Pending' || (currentStatus === 'Under Investigation' && !assignedTo) || (currentStatus === 'Investigating' && !assignedTo)) {
    // STATE 1: Unclaimed - Disable all inputs, show claim button
    if (notesEl) notesEl.disabled = true;
    if (remPlanEl) remPlanEl.disabled = true;
    if (submitBtn) submitBtn.style.display = 'none';
    if (claimBtn) claimBtn.style.display = 'inline-flex';
    if (remSection) remSection.style.display = 'none';
    verdictToggles.forEach(t => {
      t.disabled = true;
      t.classList.remove('active');
    });
  } else if ((currentStatus === 'Under Investigation' || currentStatus === 'Investigating') && assignedTo && assignedTo !== currentUid) {
    // STATE 2: Locked by another analyst
    if (notesEl) notesEl.disabled = true;
    if (remPlanEl) remPlanEl.disabled = true;
    if (submitBtn) submitBtn.style.display = 'none';
    if (claimBtn) {
      claimBtn.style.display = 'inline-flex';
      claimBtn.disabled = true;
      claimBtn.title = 'This case is already claimed by another analyst.';
    }
    if (lockedBanner) lockedBanner.style.display = 'block';
    if (remSection) remSection.style.display = 'none';
    verdictToggles.forEach(t => t.disabled = true);
  }
  const reviewClosed = ['resolved','reviewed','dismissed','confirmed'].includes(String(report.status).toLowerCase());
  const canReview = !!currentUid && assignedTo === currentUid && !reviewClosed && !report.release_request;
  verdictToggles.forEach(toggle => { toggle.disabled = !canReview; });


  const state=document.getElementById('expert-review-state');if(state)state.textContent=reviewClosed?'Review complete. The saved verdict and explanation are read-only.':canReview?'Assigned to you. Save your investigation at any time; submitting a verdict closes the case.':assignedTo?'Another expert is reviewing this case. Evidence is read-only.':'Claim this case to begin your review.';
  for (const input of [reasonEl, safetyEl, remPlanEl, notesEl]) {
    if (input) input.disabled = !canReview;
  }
  if (categoryInput) categoryInput.disabled = !canReview;
  for (const id of ['safety-templates', 'remediation-templates']) { const input = document.getElementById(id); if (input) input.disabled = !canReview; }
  if (remPlanEl) delete remPlanEl.dataset.templateText;
  if (!canReview && submitBtn) submitBtn.disabled = true;
  // STATE 3: Claimed by me -> fallthrough to default enabled state

  const saveNotes=document.getElementById('expert-save-notes');
  if(saveNotes){saveNotes.hidden=assignedTo!==currentUid||['Resolved','Reviewed','Dismissed','Confirmed'].includes(report.status);saveNotes.onclick=saveExpertInvestigation;}
  if(report.release_request && state)state.textContent='Release request pending — waiting for administrator approval. This case remains assigned to the current expert; verdict submission is paused until the request is decided.';
  const saveStatus=document.getElementById('expert-save-status');if(saveStatus)saveStatus.textContent='';
  window.CaseReview?.controls(document.getElementById('case-review-actions'),report,'expert',currentUid);
  document.getElementById('case-review-actions').hidden = !reviewClosed && !report.release_request;
  openReviewModalUI();
}

/**
 * claimInvestigation — locks the ticket to the current expert using a PostgreSQL transaction
 */
async function claimInvestigation() {
  if (!selectedReportId) return;

  const db = window.__suriinRecords;
  const auth = window.__suriinAuth;
  if (!db || !auth?.user) return;

  const claimBtn = document.getElementById('claim-investigation-btn');
  if (claimBtn) {
    claimBtn.disabled = true;
    claimBtn.innerHTML = `
      <span style="display: inline-block; width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.3); border-top-color: #fff; border-radius: 50%; animation: spin 0.8s linear infinite; margin-right: 6px; vertical-align: -2px;"></span>
      Claiming...
    `;
  }

  const docRef = db.table('scam_reports').record(selectedReportId);

  try {
    const { error } = await window.__suriinSupabase.rpc('claim_scam_report', {
      p_report_id: selectedReportId
    });
    if (error) throw error;

    console.log('[SuriinAI Expert] Successfully claimed report:', selectedReportId);


    // Update local cache
    if (selectedReport) {
      selectedReport.status = 'Under Investigation';
      selectedReport.assigned_to = auth.user.id;
      selectedReport.assigned_email = auth.user.email;
    }

    // ── Send notification to the user who submitted the report ─────────────
    if (selectedReport && !selectedReport.is_demo && selectedReport.user_id) {
      try {
        await db.table('user_notifications').insert({
          user_id: selectedReport.user_id,
          reportId: selectedReportId,
          type: 'status_update',
          status: 'Under Investigation',
          message: `Your report (ID: #${selectedReportId.slice(-4)}) has been assigned to a security analyst and is now under investigation.`,
          isRead: false,
          created_at: new Date().toISOString(),
          sentBy: auth.user.id,
          sentByEmail: auth.user.email || ''
        });
        console.log('[SuriinAI Expert] User notification sent for claimed report:', selectedReportId);
      } catch (notifErr) {
        console.warn('[SuriinAI Expert] Failed to send user notification (non-blocking):', notifErr);
      }
    }

    // Close modal, show toast, then refresh table
    closeReviewModalUI();
    showDashboardToast('Case Claimed: Assigned to your queue.', 'success');
    await loadTriageReports();

    // PostgreSQL propagation guard: reapply local cache if assigned_to not yet reflected
    const claimedInCache = triageReports.find(r => r.id === selectedReportId);
    if (claimedInCache && claimedInCache.assigned_to !== auth.user.id) {
      claimedInCache.status = 'Under Investigation';
      claimedInCache.assigned_to = auth.user.id;
      claimedInCache.assigned_email = auth.user.email;
      renderTriageTable();
    }

  } catch (err) {
    console.error('[SuriinAI Expert] Transaction failed:', err);
    if (err === "LOCKED") {
      showModalToast('This case was just claimed by another analyst.', 'error');
      await openReviewModal(selectedReportId); // Re-render to show locked banner
    } else {
      showModalToast('Failed to claim investigation. Please try again.', 'error');
    }
  } finally {
    if (claimBtn) {
      claimBtn.disabled = false;
      claimBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px;"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg>
        Claim case
      `;
    }
  }
}

/**
 * submitReview — persists the expert's verdict, notes, remediation plan,
 * and a reviewedAt timestamp to the PostgreSQL report document.
 *
 * Also calls the Flask /api/update-report-status endpoint when the
 * status is set to 'Resolved' so the server can send an email + push
 * notification to the reporting user.
 */
async function submitReview() {
  if (!selectedReportId || !selectedReport) return;

  const reviewId=selectedReportId, reviewReport=selectedReport;
  const reviewCategory=document.getElementById("expert-category")?.value.trim()||null;
  const db   = window.__suriinRecords;
  const auth = window.__suriinAuth;
  if (!db || !auth?.user) return;
  if (reviewReport.assigned_to !== auth.user.id) { showModalToast('Claim this case before investigating or saving a review.', 'error'); return; }

  const statusEl       = document.getElementById('modal-status');
  const notesEl        = document.getElementById('modal-expert-notes');
  const remPlanEl      = document.getElementById('modal-remediation-plan');
  const safetyEl       = document.getElementById('modal-safety-justification');
  const remSection     = document.getElementById('remediation-plan-section');
  const submitBtn      = document.getElementById('submit-review-btn');

  const rawSelection    = statusEl ? statusEl.value : '';
  if (rawSelection === 'Dismissed') {
    document.getElementById('case-review-actions').querySelector('[data-submit-dismiss]')?.click();
    return;
  }
  const expertNotes     = notesEl ? notesEl.value.trim() : '';
  const remediationPlan = rawSelection === 'Confirmed Threat' && remPlanEl ? remPlanEl.value.trim() : '';
  const safetyJust      = rawSelection === 'Verified Safe' ? safetyEl?.value.trim()||'' : '';
  const verdictReason = rawSelection === 'Verified Safe' ? safetyJust : document.getElementById('modal-verdict-reason')?.value.trim() || '';
  const reviewedAt      = new Date().toISOString();


  // Resolve: Verified Safe or Confirmed Threat
  let expertVerdict = '';
  let status = 'Resolved';

  if (rawSelection === 'Verified Safe') {
    expertVerdict = 'Verified Safe';
  } else if (rawSelection === 'Confirmed Threat') {
    expertVerdict = 'Confirmed Threat';
  } else {
    showModalToast('Please select a verdict: \uD83D\uDFE2 Verified Safe or \uD83D\uDD34 Confirmed Threat', 'error');
    return;
  }

  // Remediation plan required only for Confirmed Threat verdict when visible
  const isRemVisible = remSection && remSection.style.display !== 'none';
  if (rawSelection === 'Confirmed Threat' && remediationPlan && remediationPlan === remPlanEl?.dataset?.templateText?.trim()) { showModalToast('Edit the recommended-actions template to address this case before saving.', 'error'); remPlanEl.focus(); return; }
  if (rawSelection === 'Confirmed Threat' && !remediationPlan) {
    showModalToast('Please add recommended actions before submitting the review.', 'error');
    document.getElementById('modal-remediation-plan')?.focus();
    return;
  }
  if (rawSelection === 'Confirmed Threat' && !verdictReason) { showModalToast('Enter the evidence supporting your threat verdict.', 'error'); document.getElementById('modal-verdict-reason')?.focus(); return; }
  if(rawSelection==='Verified Safe'&&!safetyJust){showModalToast('Enter a safety justification.','error');safetyEl?.focus();return;}
  if(rawSelection==='Verified Safe'&&/\[(?:verified evidence and independent source|checks performed and findings)\]/.test(safetyJust)){showModalToast('Complete the template with the evidence you verified before submitting.','error');safetyEl?.focus();return;}
  try {
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `
        <span style="display: inline-block; width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.3); border-top-color: #fff; border-radius: 50%; animation: spin 0.8s linear infinite; margin-right: 6px; vertical-align: -2px;"></span>
        Submitting...
      `;
    }

    // ── Write verdict, notes, remediation plan and timestamps to PostgreSQL ──
    const docRef = db.table('scam_reports').record(reviewId);
    const snap = await docRef.get();
    if (!snap.exists || snap.data().assigned_to !== auth.user.id || ['resolved','reviewed','dismissed','confirmed'].includes(String(snap.data().status).toLowerCase())) {
      showModalToast('This case is no longer assigned to you. Reopen the case list to continue.', 'error');
      await loadTriageReports();
      return;
    }
    const updatePayload = {
      status,
      expert_notes: expertNotes,
      verdict_reason: verdictReason,
      expert_category: reviewCategory,
      reviewedBy:      auth.user.id,
      reviewedByEmail: auth.user.email || '',
      reviewedAt
    };
    if (expertVerdict) updatePayload.expert_verdict = expertVerdict;
    if (status === 'Resolved') {
      updatePayload.resolvedAt = reviewedAt;
      updatePayload.remediation_plan = remediationPlan;
      updatePayload.safety_justification = safetyJust; updatePayload.safetyJustification = safetyJust;
    }

    await docRef.update(updatePayload);
    console.log('[SuriinAI Expert] Review submitted for report:', reviewId);


    // ── Trigger server-side email + in-app notification ──────────────────
    try {
      if (!reviewReport.is_demo) {
        const token = await window.suriinSession.accessToken();
        const res = await fetch('/api/update-report-status', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            report_id:    reviewId,
            status:       'Resolved',
            verdict_reason: verdictReason,
            expert_verdict: expertVerdict
          })
        });
        if (res.ok) {
          console.log('[SuriinAI Expert] Server-side resolution notification triggered.');
        } else {
          console.warn('[SuriinAI Expert] Server returned non-OK for notification:', res.status);
        }
      }
      } catch (apiErr) {
        // Non-blocking — PostgreSQL already saved; email is best-effort
        console.warn('[SuriinAI Expert] Server notification failed (non-blocking):', apiErr);
    }

    // ── Update local cache so the table re-renders correctly ───────────────
    reviewReport.status             = status;
    reviewReport.expert_notes       = expertNotes;
    reviewReport.expertNotes        = expertNotes; // fallback for any remaining readers
    reviewReport.verdict_reason     = verdictReason;
    reviewReport.expert_verdict     = expertVerdict;
    reviewReport.expertVerdict      = expertVerdict;
    reviewReport.reviewedAt         = reviewedAt;
    if (status === 'Resolved') {
      reviewReport.resolvedAt      = reviewedAt;
      if (!reviewReport.firstResolvedAt) reviewReport.firstResolvedAt = reviewedAt;
    }
    const histLocal = Array.isArray(reviewReport.resolutionHistory) ? reviewReport.resolutionHistory : [];
    histLocal.push({ expertId: auth.user.id, status, timestamp: reviewedAt, verdict: expertVerdict, notes: expertNotes, assigned_to: reviewReport.assigned_to || '', assigned_email: reviewReport.assigned_email || '' });
    reviewReport.resolutionHistory = histLocal;
    if (status === 'Resolved' && remediationPlan) reviewReport.remediationPlan = remediationPlan;
    if (status === 'Resolved' && safetyJust) {
      reviewReport.safety_justification = safetyJust;
      reviewReport.safetyJustification  = safetyJust;
    }

    showDashboardToast('Verdict Submitted: Case resolved.', 'success');
    if(selectedReportId===reviewId) closeReviewModalUI();

    // Refresh data in background to keep UI snappy
    loadTriageReports();
    loadResolvedTodayCount();
    setTimeout(renderStats, 0);
  } catch (err) {
    console.error('[SuriinAI Expert] Failed to submit review:', err);
    showModalToast('Review was not saved. The assignment or case status may have changed. Reopen the case before trying again.', 'error');
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px;"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
        Submit verdict
      `;
    }
  }
}


function buildRiskBadge(score) {
  const pct = Math.round(score * 100);
  let cls = 'badge--safe';

  if (pct >= 85) cls = 'badge--critical';
  else if (pct >= 40) cls = 'badge--warning';

  return `<span class="badge ${cls}">${pct}/100</span>`;
}

function buildThreatBadge(report) {
  return `<span class="badge" title="Recorded overall risk score, not a probability">${escapeHtml(ExpertAssessment.label(report))}</span>`;
}

function buildRiskFactorHtml(report) {
  const rows = [];
  if (report.matched_company) {
    rows.push(
      `<div class="risk-factor-row">` +
      `<span class="risk-factor-badge risk-factor-badge--watchlist">SEC Watchlist</span>` +
      `<span class="risk-factor-value">${escapeHtml(String(report.matched_company))}</span>` +
      `</div>`
    );
  }
  if (Array.isArray(report.trigger_tokens) && report.trigger_tokens.length) {
    const tokens = report.trigger_tokens.filter(Boolean);
    if (tokens.length) {
      rows.push(
        `<div class="risk-factor-row">` +
        `<span class="risk-factor-badge risk-factor-badge--ai">AI Flagged</span>` +
        `<span class="risk-factor-value">${escapeHtml(tokens.join(', '))}</span>` +
        `</div>`
      );
    }
  }
  if (!rows.length) {
    const aiVerdict = String(report.ai_verdict || '').toUpperCase();
    const aiConf = report.ai_confidence ? `${Math.round(report.ai_confidence * 100)}%` : null;
    if (aiVerdict === 'WARNING' || aiVerdict === 'SUSPICIOUS' || aiVerdict === 'CRITICAL') {
      const detail = aiConf ? `Suspicious Pattern (${aiConf})` : 'Suspicious Pattern';
      rows.push(
        `<div class="risk-factor-row">` +
        `<span class="risk-factor-badge risk-factor-badge--ai">AI Flagged</span>` +
        `<span class="risk-factor-value">${escapeHtml(detail)}</span>` +
        `</div>`
      );
    } else if (report.heuristics || report.risk_factors) {
      rows.push(`<div class="risk-factor-row"><span class="risk-factor-value">${escapeHtml(report.heuristics || report.risk_factors)}</span></div>`);
    }
  }
  if (!rows.length) return 'No risk factors provided.';
  return `<div class="risk-factor-list">${rows.join('')}</div>`;
}

function buildRiskFactorPills(report) {
  let arr = [];

  if (report.matched_company) arr.push('SEC Watchlist');
  if (Array.isArray(report.trigger_tokens) && report.trigger_tokens.length) {
    arr.push('AI Flagged');
  }
  if (!arr.length) {
    const raw = report.risk_factors || report.riskFactors || report.heuristics || report.factors || '';
    if (Array.isArray(raw)) arr = raw.slice();
    else if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) arr = parsed;
        else arr = raw.split(/[,;|]/).map(s => s.trim()).filter(Boolean);
      } catch (_) {
        arr = raw.split(/[,;|]/).map(s => s.trim()).filter(Boolean);
      }
    }
  }

  if (!arr.length) return '<span class="text-muted">No factors</span>';

  const visible = arr.slice(0, 2).map((f) => `<span class="pill" title="${escapeHtml(f)}">${escapeHtml(f)}</span>`).join('');
  const remaining = arr.length - 2;
  if (remaining > 0) {
    const moreList = arr.slice(2).join(', ');
    return `${visible}<span class="pill pill--more" title="${escapeHtml(moreList)}">+${remaining} more</span>`;
  }

  return visible;
}


function buildStatusBadge(status) {
  const normalized = normalizeStatus(status);

  if (normalized === 'Under Investigation') {
    return '<span class="badge badge--investigating">Under Investigation</span>';
  }

  if(normalized==='Dismissed') return '<span class="badge">Dismissed</span>';
  if (normalized === 'Resolved') {
    return '<span class="badge badge--reviewed">Resolved</span>';
  }

  return '<span class="badge badge--pending">Unassigned</span>';
}

function normalizeStatus(status) {
  const s = String(status || 'Unassigned');
  if (['pending','unassigned'].includes(s.trim().toLowerCase())) return 'Unassigned';
  if (['under review','investigating','under investigation','reviewing'].includes(s.trim().toLowerCase())) return 'Under Investigation';
  if (['resolved','confirmed','reviewed'].includes(s.toLowerCase())) return 'Resolved';
  if(s.toLowerCase()==='dismissed')return 'Dismissed';
  return s;
}

function extractPlatform(url) {
  if (!url) return '—';
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, '');
    return hostname;
  } catch {
    return '—';
  }
}

function getPlatformIcon(platformName) {
  if (!platformName) return '🔗';
  
  const name = String(platformName).toLowerCase();
  
  // Map platform names to icons
  if (name.includes('facebook') || name.includes('messenger')) return '📘';
  if (name.includes('instagram')) return '📷';
  if (name.includes('whatsapp')) return '💬';
  if (name.includes('sms') || name.includes('text')) return '📱';
  if (name.includes('email') || name.includes('gmail')) return '✉️';
  if (name.includes('twitter') || name.includes('x.com')) return '𝕏';
  if (name.includes('tiktok')) return '🎵';
  if (name.includes('dating') || name.includes('bumble') || name.includes('hinge')) return '💕';
  if (name.includes('telegram')) return '✈️';
  if (name.includes('discord')) return '🎮';
  if (name.includes('reddit')) return '🔴';
  if (name.includes('linkedin')) return '💼';
  if (name.includes('snapchat')) return '👻';
  
  return '🔗'; // Default link icon
}

function isRootDomainUrl(url) {
  if (!url) return false;
  try {
    const urlObj = new URL(url);
    const path = urlObj.pathname;
    return path === '/' || path === '';
  } catch {
    return false;
  }
}

function normalizeRisk(score) {
  const n = Number(score || 0);
  if (Number.isNaN(n)) return 0;
  return n > 1 ? Math.min(1, n / 100) : Math.max(0, n);
}

function formatDate(isoString) {
  if (!isoString) return '—';
  try {
    const d = new Date(isoString);
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return isoString;
  }
}

function toMillis(value) {
  const date = new Date(value || 0);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function getRoleHome(role) {
  if (role === 'admin') return '/admin-dashboard';
  if (role === 'expert') return '/expert-dashboard';
  return '/user-dashboard';
}

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}

function ensureOverlayHidden() {
  const overlay = document.getElementById('loading-overlay');
  if (overlay) overlay.classList.add('hidden');
}

function escapeHtml(input) {
  return String(input || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderResolutionHistory(_entries) {
}

/**
 * showModalToast — shows a transient feedback message inside the review
 * modal footer area so the expert sees it without the modal closing.
 * Falls back to showDashboardToast if the modal anchor is not present.
 */
function showModalToast(message, type = 'info') {
  // Try to inject into the modal footer so it's visible while the modal is open
  const footer = document.querySelector('#review-modal .modal-footer');
  if (footer) {
    // Remove any existing inline toast first
    const existing = footer.querySelector('.modal-inline-toast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.className = `modal-inline-toast toast toast--${type}`;
    toast.style.cssText = 'flex: 1 1 100%; order: -1; margin-bottom: var(--space-sm); text-align: center;';
    toast.setAttribute('role', 'alert');
    toast.textContent = message;
    footer.prepend(toast);
    toast.scrollIntoView({block: 'nearest', behavior: 'smooth'});

    setTimeout(() => {
      toast.classList.add('removing');
      toast.addEventListener('animationend', () => toast.remove(), { once: true });
    }, 4000);
    return;
  }
  // Fallback to page-level toast
  showDashboardToast(message, type);
}

/**
 * showDashboardToast — page-level toast using #toast-container.
 * Creates the container on-the-fly if it doesn't exist in the DOM.
 */
function showDashboardToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.style.cssText = `
      position: fixed;
      top: 20px;
      right: 20px;
      z-index: 99999;
      display: flex;
      flex-direction: column;
      gap: 8px;
    `;
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  const bgColor = type === 'success' ? '#22c55e' : type === 'error' ? '#ef4444' : '#6C63FF';
  toast.style.cssText = `
    background: ${bgColor};
    color: white;
    padding: 12px 20px;
    border-radius: 8px;
    font-size: 14px;
    font-weight: 500;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    opacity: 0;
    transform: translateX(100%);
    transition: all 0.3s ease;
    max-width: 400px;
    word-wrap: break-word;
  `;
  toast.setAttribute('role', 'alert');
    toast.textContent = message;
  container.appendChild(toast);

  // Animate in
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      toast.style.opacity = '1';
      toast.style.transform = 'translateX(0)';
    });
  });

  // Remove after 3 seconds
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

async function loadAllReports() {
  const db = window.__suriinRecords;
  if (!db) {
    console.error('[SuriinAI Expert] PostgreSQL not available.');
    return;
  }

  try {
    const querySnapshot = await db.table('scam_reports').all();
    allReports = querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
  } catch (err) {
    console.warn('[SuriinAI Expert] Failed to load all reports for analytics:', err);
    allReports = [];
  }
}

function normalizePlatform(report) {
  if (report.platform) return String(report.platform);

  const url = String(report.url || '').trim();
  if (!url) return 'Unknown';

  try {
    const host = new URL(url).hostname.toLowerCase();

    if (host.includes('facebook')) return 'Facebook';
    if (host.includes('messenger')) return 'Messenger';
    if (host.includes('instagram')) return 'Instagram';
    if (host.includes('tiktok')) return 'TikTok';
    if (host.includes('sms') || host.includes('message')) return 'SMS';
    if (host.includes('whatsapp')) return 'WhatsApp';
    if (host.includes('mail') || host.includes('gmail')) return 'Email';

    return host.replace(/^www\./, '') || 'Unknown';
  } catch (_) {
    return 'Unknown';
  }
}

async function loadAnalytics() {
  const db = window.__suriinRecords;
  if (!db) {
    console.error('[SuriinAI Expert] PostgreSQL not available.');
    return;
  }

  try {
    const platformCounts = {};
    allReports.forEach((report) => {
      const platform = normalizePlatform(report);
      platformCounts[platform] = (platformCounts[platform] || 0) + 1;
    });

    renderAnalyticsStats();
    renderAnalyticsChart(platformCounts);
  } catch (err) {
    console.error('[SuriinAI Expert] Failed to load analytics:', err);
  }
}

function renderAnalyticsStats() {
  const totalScams = allReports.length;
  const pending = allReports.filter((r) => r.status === 'Pending').length;
  const resolved = allReports.filter((r) => r.status === 'Resolved').length;

  setText('stat-analytics-total-scams', String(totalScams));
  setText('stat-analytics-pending', String(pending));
  setText('stat-analytics-resolved', String(resolved));
}

function renderAnalyticsChart(platformCounts) {
  const canvas = document.getElementById('analytics-platform-pie-chart');
  if (!canvas || typeof Chart === 'undefined') return;

  const labels = Object.keys(platformCounts).sort();
  const values = labels.map((label) => platformCounts[label]);

  if (!labels.length) {
    labels.push('No Data');
    values.push(1);
  }

  if (platformChart) {
    platformChart.destroy();
  }

  platformChart = new Chart(canvas, {
    type: 'pie',
    data: {
      labels,
      datasets: [{
        label: 'Reports',
        data: values,
        backgroundColor: [
          '#3B82F6', '#F59E0B', '#10B981', '#EF4444',
          '#06B6D4', '#8B5CF6', '#EC4899', '#64748B'
        ],
        borderColor: '#0B0E17',
        borderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            color: '#F3F4F6',
            padding: 16,
            boxWidth: 14
          }
        },
        tooltip: {
          backgroundColor: 'rgba(0, 0, 0, 0.8)',
          titleColor: '#F3F4F6',
          bodyColor: '#D1D5DB',
          borderColor: 'rgba(255, 255, 255, 0.2)',
          borderWidth: 1
        }
      }
    }
  });
}

let expertReleaseBusy=false;
async function openExpertRelease(){
 const releaseId=selectedReportId;
 let releaseSnapshot;
 try{const doc=await window.__suriinRecords.table('scam_reports').record(selectedReportId).get();releaseSnapshot=doc.data();if(!releaseSnapshot||releaseSnapshot.assigned_to!==window.__suriinAuth.user.id||['resolved','reviewed','dismissed','confirmed'].includes(String(releaseSnapshot.status).toLowerCase()))throw Error();}catch{showModalToast('Case unavailable or no longer assigned to you.','error');return;}
 const dialog=document.getElementById('expert-release-dialog');dialog.oncancel=event=>{if(expertReleaseBusy)event.preventDefault();};
 document.getElementById('expert-release-form').reset();document.getElementById('expert-release-feedback').textContent='';
 const releaseTemplates={
  'Outside my expertise':'This case requires expertise in [area] because [case detail].',
  'Unable to continue':'I cannot complete this review because [reason]. The next reviewer should check [detail].'
 };
 const explanation=document.getElementById('expert-release-other');
 explanation.removeAttribute('aria-invalid');
 explanation.oninput=()=>{explanation.removeAttribute('aria-invalid');document.getElementById('expert-release-feedback').textContent='';};
 document.getElementById('expert-release-reason').onchange=event=>{
  explanation.value=releaseTemplates[event.target.value]||'';
  explanation.focus();
 };
 document.getElementById('expert-release-cancel').onclick=()=>dialog.close();
 document.getElementById('expert-release-form').onsubmit=async event=>{
  event.preventDefault();if(expertReleaseBusy)return;
  const reason=explanation.value.trim();
  const feedback=document.getElementById('expert-release-feedback');
  if(/\[[^\]]+\]/.test(reason)){feedback.textContent='Replace the template placeholders with your case details.';explanation.setAttribute('aria-invalid','true');explanation.focus();return;}
  if(reason.length<12||reason.length>1000){feedback.textContent='Enter a release explanation of 12 to 1000 characters.';explanation.setAttribute('aria-invalid','true');explanation.focus();return;}
  expertReleaseBusy=true;document.getElementById('expert-release-confirm').disabled=true;document.getElementById('expert-release-cancel').disabled=true;
  try{
   const r=releaseSnapshot;
   const {error}=await window.__suriinSupabase.rpc('case_review_action',{p_id:releaseId,p_reason:reason,p_category:null,p_action:'release_request',p_version:r.review_revision||''});
   if(error)throw error;
  }catch(error){
   feedback.textContent=error.code==='PGRST202'||error.message==='Unknown review action'
    ? 'Release requests are unavailable. Ask your administrator to install the current case review migration.'
    : error.message || 'The request could not be sent. Refresh the case and try again.';
   return;
  }
  finally{expertReleaseBusy=false;document.getElementById('expert-release-confirm').disabled=false;document.getElementById('expert-release-cancel').disabled=false;}
   dialog.close();closeReviewModalUI();selectedReport=null;selectedReportId=null;
   document.getElementById('submit-review-btn').disabled=true;
   showDashboardToast('Release requested. Your supervisor can now review it.','success');
   Promise.allSettled([loadTriageReports(),renderStats()]);
 };
 dialog.showModal();
}

async function saveExpertInvestigation(){
 const id=selectedReportId,auth=window.__suriinAuth,button=document.getElementById('expert-save-notes'),status=document.getElementById('expert-save-status');
 if(!id||!auth?.user||button.disabled)return;
 const notes=document.getElementById('modal-expert-notes').value.trim();
 const category=document.getElementById('expert-category')?.value.trim()||null;
 const safety=document.getElementById('modal-safety-justification')?.value.trim()||'';
 const actions=document.getElementById('modal-remediation-plan')?.value.trim()||'';
 if (/\[(?:verified evidence and independent source|checks performed and findings)\]/.test(safety)) { showModalToast('Complete the justification template with verified evidence before saving.', 'error'); return; }
 if (actions && actions === document.getElementById('modal-remediation-plan')?.dataset?.templateText?.trim()) { showModalToast('Edit the recommended-actions template to address this case before saving.', 'error'); return; }
 button.disabled=true;status.textContent='Saving…';
 try{
  const ref=window.__suriinRecords.table('scam_reports').record(id),doc=await ref.get();
  if(!doc.exists||doc.data().assigned_to!==auth.user.id||['resolved','reviewed','dismissed','confirmed'].includes(String(doc.data().status).toLowerCase()))throw Error('Assignment changed');
  await ref.update({expert_notes:notes,expert_category:category,safety_justification:safety,remediation_plan:actions});
  if(selectedReportId===id){selectedReport.expert_notes=notes;selectedReport.expert_category=category;selectedReport.safety_justification=safety;selectedReport.remediation_plan=actions;status.textContent='Investigation saved. Case remains open.';}
 }catch{status.textContent='Could not save. Reopen the case to check your assignment.';}
 finally{button.disabled=false;}
}
