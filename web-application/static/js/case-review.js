/* Case corrections keep the existing reference and preserve completed decisions. */
(() => {
  const templates = {
    'Duplicate report': 'This submission duplicates case [reference]. Both reports describe [matching details].',
    'Insufficient evidence': 'The submitted material shows [observation]. A verdict requires [missing evidence].',
    'Outside scope': 'This report concerns [issue]. It falls outside scam assessment because [reason].'
  };
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }
  function sender(report) {
    const value = String(report.source_identifier || '').trim();
    return !value || /^(unknown suspect|anonymous participant)$/i.test(value) ? 'Anonymous' : value;
  }
  function summary(host, report) {
    host.append(element('p', 'Message sender: ' + sender(report)));
    for (const previous of report.decision_history || []) {
      const detail = element('details');
      detail.append(element('summary', 'Previous decision · ' + (previous.expert_verdict || previous.expertVerdict || previous.status)),
        element('p', 'Reopened ' + new Date(previous.reopened_at).toLocaleString()),
        element('p', previous.verdict_reason || previous.safety_justification || 'No explanation recorded.'));
      host.append(detail);
    }
  }
  function controls(host, report, role, uid) {
    host.replaceChildren();
    const closed = ['resolved','reviewed','dismissed','confirmed'].includes(String(report.status).toLowerCase());
    if (report.reopen_request || report.release_request) {
      const status=element('aside');
      status.className='case-request-status';
      status.setAttribute('role','status');
      status.textContent=report.reopen_request?'Reopening request pending — waiting for administrator review.':'Release request pending — waiting for administrator approval. The current assignment remains in place.';
      host.append(status);
    }
    const reviewer = !!uid && [report.assigned_to,report.reviewedBy,report.reviewed_by,report.resolved_by_uid].includes(uid);
    let actions = [];
    if (role === 'admin' && closed) actions = report.reopen_request ? ['reopen','decline'] : ['reopen'];
    if (role === 'expert' && closed && reviewer && !report.reopen_request) actions = ['request'];
    if (role === 'expert' && !!uid && !closed && !report.release_request && uid === report.assigned_to) actions = ['dismiss'];
    if(report.release_request && role==='admin' && !closed) actions=['release_approve','release_decline'];
    if(!actions.length)return;
    const dismissing=actions[0]==='dismiss';
    const release=actions[0]==='release_approve';
    const pending=release||!!report.reopen_request;
    const labels={dismiss:'Dismiss case',request:'Request reopening',reopen:pending?'Approve reopening':'Reopen investigation',decline:'Reject reopening',release_approve:'Approve release',release_decline:'Reject release'};
    const box=element('section'),note=element('textarea'),category=element('select'),feedback=element('p');
    const opensDialog=!pending && !dismissing;
    let dialog;
    if(opensDialog){
      const launch=element('button',labels[actions[0]]);
      launch.type='button';launch.className='btn btn--primary btn--sm';
      dialog=element('dialog');dialog.className='case-action-dialog';
      dialog.setAttribute('aria-label',labels[actions[0]]);
      launch.onclick=()=>{feedback.textContent='';dialog.showModal();note.focus();};
      dialog.oncancel=event=>{if(box.getAttribute('aria-busy')==='true')event.preventDefault();};
      host.append(launch,dialog);dialog.append(box);
    }

    if(!dismissing && !pending)box.append(element('h3',release?'Release request':pending?'Reopening request':'Reopen investigation'));
    const choices=dismissing?templates:{
      'Incorrect decision':'I believe the previous decision needs correction because [specific mistake].',
      'Overlooked evidence':'The previous review overlooked [evidence]. This matters because [reason].'
    };
    if(!pending){
      const cap=element('label','Quick template (optional)');
      category.append(element('option','Write your own explanation'));
      for(const key of Object.keys(choices))category.append(element('option',key));
      category.onchange=()=>{note.value=choices[category.value]||'';};
      cap.append(category);box.append(cap);
    }
    if(dismissing){
      const hint=element('p','Explain why the case should close without a finding. Include the evidence or limitation behind your decision.');
      hint.className='verdict-template-help';box.append(hint);
    }
    const caption=element('label',dismissing?'Closure explanation':pending?'Reason for your decision':'Reason for reopening');
    note.className='form-input';note.rows=3;note.maxLength=1200;note.required=true;
    caption.append(note);box.append(caption);
    const toolbar=element('div');toolbar.className='workflow-buttons';
    feedback.className='workflow-feedback';feedback.id='case-action-feedback';
    note.setAttribute('aria-describedby',feedback.id);
    note.oninput=()=>{feedback.textContent='';note.removeAttribute('aria-invalid');};
    box.append(feedback,toolbar);
    if(pending && role==='admin'){
      const badge=host.querySelector('.case-request-status');
      if(badge)box.prepend(badge);
    }
    if(!opensDialog)host.append(box);
    else {
      const cancel=element('button','Keep case closed');
      cancel.type='button';cancel.className='btn btn--ghost';
      cancel.onclick=()=>{dialog.close();category.selectedIndex=0;note.value='';};
      toolbar.append(cancel);
    }
    feedback.setAttribute('role','status');
    for(const action of actions){
      const button=element('button',labels[action]);button.type='button';
      button.className=action.includes('decline')?'btn btn--ghost':'btn btn--primary';
      if(dismissing){button.dataset.submitDismiss='';button.style.display='none';}
      toolbar.append(button);
      button.onclick = async () => {
        const reason = note.value.trim();

        if (!reason || (!dismissing && reason.length<12) || /\[[^\]]+\]/.test(reason)) {
          feedback.textContent=!reason?'Enter the '+caption.firstChild.textContent.toLowerCase()+' before submitting.':reason.length<12&&!dismissing?'Enter at least 12 characters.':'Replace the template placeholders with your case details.';
          note.setAttribute('aria-invalid','true');note.focus();
          if(dismissing && typeof showModalToast==='function')showModalToast(feedback.textContent,'error');
          return;
        }
        box.setAttribute('aria-busy','true');
        box.querySelectorAll('button').forEach(b=>b.disabled=true);feedback.textContent='';
        try {
          const {error}=await window.__suriinSupabase.rpc('case_review_action',{p_id:report.id,p_action:action,p_category:action==='dismiss'?(Object.hasOwn(templates,category.value)?category.value:'Other'):null,p_reason:reason,p_version:report.review_revision||''});
          if(error)throw error;
          const result=element('p',{dismiss:'Case dismissed. The closure explanation is available in Case History.',request:'Reopening request sent to the supervisor.',reopen:'Case reopened and returned to the unassigned queue.',decline:'Request declined. The current decision remains in effect.',release_approve:'Assignment released.',release_decline:'Release request declined.'}[action]);
          result.setAttribute('role','status');
          const refresh=element('button','Refresh case list');refresh.type='button';refresh.className='btn btn--ghost btn--sm';refresh.onclick=()=>location.reload();
          dialog?.close();
          if(action==='request'){
            report.reopen_request=true;
            controls(host,report,role,uid);
            closeReviewModalUI();
            showDashboardToast(result.textContent,'success');
          }else host.replaceChildren(result,refresh);
          if(action==='dismiss'){
            const modal=host.closest('[role="dialog"], .modal-overlay');
            modal?.querySelectorAll('#submit-review-btn,#expert-save-notes,.verdict-toggle').forEach(control=>control.disabled=true);
          }
        } catch(error) {
          box.removeAttribute('aria-busy');
          feedback.textContent=error.code==='PGRST202'?'Case workflow is unavailable. Ask the administrator to apply the case review migration.':error.message||'Could not save. Refresh the case before retrying.';
          box.querySelectorAll('button').forEach(b=>b.disabled=false);
        }
      };
    }
  }
  // Old clients also posted a claim/review log after the database transition.
  // Pair each legacy event with at most one matching server event.
  function auditEvents(records) {
    const used=new Set();
    return records.filter(record=>{
      const action=record.action;
      if(action!=='CLAIM_REPORT' && action!=='REVIEW_REPORT')return true;
      const match=records.find(other=>{
        if(used.has(other.id)||!record.actorId||!record.targetId||other.actorId!==record.actorId||other.targetId!==record.targetId)return false;
        const transition=action==='CLAIM_REPORT'?other.action==='ASSIGNMENT_CLAIMED':
          other.action==='CASE_STATUS_CHANGED' && ['resolved','reviewed'].includes(String(other.metadata?.status).toLowerCase());
        const delay=Date.parse(record.timestamp)-Date.parse(other.timestamp);
        return transition && delay>=-1000 && delay<=15000;
      });
      if(match)used.add(match.id);
      return !match;
    });
  }
  window.CaseReview={summary,controls,auditEvents,auditLabel:(action,metadata={})=> action==='CASE_STATUS_CHANGED' && ['resolved','reviewed','confirmed'].includes(String(metadata.status||'').toLowerCase()) ? 'Report resolved' : action==='CASE_STATUS_CHANGED' && String(metadata.status||'').toLowerCase()==='dismissed' ? 'Report closed' : ({'ASSIGNMENT_CLAIMED': 'Claim report', 'CLAIM_REPORT': 'Claim report', 'RELEASE_ASSIGNMENT': 'Release case', 'CASE_STATUS_CHANGED': 'Case status changed', 'CASE_DISMISS': 'Dismiss case', 'CASE_REQUEST': 'Reopen case request', 'CASE_REOPEN': 'Reopen case', 'CASE_DECLINE': 'Reject reopen request', 'CASE_RELEASE_REQUEST': 'Release case request', 'CASE_RELEASE_APPROVE': 'Approve release request', 'CASE_RELEASE_DECLINE': 'Reject release request', 'REVIEW_REPORT': 'Review report'})[action]};
})();
