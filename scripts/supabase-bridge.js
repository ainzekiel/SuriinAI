// Local-only service for Flask: all remote operations use the JavaScript SDK.
import http from 'node:http';
import { timingSafeEqual, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { assertTable, encode, decode, field, selectPage } from '../lib/records.js';
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BRIDGE_SECRET } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !SUPABASE_BRIDGE_SECRET) throw new Error('Configure server Supabase environment and SUPABASE_BRIDGE_SECRET');
const defaultClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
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
    // Scope forwarding to this request. Never mutate the shared client's headers.
    const supabase = p.verifiedActor && !['verify','select','get'].includes(p.operation)
      ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
          auth: {persistSession:false, autoRefreshToken:false},
          global: {headers: {'x-suriin-actor': p.verifiedActor}}
        }) : defaultClient;
    let data;
    if (p.operation === 'audit_request') {
      const actor = p.verifiedActor || p.actor || null;
      await check(supabase.from('audit_logs').insert({
        id: randomUUID(), actor_id: actor, actor_role: actor ? null : 'anonymous',
        action: p.action, target_type: p.module, target_id: p.module,
        details: p.action.toLowerCase().replaceAll('_', ' ') + ' Â· ' + p.outcome,
        outcome: p.outcome
      }));
      data = true;
    } else if (p.operation === 'verify') {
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
    } else if (p.operation === 'register_email_user' || p.operation === 'resend_registration') {
      const publicAuth = createClient(SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
        auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false}
      }).auth;
      const options = {emailRedirectTo: p.redirect};
      if (p.operation === 'resend_registration') {
        await check(publicAuth.resend({type: 'signup', email: p.email, options}));
      } else {
        const config = await fetch(SUPABASE_URL.replace(/\/$/, '') + '/auth/v1/settings', {
          headers: {apikey: process.env.SUPABASE_ANON_KEY}
        });
        if (!config.ok || (await config.json()).mailer_autoconfirm !== false) {
          throw new Error('Registration requires email confirmation');
        }
        const result = await check(publicAuth.signUp({
          email: p.email, password: p.password, options: {...options, data: p.profile}
        }));
        if (result.session) throw new Error('Enable email confirmation in Supabase Auth');
      }
      data = true;
    } else if (p.operation === 'issue_signup_challenge') {
      data = await check(supabase.rpc('issue_signup_challenge', {
        p_email: p.email, p_hash: p.hash, p_profile: p.profile
      }));
    } else if (p.operation === 'complete_verified_signup') {
      const pending = await check(supabase.from('signup_challenges').delete()
        .eq('token_hash', p.hash).gt('expires_at', new Date().toISOString())
        .select('email,profile').maybeSingle());
      if (!pending) throw new Error('Invalid or expired registration');
      await check(supabase.auth.admin.createUser({
        email: pending.email, email_confirm: true, password: p.password,
        user_metadata: pending.profile
      }));
      data = true;
    } else if (p.operation === 'invite_expert') {
      const {email, profile, credential_hash, expires_at} = p.data;
      profile.invited_by = p.verifiedActor;
      const existing = await check(supabase.from('users').select('id').eq('email', email).maybeSingle());
      if (existing) throw new Error('Account already exists');
      await check(supabase.from('expert_invitations').upsert({email, profile, credential_hash, expires_at}));
      data = true;
    } else if (p.operation === 'cancel_expert_invitation') {
      await check(supabase.from('expert_invitations').delete().eq('email', p.email).eq('credential_hash', p.hash));
      data = true;
    } else if (p.operation === 'verify_staff_email') {
      const invites = () => supabase.from('expert_invitations');
      const now = new Date().toISOString();
      const row = await check(invites().select('email,profile').eq('profile->>verification_hash', p.hash).gt('expires_at', now).maybeSingle());
      if (!row) throw new Error('Invalid or expired staff verification');
      const profile = {...row.profile, verified: true};
      delete profile.verification_hash;
      await check(invites().update({profile}).eq('email', row.email).eq('profile->>verification_hash', p.hash)
        .gt('expires_at', new Date().toISOString()).select('email').single());
      data = true;
    } else if (p.operation === 'staff_first_login') {
      const invites = () => supabase.from('expert_invitations');
      const valid = query => query.eq('email', p.email).eq('credential_hash', p.hash)
        .eq('profile->>verified', 'true').eq('profile->>must_change_password', 'true').gt('expires_at', new Date().toISOString());
      const row = await check(invites().select('profile,expires_at').eq('email', p.email).eq('credential_hash', p.hash).maybeSingle());
      if (!row) { res.end(JSON.stringify({data: false})); return; }
      if (Date.parse(row.expires_at) <= Date.now()) throw new Error('Staff invitation expired');
      if (!row.profile.verified) throw new Error('Staff email verification required');
      const profile = {...row.profile, ticket_hash: p.ticket_hash, ticket_until: new Date(Date.now() + 600000).toISOString()};
      await check(valid(invites().update({profile})).select('email').single());
      data = true;
    } else if (p.operation === 'activate_expert') {
      const now = new Date().toISOString();
      const invitation = await check(supabase.from('expert_invitations').delete()
        .eq('profile->>ticket_hash', p.hash).eq('profile->>verified', 'true').eq('profile->>must_change_password', 'true')
        .neq('credential_hash', p.password_hash).gt('profile->>ticket_until', now)
        .gt('expires_at', now).select('email,profile').maybeSingle());
      if (!invitation) throw new Error('Invalid or expired invitation');
      Object.assign(p.data, invitation.profile);
      p.data.email = invitation.email;
      const { user } = await check(supabase.auth.admin.createUser({
        email: p.data.email, password: p.data.password, email_confirm: true,
        user_metadata: { displayName: `${p.data.firstName} ${p.data.lastName}`.trim() }
      }));
      try {
        const activation = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
          auth: {persistSession:false, autoRefreshToken:false},
          global: {headers: {'x-suriin-activation':'true',
            ...(invitation.profile.invited_by ? {'x-suriin-actor':invitation.profile.invited_by} : {})}}
        });
        await check(activation.from('users').update({ role: invitation.profile.role === 'admin' ? 'admin' : 'expert', name: `${p.data.firstName} ${p.data.lastName}`.trim(),
          data: { firstName: p.data.firstName, lastName: p.data.lastName, phone: p.data.phone || '', must_change_password: false, createdAt: new Date().toISOString() }
        }).eq('id', user.id).select('id').single());
      } catch (error) { await supabase.auth.admin.deleteUser(user.id); throw error; }
      data = { id: user.id, email: invitation.email };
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
