/* Content-script owned, volatile state. No storage or service-worker ownership. */
(() => {
  const defaults = Object.freeze({ messages: 50, conversations: 5, ttl: 30 * 60 * 1000,
    preceding: 8, debounce: 600, maxWait: 2000, experimental: false, senderContext: true,
    pipeline: 'conversation-v1:xlmr_int8_linear_v2_retuned_deploy' });
  const hash = value => {
    let h = 2166136261;
    for (const c of value) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return (h >>> 0).toString(16);
  };
  const copy = value => JSON.parse(JSON.stringify(value));
  const freeze = value => {
    if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
    return value;
  };
  class Buffer {
    constructor(options = {}) { this.options = { ...defaults, ...options }; this.chats = new Map(); this.enabled = true; }
    clear() { this.enabled = false; this.chats.clear(); }
    expire(now = Date.now()) {
      for (const [id, chat] of this.chats) if (now - chat.active > this.options.ttl) this.chats.delete(id);
    }
    reconcile(id, records, now = Date.now()) {
      if (!this.enabled) return [];
      this.expire(now);
      let chat = this.chats.get(id);
      const initial = !chat;
      if (!chat) chat = { records: new Map(), active: now, results: new Map(), requested: new Set() };
      this.chats.delete(id); this.chats.set(id, chat); chat.active = now;
      while (this.chats.size > this.options.conversations) this.chats.delete(this.chats.keys().next().value);
      const previousMax = Math.max(-Infinity, ...[...chat.records.values()].map(r => r.order));
      const present = new Set(records.map(r => r.message_id));
      for (const old of chat.records.values()) {
        old.available = present.has(old.message_id);
        if (!old.available) chat.results.delete(old.message_id);
      }
      const changed = [];
      for (const record of records) {
        const old = chat.records.get(record.message_id);
        if (record.deleted) {
          chat.records.delete(record.message_id); chat.results.delete(record.message_id);
          continue;
        }
        const next = { ...copy(record), conversation_id: id, observed_at: old?.observed_at || now,
          revision: hash(JSON.stringify([record.sender_id, record.direction, record.text, record.quoted || []])),
          order: old?.order ?? record.order, available: true };
        chat.records.set(next.message_id, next);
        if (old && old.revision !== next.revision) chat.results.delete(next.message_id);
        if ((!initial || this.options.scanExisting) && next.direction === 'incoming' &&
            (old ? old.revision !== next.revision : this.options.scanExisting || next.order > previousMax)) changed.push(next);
      }
      const ordered = [...chat.records.values()].sort((a, b) => a.order - b.order || a.message_id.localeCompare(b.message_id));
      const snapshots = changed.sort((a, b) => a.order - b.order).map(target => {
        const context = ordered.slice(0, ordered.indexOf(target)).filter(r => r.available).slice(-this.options.preceding);
        const relevant = this.options.experimental ? context : this.options.senderContext
          ? context.filter(r => r.direction === 'incoming' && r.sender_id === target.sender_id) : [];
        const context_version = hash(JSON.stringify(relevant.map(r => [r.message_id, r.revision])));
        const key = JSON.stringify([id, target.message_id, target.revision, context_version, this.options.pipeline]);
        if (chat.requested.has(key)) return null;
        chat.requested.add(key);
        return freeze(copy({ request_id: key, conversation_id: id, target_message_id: target.message_id,
          target_revision: target.revision, context_version, pipeline_version: this.options.pipeline,
          inference_mode: this.options.experimental ? 'experimental_context' : this.options.senderContext ? 'sender_context' : 'target_only',
          target, context: relevant }));
      }).filter(Boolean);
      for (const record of ordered.slice(0, -this.options.messages)) {
        chat.records.delete(record.message_id); chat.results.delete(record.message_id);
      }
      // Request keys are bounded to retained targets/revisions.
      for (const key of chat.requested) {
        const [, mid, rev] = JSON.parse(key);
        if (chat.records.get(mid)?.revision !== rev) chat.requested.delete(key);
      }
      return snapshots;
    }
    valid(snapshot) {
      const chat = this.chats.get(snapshot.conversation_id);
      return this.enabled && chat?.records.get(snapshot.target_message_id)?.available &&
        chat.records.get(snapshot.target_message_id)?.revision === snapshot.target_revision &&
        snapshot.context.every(r => chat.records.get(r.message_id)?.available && chat.records.get(r.message_id)?.revision === r.revision);
    }
    accept(snapshot, result) {
      if (!this.valid(snapshot) || ['request_id', 'conversation_id', 'target_message_id', 'target_revision', 'context_version']
          .some(k => result[k] !== snapshot[k])) return false;
      this.chats.get(snapshot.conversation_id).results.set(snapshot.target_message_id, result);
      return true;
    }
  }
  globalThis.SuriinConversation = { Buffer, defaults, hash };
})();
