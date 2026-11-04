(() => {
  let buffer, observer, timer, maximum, expiry, enabled = false, epoch = 0;
  let queue = [], running = false;
  const roots = new WeakMap(); 
  let visible = new Map();
  let collectedRecords = new Map();
  let diagnostic;
  const evidenceSessions = new Map();
  const renderedResults = new Map();
  function identity(root) {
    const owner = root.closest('[data-thread-id], [data-conversation-id]');
    const explicit = owner?.getAttribute('data-thread-id') || owner?.getAttribute('data-conversation-id');
    if (explicit) return `thread:${explicit}`;
    const link = root.querySelector('a[href*="/t/"], a[href*="/messages/"]');
    const routeId = path => path.match(/\/(?:e2ee\/)?t\/([^/]+)/)?.[1];
    const linkedId = link && routeId(new URL(link.href).pathname);
    if (linkedId) return `thread:${linkedId}`;
    // Main Messenger routes are stable; floating windows must never share this route key.
    if (!root.closest('[data-pagelet^="ChatTab"]') && /\/(?:messages\/)?t\//.test(location.pathname)) return `thread:${routeId(location.pathname)}`;
    if (!roots.has(root)) roots.set(root, `session:${crypto.randomUUID()}`);
    return roots.get(root);
  }
  async function reportKey(chat, message) {
    const input = new TextEncoder().encode(JSON.stringify([chat, message]));
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }
  function process() {
    clearTimeout(timer); clearTimeout(maximum); timer = maximum = null;
    if (!enabled) return;
    const nextVisible = new Map(), nextRecords = new Map();
    const threads = getActiveChatThreads({ onlyVisible: true, allThreads: true });
    let collected = 0, incoming = 0, unknown = 0;
    for (const root of threads) {
      const id = identity(root);
      const records = SuriinMessageCollector.collect(root, id, buffer.chats.get(id)?.records);
      nextRecords.set(id, new Map(records.map(r => [r.message_id,r])));
      collected += records.length;
      incoming += records.filter(r => r.direction === 'incoming').length;
      unknown += records.filter(r => r.direction === 'unknown').length;
      nextVisible.set(id, new Map(records.map(r => [r.message_id, r.node])));
      const plain = records.map(({ node, ...r }) => r);
      // Explicitly enabling Auto Scan also assesses the currently visible
      // incoming messages, not just messages arriving after activation.
      if (!buffer.chats.has(id)) buffer.reconcile(id, []);
      // Put newly discovered/current messages ahead of older queued work.
      // Each snapshot still contains only its own preceding context.
      queue.unshift(...buffer.reconcile(id, plain).reverse());
      for (const record of records) {
        if (!buffer.chats.get(id)?.results.has(record.message_id)) {
          record.node.querySelector('[data-suriin-auto-result]')?.remove();
          globalThis.SuriinBubbleRenderer?.clear?.(record.node);
          renderedResults.delete(id + '|' + record.message_id);
        }
        const cached = renderedResults.get(id + '|' + record.message_id);
        if (cached && buffer.chats.get(id)?.results.has(record.message_id) &&
            !(globalThis.SuriinBubbleRenderer?.has?.(record.node) || record.node.querySelector('[data-suriin-bubble-icon]'))) {
          globalThis.SuriinBubbleRenderer?.render(record.node, cached.result, cached.text);
        }
      }
    }
    visible = nextVisible; collectedRecords = nextRecords;
    if (diagnostic) {
      const label = `Suriin Auto: ${threads.length} chats, ${collected} messages, ${incoming} incoming, ${unknown} unidentified. ${renderedResults.size} flagged results; ${queue.length} queued.`;
      if (diagnostic.textContent !== label) diagnostic.textContent = label;
    }
    void drain();
  }
  function schedule() {
    if (!enabled) return;
    clearTimeout(timer); timer = setTimeout(process, buffer.options.debounce);
    if (!maximum) maximum = setTimeout(process, buffer.options.maxWait);
  }
  async function drain() {
    if (running) return;
    running = true;
    const generation = epoch;
    try {
      while (enabled && generation === epoch && queue.length) {
        const snapshot = queue.shift();
        if (!buffer.valid(snapshot)) continue;
        // Raw platform identities stay in this content script. Every request has fresh aliases.
        const scanToken = crypto.randomUUID(), refs = new Map();
        const anonymous = SuriinConversationReview.anonymize([...snapshot.context, snapshot.target].map(r => ({...r, sender_name:collectedRecords.get(snapshot.conversation_id)?.get(r.message_id)?.sender_name})), scanToken, refs);
        const wireRecords = anonymous.messages.map(({local_ref, ...record}) => ({...record, revision:'1'}));
        const target = wireRecords.at(-1);
        const wire = {request_id:scanToken, conversation_id:scanToken, target_message_id:target.message_id,
          target_revision:'1', context_version:'1', pipeline_version:snapshot.pipeline_version,
          inference_mode:'supported_context', target, context:wireRecords.slice(0,-1)};
        let result;
        try { result = await chrome.runtime.sendMessage({action:'SCAN_CONVERSATION_TARGET', snapshot:wire}); }
        catch { result = null; }
        if (!enabled || generation !== epoch) break;
        process();
        if (!result?.success || ['request_id','conversation_id','target_message_id','target_revision','context_version'].some(k => result[k] !== wire[k])) continue;
        result = SuriinPrivacy.cleanTree(result, anonymous.redact);
        const localResult = {...result};
        for (const key of ['request_id','conversation_id','target_message_id','target_revision','context_version']) localResult[key] = snapshot[key];
        if (!buffer.accept(snapshot, localResult)) continue;
        const node = visible.get(snapshot.conversation_id)?.get(snapshot.target_message_id);
        if (!node?.isConnected) continue;
        const supportIds = new Set([target.message_id, ...(result.supporting_message_ids || [])]);
        const signals = [...(result.evidence || []), ...(result.indicators || []), ...(result.registry_matches || [])];
        const evidence = anonymous.messages.filter(r => supportIds.has(r.message_id)).map(r => ({...r,
          support:signals.filter(signal => signal.source_message_id === r.message_id)}));
        result.conversation = {privacy_version:2, scan_token:scanToken, is_group:new Set([...collectedRecords.get(snapshot.conversation_id).values()].filter(r=>r.direction === 'incoming').map(r=>r.sender_id)).size > 1,
          report_keys:[await reportKey(snapshot.conversation_id, snapshot.target_message_id)], target_message_id:target.message_id, messages:evidence, evidence_items:evidence, coverage:{analyzed:1, submitted:1, failed:0,
            text_omitted:result.target_coverage === 'partial', context_used:false,
            history_used:result.context_used === true, context_count:result.context_used ? result.included_context_count : 0}};
        evidenceSessions.set(scanToken, {snapshot, refs, redact:anonymous.redact, location:location.href});
        while (evidenceSessions.size > 50) evidenceSessions.delete(evidenceSessions.keys().next().value);
        node.querySelector('[data-suriin-auto-result]')?.remove();
        const renderBubble = globalThis.SuriinBubbleRenderer?.render ||
          (typeof applyBubbleRiskUI === 'function' ? applyBubbleRiskUI : null);
        if (renderBubble && typeof SuriinRisk !== 'undefined') {
          const analysis = result.nlp_analysis;
          const contextNote = '';
          const presented = SuriinRisk.normalize({
            ...result,
            text:target.text,
            message: contextNote + (result.explanation || ''),
            ai_scan: {
              status: result.nlp_skipped ? 'NOT_EVALUATED' : result.model_warning ? 'SUSPICIOUS' : 'CLEAN',
              detail: contextNote + (analysis?.explanation || result.explanation || ''),
              model_score: analysis?.scam_probability,
              scam_threshold: analysis?.scam_threshold,
              techniques: result.techniques || [], evidence: result.evidence || [],
              indicators: result.indicators || [], trigger_tokens: []
            }
          });
          if (['warning', 'critical'].includes(presented.status)) {
            renderedResults.set(snapshot.conversation_id + '|' + snapshot.target_message_id, { result: presented, text: snapshot.target.text });
            try {
              renderBubble(node, presented, snapshot.target.text);
            } catch (error) {
              console.error('[SuriinAI] Failed to render flagged message:', error);
              if (diagnostic) diagnostic.textContent = 'Suriin Auto: scan flagged, but display failed: ' + error.message;
            }
          }
          // Use the existing icon/modal presentation instead of a second card.
          continue;
        }

      }
    } finally { running = false; if (enabled && queue.length) void drain(); }
  }
  function start() {
    if (enabled) return;
    enabled = true; epoch++;
    buffer = new SuriinConversation.Buffer({ scanExisting: true, debounce: 150, maxWait: 500 });
    diagnostic = document.createElement('div');
    diagnostic.dataset.suriinAutoResult = 'status';
    diagnostic.style.cssText = 'position:fixed;bottom:8px;left:8px;z-index:2147483647;max-width:360px;padding:8px;background:#201537;color:white;font:12px/1.4 Arial;border-radius:6px;pointer-events:none';
    document.body.append?.(diagnostic);
    observer = new MutationObserver(mutations => {
      if (mutations.some(m => !m.target.closest?.('[data-suriin-auto-result]') &&
          !(m.type === 'childList' && [...m.addedNodes, ...m.removedNodes].every(n => n.nodeType === 1 && n.matches('[data-suriin-auto-result]'))))) schedule();
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['data-message-id', 'data-mid', 'data-sender-id', 'data-deleted', 'aria-label', 'data-thread-id'] });
    // Reconcile delayed Messenger hydration and restore indicators removed by
    // React even when no new chat message arrives. Cached results avoid rescans.
    expiry = setInterval(() => { buffer.expire(); process(); }, 2000);
    process();
  }
  function stop() {
    enabled = false; epoch++; observer?.disconnect(); clearTimeout(timer); clearTimeout(maximum); clearInterval(expiry);
    timer = maximum = null; queue = []; buffer?.clear(); visible.clear(); collectedRecords.clear();
    document.querySelectorAll('[data-suriin-auto-result]').forEach(n => n.remove());
    diagnostic = null;
    renderedResults.clear(); evidenceSessions.clear();
  }
  function session(token) {
    const entry = evidenceSessions.get(token);
    return enabled && entry?.location === location.href && visible.has(entry.snapshot.conversation_id) && buffer.valid(entry.snapshot) ? entry : null;
  }
  function locate(ref, token) {
    process();
    const entry = session(token), record = entry?.refs.get(ref);
    if (!record) return null;
    const node = visible.get(entry.snapshot.conversation_id)?.get(record.message_id);
    return node?.isConnected ? {node, record} : null;
  }
  globalThis.SuriinAutoConversation = {identity, reportKey, start, stop, process, isCurrent:token => !!session(token), locate,
    redactReport(token, payload) { const entry=session(token); return entry ? SuriinPrivacy.cleanTree(payload,entry.redact) : null; }};
})();
