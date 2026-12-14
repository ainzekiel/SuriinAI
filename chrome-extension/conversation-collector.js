/* Conservative Messenger adapter: semantic metadata only; never bubble color/position.
 * Unrecognized markup remains unknown and cannot become an automatic target. */
(() => {
  const { hash } = SuriinConversation;
  const excluded = '[contenteditable="true"], [role="textbox"], textarea, input, nav, [role="navigation"], [data-suriin-auto-result], [data-suriin-bubble-icon], [data-testid*="reaction"], [data-testid*="receipt"], [role="status"], button, time';
  const rows = '[data-message-id], [data-mid], [role="row"], [role="message"]';
  const quotes = '[data-testid*="quoted"], [data-testid*="reply-preview"], blockquote';
  const nodeIdentities = new WeakMap();
  function parseAttribution(label) {
    const timed = label.match(/^At\s+.+?,\s*([^:]+):\s*/i);
    const sent = label.match(/^(.+?) sent(?: a message)?(?:[,:]|\s|$)/i);
    const by = label.match(/^(?:Message sent by|Sent by)\s+([^:]+?)(?::|$)/i);
    const name = (timed?.[1] || sent?.[1] || by?.[1] || '').trim();
    return name ? { name, self: /^(you|yourself|ikaw)$/i.test(name) } : null;
  }
  function collect(root, id, previous = new Map()) {
    const candidates = [...root.querySelectorAll(rows)].filter(n => !n.closest(excluded));
    const selected = candidates.filter(n => !candidates.some(other => other !== n && n.contains(other)));
    const occurrences = new Map();
    const records = [];
    for (const node of selected) {
      const senderNode = node.closest('[data-sender-id], [data-sender-name]') || node;
      // Messenger may put message attribution on a child or wrapping row.
      const attribution = [node, node.closest('[data-message-id]'), node.closest('[role="row"]'), ...node.querySelectorAll('[aria-label]')]
        .filter(Boolean).map(n => n.getAttribute('aria-label') || '')
        .find(label => parseAttribution(label));
      const label = attribution || node.getAttribute('aria-label') || '';
      const parsed = parseAttribution(label);
      const self = node.getAttribute('data-is-sent-by-me') === 'true' || node.getAttribute('data-direction') === 'outgoing' || parsed?.self;
      const named = parsed?.name;
      const sender = senderNode.getAttribute('data-sender-id') || senderNode.getAttribute('data-sender-name') || named;
      const incoming = node.getAttribute('data-direction') === 'incoming' || node.getAttribute('data-is-sent-by-me') === 'false' || (named && named !== 'You');
      const direction = self ? 'outgoing' : sender && incoming ? 'incoming' : 'unknown';
      const sender_id = self ? 'self' : sender ? `sender:${sender}` : 'unknown';
      const quoted = [...node.querySelectorAll(quotes)].map(q => ({ text: q.textContent.trim(), sender_id: q.getAttribute('data-sender-id') || 'unknown' }));
      const clone = node.cloneNode(true);
      clone.querySelectorAll(`${excluded}, ${quotes}`).forEach(n => n.remove());
      let zones = [...clone.querySelectorAll('[data-testid="message-text"], [data-ad-preview="message"], [dir="auto"]')];
      zones = zones.filter(n => !zones.some(other => other !== n && other.contains(n)));
      // Timestamped message labels supply the authored text even when the DOM
      // contains nested presentation copies of the same message.
      const authored = label.match(/^At\s+.+?,\s*[^:]+:\s*([\s\S]+)$/i)?.[1];
      const text = authored || zones.map(n => n.textContent.trim()).filter(t => t && !/^(seen|delivered|read|typing(?:…|\.{3})?|\d{1,2}:\d{2}(?:\s*[ap]m)?)$/i.test(t)).join('\n');
      const deleted = node.getAttribute('data-deleted') === 'true' || node.getAttribute('data-testid') === 'message-unsent' || !!node.querySelector('[data-testid="message-unsent"]');
      if (!text && !deleted) continue;
      const sent_at = node.getAttribute('data-timestamp') || node.querySelector('time[datetime]')?.getAttribute('datetime') || null;
      const anchor = node.getAttribute('aria-rowindex') || node.getAttribute('data-message-order') || '';
      const signature = hash(JSON.stringify([id, sender_id, sent_at, anchor, anchor || sent_at ? '' : text]));
      const ordinal = (occurrences.get(signature) || 0) + 1; occurrences.set(signature, ordinal);
      const saved = nodeIdentities.get(node);
      const message_id = node.getAttribute('data-message-id') || node.getAttribute('data-mid') ||
        (saved?.conversation === id ? saved.id : `fallback:${signature}:${ordinal}`);
      nodeIdentities.set(node, { conversation: id, id: message_id });
      const old = previous.get(message_id);
      const timestamp = sent_at && (/^\d+$/.test(sent_at) ? Number(sent_at) : Date.parse(sent_at));
      records.push({ conversation_id: id, message_id, sender_id, direction, text, sent_at,
        observed_at: Date.now(), quoted, deleted, order: old?.order ?? (anchor ? Number(anchor) : timestamp || null), node });
      Object.defineProperty(records[records.length-1], 'sender_name', {value:senderNode.getAttribute('data-sender-name') || named || null});
    }
    // Interpolate new records between known anchors. Prepended history stays before the high-water mark.
    for (let i = 0; i < records.length; i++) {
      if (records[i].order !== null) continue;
      const left = records[i - 1]?.order;
      const right = records.slice(i + 1).find(r => r.order !== null)?.order;
      records[i].order = left != null ? right != null ? (left + right) / 2 : left + 1 : right != null ? right - (records.length - i) : i;
    }
    return records;
  }
  globalThis.SuriinMessageCollector = { collect };
})();
