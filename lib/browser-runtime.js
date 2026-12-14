import { bindPasswordRecovery } from './password-recovery.js';
import { supabase } from './supabase.js';
import { signInWithGoogle, signOut as signOutUser, getCurrentUser } from './auth.js';
import { assertTable, encode, decode, field, rowView, resultView, selectPage, withInternalNotes } from './records.js';

async function checked(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}
const presentationUser = user => user && ({ ...user,
  displayName: user.user_metadata?.displayName || user.user_metadata?.full_name || user.user_metadata?.name || '',
  photoURL: user.user_metadata?.avatar_url || '' });
const session = {
  async currentUser() { return presentationUser(await getCurrentUser()); },
  async accessToken() {
    const data = await checked(supabase.auth.getSession());
    if (!data.session) throw new Error('Not authenticated');
    return data.session.access_token;
  },
  observe(callback) {
    const { data } = supabase.auth.onAuthStateChange((_event, state) => {
      // Schedule outside the SDK callback to avoid nested session-lock operations.
      setTimeout(() => Promise.resolve(callback(presentationUser(state?.user || null))).catch(console.error), 0);
    });
    return () => data.subscription.unsubscribe();
  },
  async signOut() {
    await signOutUser();
    window.dispatchEvent(new CustomEvent('suriin:signed-out'));
  },
  async signIn(email, password) {
    const data = await checked(supabase.auth.signInWithPassword({ email, password }));
    return { ...data, user: presentationUser(data.user) };
  },
  async signUp(email, password, metadata) {
    const data = await checked(supabase.auth.signUp({ email, password, options: { data: metadata, emailRedirectTo: `${location.origin}/` } }));
    return { ...data, user: presentationUser(data.user) };
  },
  async resetPassword(email) {
    await checked(supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/auth/recovery` }));
  },
  async updateProfile(patch) { return checked(supabase.auth.updateUser({ data: patch })); },
  async updatePassword(password) { return checked(supabase.auth.updateUser({ password })); },
  google: signInWithGoogle
};

class RecordQuery {
  constructor(table, spec = {}) { assertTable(table); this.table = table; this.spec = { table, ...spec }; }
  filter(key, op, value) { return new RecordQuery(this.table, { ...this.spec, filters: [...(this.spec.filters || []), [key, op, value]] }); }
  sort(key, direction = 'asc') { return new RecordQuery(this.table, { ...this.spec, order: [key, direction] }); }
  limit(value) { return new RecordQuery(this.table, { ...this.spec, limit: Math.min(value, 20) }); }
  record(id) { return new Record(this.table, id); }
  async get() { return resultView(this.table, await selectPage(supabase, this.spec)); }
  async count() {
    let q = supabase.from(this.table).select('id', { count: 'exact', head: true });
    for (const [key, op, value] of this.spec.filters || []) {
      const method = { '==': 'eq', in: 'in', '>=': 'gte', '>': 'gt' }[op];
      if (!method) throw new Error('Unsupported count filter');
      q = q[method](field(this.table, key), value);
    }
    const { count, error } = await q;
    if (error) throw error;
    return count;
  }
  // Exports and analytics explicitly traverse bounded, cursor-based pages.
  async all() {
    const rows = [];
    let spec = { ...this.spec, limit: 20 };
    for (;;) {
      const page = await selectPage(supabase, spec);
      rows.push(...page);
      if (page.length < 20) break;
      const last = page.at(-1), key = spec.order?.[0] || 'id';
      spec = { ...spec, cursor: { id: last.id, value: decode(this.table, last)[key] } };
    }
    return resultView(this.table, rows);
  }
  async insert(data) {
    const id = crypto.randomUUID();
    await checked(supabase.from(this.table).insert(encode(this.table, data, id)));
    return { id };
  }
  subscribe(onData, onError = console.error) {
    let stopped = false, cursor = null, rows = [];
    let inFlight = false, refreshPending = false, refreshTimer = null;
    const scheduleRefresh = () => {
      if (stopped) return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => { refreshTimer = null; refresh(); }, 150);
    };
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Load more records'; button.className = 'btn btn--ghost btn--sm';
    button.hidden = true;
    button.style.cssText = 'display:none; margin:16px auto; width:fit-content; max-width:100%;';
    button.dataset.supabasePagination = this.table;
    const notifications = ['user_notifications', 'staff_notifications'].includes(this.table);
    const host = (notifications ? document.getElementById('notification-dropdown') :
      this.table === 'scam_reports' ? document.querySelector('.reports-section') : null) ||
      document.querySelector('#dashboard-wrapper main') || document.querySelector('main') || document.body;
    host.appendChild(button);
    const refresh = async (more = false) => {
      if (stopped) return;
      if (inFlight) {
        if (!more) refreshPending = true;
        return;
      }
      inFlight = true;
      button.disabled = true;
      try {
        const page = await selectPage(supabase, { ...this.spec, cursor: more ? cursor : null });
        if (stopped) return;
        rows = more ? [...rows, ...page] : page;
        const last = page.at(-1), key = this.spec.order?.[0] || 'id';
        cursor = last ? { id: last.id, value: decode(this.table, last)[key] } : null;
        button.hidden = page.length < Math.min(20, this.spec.limit || 20);
        // .btn sets display:inline-flex, which overrides the browser's hidden rule.
        button.style.display = button.hidden ? 'none' : 'flex';
        onData(resultView(this.table, rows));
      } catch (error) { if (!stopped) onError(error); }
      finally {
        inFlight = false;
        button.disabled = false;
        if (refreshPending) { refreshPending = false; scheduleRefresh(); }
      }
    };
    button.onclick = () => refresh(true);
    refresh();
    const channel = supabase.channel(`records-${this.table}-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: this.table }, scheduleRefresh)
      .subscribe();
    return () => { stopped = true; clearTimeout(refreshTimer); button.remove(); supabase.removeChannel(channel); };
  }
}
class Record {
  constructor(table, id) { this.table = table; this.id = id; }
  async get() {
    const row = await checked(supabase.from(this.table).select('*').eq('id', this.id).maybeSingle());
    return rowView(this.table, this.table==='scam_reports' && row ? (await withInternalNotes(supabase,[row]))[0] : row, this.id);
  }
  async upsert(data) {
    // Auth creates profiles. Updating them avoids an INSERT privilege escalation.
    if (this.table === 'users') return this.update(data);
    return checked(supabase.from(this.table).upsert(encode(this.table, data, this.id)));
  }
  async update(data) {
    if (['user_notifications', 'staff_notifications'].includes(this.table) && Object.keys(data).every(k => k === 'isRead')) {
      return checked(supabase.from(this.table).update({ is_read: data.isRead }).eq('id', this.id));
    }
    return checked(supabase.rpc('suriin_patch_record', { p_table: this.table, p_id: this.id, p_patch: data }));
  }
  async delete() { return checked(supabase.from(this.table).delete().eq('id', this.id)); }
}
window.__suriinSupabase = supabase;
window.suriinSession = session;
window.__suriinRecords = { table: name => new RecordQuery(name) };
window.__suriinAuthReady = false;
window.__suriinAuthData = null;
window.__suriinGetIdToken = () => session.accessToken();

bindPasswordRecovery();
