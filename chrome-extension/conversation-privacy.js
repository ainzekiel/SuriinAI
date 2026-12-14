/* Local-only redaction. Never send the name dictionary or original DOM records. */
(() => {
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function redactor(records = []) {
    const names = new Set();
    const ids = new Set();
    for (const r of records) {
      for (const value of [r.message_id, r.sender_id?.replace(/^sender:/,''), r.conversation_id]) {
        if (typeof value === 'string' && value.length >= 6) ids.add(value);
      }
      for (const name of [r.sender_name, ...(r.local_names || []), /^sender:(?!\d+$)(.+)$/.exec(r.sender_id || '')?.[1]]) {
        if (!name || /^(you|self|unknown)$/i.test(name)) continue;
        names.add(name);
        for (const part of name.split(/\s+/)) if (part.length > 1) names.add(part);
      }
    }
    const patterns = [...names].sort((a,b)=>b.length-a.length).map(name => new RegExp('(?<![\\p{L}\\p{N}])'+escape(name)+'(?![\\p{L}\\p{N}])','giu'));
    return function redact(value) {
      let text = String(value || '');
      // Keep suspicious domains available for link analysis, but remove platform identity URLs.
      text = text.replace(/(?:https?:\/\/)?(?:www\.)?(?:m\.)?(?:facebook\.com|messenger\.com|m\.me|fb\.com)\/[^\s<>]+/gi, '[platform link]');
      text = text.replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[email]').replace(/(?<!\w)@[\w.\-]+/g,'[handle]');
      for (const id of ids) text = text.split(id).join('[reference]');
      for (const pattern of patterns) text = text.replace(pattern,'[name]');
      // Explicit personal-name introductions and greetings, including names absent from sender metadata.
      text = text.replace(/\b(my name is|name\s*:|this is|I am|I'm|ako si|si|dear|hello|hi|hey|Mr\.?|Mrs\.?|Ms\.?|Dr\.?)\s+([\p{Lu}][\p{L}'’-]+(?:\s+[\p{Lu}][\p{L}'’-]+){0,3})/gu, '$1 [name]');
      text = text.replace(/\b(my name is|name\s*:|ako si)\s+[\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,2}/giu,'$1 [name]');
      text = text.replace(/\b[\p{Lu}][\p{Ll}'’-]+(?:\s+[\p{Lu}][\p{Ll}'’-]+){1,3}\b/gu,'[name]');
      text = text.replace(/\b\d{12,}\b/g,'[reference]');
      return text;
    };
  }
  function participantLabel(number) {
    let n = Number(number), label = '';
    while (n > 0) { n--; label = String.fromCharCode(65+n%26)+label; n = Math.floor(n/26); }
    return label || 'Unknown';
  }
  function origin(value) { try { return new URL(value).origin; } catch { return ''; } }
  function cleanTree(value, redact = redactor()) {
    if (typeof value === 'string') return redact(value);
    if (Array.isArray(value)) return value.map(item => cleanTree(item,redact));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,cleanTree(item,redact)]));
    return value;
  }
  function reportConversation(c) {
    if (c?.privacy_version !== 2) throw new Error('Please rescan this chat to create an anonymous report.');
    return {privacy_version:2, is_group:!!c.is_group, summary:c.summary || '', suspected_category:c.suspected_category || 'Unspecified',
      coverage:c.coverage, evidence_items:(c.evidence_items || []).map(r=>({message_id:r.message_id, sender_id:r.sender_id,
        message_number:r.message_number, participant_number:r.participant_number, order:r.order, direction:r.direction || 'incoming', text:r.text, sent_at:r.sent_at || null, delivery_channel:r.delivery_channel || null,
        support:(r.support || []).map(s=>({name:s.name || s.technique || s.source, text:s.text}))}))};
  }
  // Explicit field allowlist: never persist DOM locators, account names or platform IDs.
  function scanSnapshot(result) {
    const keys = new Set('final_risk_score risk_level display_status status explanation grounded_reasoning supported_category supported_signs reason scam_type scam_category model_warning model_warning_scope nlp_skipped url_skipped input_type layer_1_override registry_matches breakdown layer_1_list layer_2_url_score layer_3_nlp_score matched type source source_url checked_at updated_at entity_name matched_domain match_kind context techniques technique label name score confidence evidence indicators text start end source_message_id source_sender_id nlp_analysis scam_probability model_score is_calibrated is_scam scam_threshold threshold_source category_confidence category_probabilities model_version pipeline_version scanned_at checks business links message findings eligible_count url domain url_findings url_assessments flags detail analysis_scope target_message_id supporting_message_ids context_used included_context_count target_coverage truncation_status inference_mode conversational_capability message_ids'.split(' '));
    function pick(value, depth=0, parent='') {
      if(depth>9)throw new Error('Scan details exceed the report limit. Please scan fewer messages.');
      if(Array.isArray(value)){if(value.length>100)throw new Error('Too many findings for one report. Please scan fewer messages.');return value.map(v=>pick(v,depth+1,parent));}
      if(value && typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>keys.has(k)||parent==='category_probabilities').map(([k,v])=>[k,pick(v,depth+1,k)]));
      if(typeof value==='string'){if(value.length>12000)throw new Error('Scan details exceed the report limit.');return value;}
      return typeof value==='number'&&Number.isFinite(value)||typeof value==='boolean'||value===null?value:null;
    }
    if(!result || typeof result.final_risk_score!=='number')return null;
    return {version:1, ...pick(result), assessments:(result.conversation?.assessments||[]).slice(0,60).map(r=>pick(r))};
  }
  globalThis.SuriinPrivacy = {redactor, origin, cleanTree, reportConversation, participantLabel, scanSnapshot};
})();
