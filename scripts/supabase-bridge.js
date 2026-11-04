// Local-only service for Flask: all remote operations use the JavaScript SDK.
import http from 'node:http';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { assertTable, encode, decode, field, selectPage } from '../lib/records.js';
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BRIDGE_SECRET } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_BRIDGE_SECRET) throw new Error('Configure server Supabase environment and SUPABASE_BRIDGE_SECRET');
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const check = async promise => { const { data, error } = await promise; if (error) throw error; return data; };
function authorized(secret) {
  const a = Buffer.from(secret || ''), b = Buffer.from(SUPABASE_BRIDGE_SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
}
const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'GET' && req.url === '/health') {
    res.end(JSON.stringify({ service: 'suriin-supabase-bridge', ready: true })); return;
  }
  if (req.method !== 'POST' || req.url !== '/operation' || !authorized(req.headers['x-bridge-secret'])) {
    res.writeHead(403); res.end(JSON.stringify({ error: 'Forbidden' })); return;
  }
  try {
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 2_000_000) throw new Error('Request too large'); }
    const p = JSON.parse(body);
    let data;
    if (p.operation === 'verify') {
      const result = await supabase.auth.getUser(p.token);
      if (result.error) {
        const invalidSession = [400, 401, 403].includes(result.error.status) && !/api.?key/i.test(result.error.message);
        result.error.bridgeStatus = invalidSession ? 401 : 503;
        throw result.error;
      }
      const { user } = result.data;
      if (!user) { const error = new Error('Invalid token'); error.bridgeStatus = 401; throw error; }
      const profile = await check(supabase.from('users').select('data').eq('id', user.id).maybeSingle());
      if (profile?.data?.suspended === true) { const error = new Error('Account suspended'); error.bridgeStatus = 401; throw error; }
      data = { uid: user.id, email: user.email || '' };
    } else if (p.operation === 'create_expert') {
      const { user } = await check(supabase.auth.admin.createUser({
        email: p.data.email, password: p.data.password, email_confirm: true,
        user_metadata: { displayName: `${p.data.firstName} ${p.data.lastName}`.trim() }
      }));
      try {
        await check(supabase.from('users').update({ role: 'expert', name: `${p.data.firstName} ${p.data.lastName}`.trim(),
          data: { firstName: p.data.firstName, lastName: p.data.lastName, phone: p.data.phone || '', createdAt: new Date().toISOString() }
        }).eq('id', user.id));
      } catch (error) { await supabase.auth.admin.deleteUser(user.id); throw error; }
      data = { id: user.id };
    } else if (p.operation === 'delete_user') {
      await check(supabase.auth.admin.deleteUser(p.id)); data = true;
    } else {
      assertTable(p.table);
      if (p.operation === 'upsert_intelligence') {
        if (!['whitelist', 'blacklist'].includes(p.table)) throw new Error('Invalid intelligence table');
        data = await check(supabase.rpc('upsert_intelligence', { p_table: p.table, p_record: p.data }));
      } else if (p.operation === 'select') data = (await selectPage(supabase, p)).map(r => decode(p.table, r));
      else if (p.operation === 'get') {
        const row = await check(supabase.from(p.table).select('*').eq('id', p.id).maybeSingle());
        data = row ? decode(p.table, row) : null;
      } else if (p.operation === 'count') {
        let q = supabase.from(p.table).select('id', { count: 'exact', head: true });
        for (const [key, op, value] of p.filters || []) {
          if (op !== '==') throw new Error('Count supports equality filters');
          q = q.eq(field(p.table, key), value);
        }
        const result = await q; if (result.error) throw result.error; data = result.count;
      } else if (p.operation === 'submit_chat_report_once') {
        data = await check(supabase.rpc('submit_chat_report_once', {
          report_row: encode('scam_reports', p.data, randomUUID()), target_keys: p.keys
        }));
      } else if (p.operation === 'create_notification_once') {
        if (!['user_notifications', 'staff_notifications'].includes(p.table)) throw new Error('Invalid notification table');
        const rows = await check(supabase.from(p.table)
          .upsert(encode(p.table, p.data, p.id), { onConflict: 'id', ignoreDuplicates: true }).select('id'));
        data = rows.length > 0;
      } else if (p.operation === 'insert' || p.operation === 'upsert') {
        const id = p.id || randomUUID();
        await check(supabase.from(p.table)[p.operation](encode(p.table, p.data, id))); data = { id };
      } else if (p.operation === 'patch') {
        if (['staff_notifications','user_notifications'].includes(p.table)) {
          if (Object.keys(p.data).some(key => key !== 'isRead')) throw new Error('Only the read flag may be patched');
          await check(supabase.from(p.table).update({ is_read: p.data.isRead }).eq('id', p.id));
          data = true;
        } else data = await check(supabase.rpc('suriin_patch_record', { p_table: p.table, p_id: p.id, p_patch: p.data }));
      } else if (p.operation === 'delete') {
        await check(supabase.from(p.table).delete().eq('id', p.id)); data = true;
      } else throw new Error('Unknown operation');
    }
    res.end(JSON.stringify({ data }));
  } catch (error) { res.writeHead(error.bridgeStatus || 400); res.end(JSON.stringify({ error: error.message })); }
});
server.requestTimeout = 30_000;
server.listen(Number(process.env.SUPABASE_BRIDGE_PORT || 8787), '127.0.0.1', () => console.log('Supabase bridge listening on loopback'));
