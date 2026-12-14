/* Manual conversation review: original records stay separate from model input. */
(() => {
  function normalizedTimestamp(value) {
    if(!value)return null;
    const n=typeof value==='number'||/^\d+$/.test(value)?Number(value):null;
    const date=new Date(n===null?value:n<100000000000?n*1000:n);
    return Number.isFinite(date.getTime())?date.toISOString():null;
  }
  function anonymize(records, scanToken, localMap) {
    const redact = SuriinPrivacy.redactor(records);
    const participants = new Map();
    const sorted = [...records].sort((a,b)=>a.order-b.order);
    let received = 0;
    const messages = sorted.map((r,index) => {
      if (r.direction === 'incoming' && !participants.has(r.sender_id)) participants.set(r.sender_id,participants.size+1);
      const participant = participants.get(r.sender_id) || 0;
      const number = r.direction === 'incoming' ? ++received : index+1;
      const local_ref = crypto.randomUUID();
      localMap.set(local_ref,r);
      return {message_id:`m${index+1}`, sender_id:r.direction === 'incoming' ? `participant_${participant}` : r.direction,
        message_number:number, participant_number:participant, order:index+1, direction:r.direction, deleted:!!r.deleted,
        text:redact(r.text), local_ref,
        sent_at: normalizedTimestamp(r.sent_at), delivery_channel:'Chat message'};
    });
    return {messages, is_group:participants.size>1, redact};
  }
  function prepare(records, limit = 60, budget = 12000) {
    const messages = records.map(({node, ...record}) => record).sort((a,b) => a.order-b.order);
    const eligible = messages.filter(r => r.direction === 'incoming' && !r.deleted);
    const selected = [];
    let chars = 0, budgetLimited = false;
    for (const record of eligible.slice(-limit).reverse()) {
      if (chars + record.text.length + 1 > budget) { budgetLimited = true; break; }
      selected.unshift(record); chars += record.text.length + 1;
    }
    const groups = new Map();
    for (const record of selected) {
      if (!groups.has(record.sender_id)) groups.set(record.sender_id, []);
      groups.get(record.sender_id).push(record);
    }
    return {messages, groups: [...groups.values()], coverage: {
      loaded: messages.length, eligible: eligible.length, submitted: selected.length, analyzed: 0,
      outgoing: messages.filter(r => r.direction === 'outgoing').length,
      unknown: messages.filter(r => r.direction === 'unknown').length,
      omitted: eligible.length-selected.length, failed: 0, text_omitted:budgetLimited, context_used:false,
      scope: 'Loaded messages in the active chat only, assessed by sender. Older unloaded history is not scanned.',
      truncation: eligible.length > selected.length ? 'Recent-message/character limit applied; omitted messages were not scanned.' : 'No collected incoming messages truncated.'
    }};
  }
  function evidence(records, result) {
    const items = [];
    const signals = [...(result.indicators || []), ...(result.evidence || [])];
    for (const signal of signals) {
      if (!signal.text?.trim()) continue;
      const input = Array.from(records.map(r => r.text).join('\n'));
      if (Number.isInteger(signal.start) && Number.isInteger(signal.end) && signal.start >= 0 &&
          signal.end > signal.start && input.slice(signal.start, signal.end).join('') === signal.text) {
        let offset = 0;
        for (const record of records) {
          // Backend offsets use Unicode code points, not JavaScript UTF-16 units.
          const chars = Array.from(record.text);
          const start = Math.max(0, signal.start-offset), end = Math.min(chars.length, signal.end-offset);
          if (end > start) {
            const excerpt = chars.slice(start,end).join('');
            if (excerpt.trim()) items.push({record, support:{...signal, text:excerpt, source_excerpt:signal.text}});
          }
          offset += chars.length+1;
        }
        continue;
      }
      const matches = records.filter(r => r.text.includes(signal.text));
      // Identical copies cannot be resolved to a particular message from text alone.
      if (matches.length === 1) items.push({record: matches[0], support: signal});
    }
    for (const match of result.registry_matches || []) {
      for (const record of records) {
        let supported = false;
        if (match.matched_domain) {
          const links = record.text.match(/https?:\/\/[^\s<>]+|(?:[a-z0-9-]+\.)+[a-z]{2,63}(?:[/?#][^\s<>]*)?/gi) || [];
          supported = links.some(link => {
            try { return new URL(link.includes('://') ? link : 'https://' + link).hostname.replace(/^www\./,'').toLowerCase() === match.matched_domain.toLowerCase(); } catch { return false; }
          });
        } else if (match.entity_name) supported = record.text.includes(match.entity_name);
        if (supported) items.push({record, support: {...match, text: match.matched_domain || match.entity_name, source:'registry'}});
      }
    }
    const byId = new Map();
    for (const {record, support} of items) {
      if (!byId.has(record.message_id)) byId.set(record.message_id, {...record, support: []});
      byId.get(record.message_id).support.push(support);
    }
    return [...byId.values()];
  }
  globalThis.SuriinConversationReview = {anonymize, prepare, evidence};
})();
