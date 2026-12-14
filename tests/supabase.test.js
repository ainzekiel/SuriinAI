import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import vm from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import { encode, decode, field, selectPage } from '../lib/records.js';

test('record mapping keeps indexed columns authoritative', () => {
  assert.equal(field('scam_reports', 'user_id'), 'user_id');
  assert.equal(field('scam_reports', 'reviewedBy'), 'data->>reviewedBy');
  const row = encode('users', { displayName: 'Ada', role: 'expert' }, 'id');
  assert.equal(row.name, 'Ada');
  assert.equal(row.role, 'expert');
  assert.equal(row.data.role, undefined);
  assert.equal(decode('users', { ...row, role: 'user' }).role, 'user');
});

test('all browser scripts and inline template scripts parse without legacy SDK calls', async () => {
  async function visit(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const next = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, path);
      if (entry.isDirectory()) { await visit(next); continue; }
      if (!/\.(js|html)$/.test(entry.name)) continue;
      const source = await readFile(next, 'utf8');
      assert.doesNotMatch(source, /firebasejs|firebase_admin|firebase\.auth|firebase\.firestore|\.collection\(|\.onSnapshot\(|\.runTransaction\(/, next.pathname);
      if (entry.name.endsWith('.js')) new vm.Script(source, { filename: next.pathname });
      else for (const match of source.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) {
        const js = match[1].replace(/\{\{[\s\S]*?\}\}/g, '{}');
        // Flask emits one verification path per page. Parse both outcomes.
        const staffBlock = /\{%\s*if staff\s*%\}([\s\S]*?)\{%\s*else\s*%\}([\s\S]*?)\{%\s*endif\s*%\}/g;
        for (const script of new Set([js.replace(staffBlock, '$1'), js.replace(staffBlock, '$2')])) {
          if (script.trim()) new vm.Script(script, { filename: next.pathname });
        }
      }
    }
  }
  await visit(new URL('../web-application/static/js/', import.meta.url));
  await visit(new URL('../web-application/templates/', import.meta.url));
  await visit(new URL('../chrome-extension/', import.meta.url));
  const bundle = await readFile(new URL('../web-application/static/js/supabase-runtime.js', import.meta.url), 'utf8');
  assert.doesNotMatch(bundle, /SUPABASE_SERVICE_ROLE_KEY|SUPABASE_BRIDGE_SECRET/);
});

test('missing browser configuration surfaces an error instead of an endless loading loop', async () => {
  const bundle = await readFile(new URL('../web-application/static/js/supabase-runtime.js', import.meta.url), 'utf8');
  const context = { window: {}, console: { error() {}, warn() {}, log() {} } };
  vm.runInNewContext(bundle, context);
  assert.match(context.window.__suriinRuntimeError, /Configure the Supabase URL/);
  const source = await readFile(new URL('../web-application/static/js/auth.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setTimeout\(setupGoogleSignIn/);
  assert.match(source, /showAuthInitializationError/);
  const helper = await readFile(new URL('../lib/auth.js', import.meta.url), 'utf8');
  assert.doesNotMatch(helper, /createClient\(/);
});

test('list queries are bounded and carry stable compound cursors', async () => {
  const calls = [];
  const q = new Proxy({}, { get: (_target, key) => (...args) => {
    calls.push([key, ...args]);
    return key === 'limit' ? Promise.resolve({ data: [], error: null }) : q;
  } });
  await selectPage({ from: table => { calls.push(['from', table]); return q; } }, {
    table: 'scam_reports', order: ['created_at', 'desc'], limit: 200,
    filters: [['user_id', '==', 'owner']], cursor: { id: 'r20', value: '2026-01-01' }
  });
  assert.deepEqual(calls.at(-1), ['limit', 20]);
  assert.ok(calls.some(c => c[0] === 'eq' && c[1] === 'user_id'));
  assert.ok(calls.some(c => c[0] === 'order' && c[1] === 'id'));
  assert.ok(calls.some(c => c[0] === 'or' && c[1].includes('id.lt.')));
});

test('complete schema executes, RLS isolates owners and atomic claims enforce roles', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; grant usage on schema auth to anon,authenticated,service_role;
      create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      create publication supabase_realtime;
    `);
    await db.exec(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
    const ids = ['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004'];
    for (const [i,id] of ids.entries()) await db.query('insert into auth.users(id,email) values($1,$2)', [id, `user${i}@example.com`]);
    await db.query("insert into auth.users(id,email,raw_user_meta_data) values('00000000-0000-4000-8000-000000000005','new@example.com','{\"role\":\"admin\",\"firstName\":\"Ada\"}')");
    const profile = (await db.query("select role,data from public.users where email='new@example.com'")).rows[0];
    assert.equal(profile.role, 'user');
    assert.equal(profile.data.firstName, 'Ada');
    await db.query("update public.users set role='expert' where id=$1", [ids[2]]);
    await db.query("update public.users set role='admin' where id=$1", [ids[3]]);
    await db.query("insert into public.scam_reports(id,user_id,status,risk_score,created_at,url,data) values('r1',$1,'Pending',0.8,now(),'https://example.com','{}')", [ids[0]]);
    await db.query("select public.upsert_intelligence('whitelist',$1::jsonb)", [JSON.stringify({entity_name:'Registry',domain:'https://www.EXAMPLE.COM/path',source:'SEC'})]);
    assert.equal((await db.query("select domain from public.whitelist where entity_name='Registry'")).rows[0].domain, 'example.com');
    const asUser = async id => {
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)", [id, JSON.stringify({ email: 'user@example.com' })]);
      await db.exec('set role authenticated');
    };
    // Notification retries must preserve an acknowledgement, while receipts
    // remain owner-scoped under the actual application schema and policies.
    await db.query("insert into public.user_notifications(id,user_id,type,message,is_read,created_at,data) values('receipt-a',$1,'staff_read_receipt','',true,now(),'{}')", [ids[0]]);
    const duplicate = await db.query("insert into public.user_notifications(id,user_id,type,message,is_read,created_at,data) values('receipt-a',$1,'staff_read_receipt','',false,now(),'{}') on conflict(id) do nothing returning id", [ids[0]]);
    assert.equal(duplicate.rows.length, 0);
    assert.equal((await db.query("select is_read from public.user_notifications where id='receipt-a'")).rows[0].is_read, true);
    await asUser(ids[1]);
    assert.equal((await db.query("select id from public.user_notifications where id='receipt-a'")).rows.length, 0);
    assert.equal((await db.query("update public.user_notifications set is_read=false where id='receipt-a' returning id")).rows.length, 0);
    assert.equal((await db.query('select * from public.scam_reports')).rows.length, 0);
    await assert.rejects(db.query("select public.suriin_patch_record('users',$1,'{\"role\":\"admin\"}')", [ids[1]]), /administrators|roles/i);
    await assert.rejects(db.query("select public.suriin_patch_record('users',$1,'{\"suspended\":true}')", [ids[1]]), /administrators|suspension/i);
    await assert.rejects(db.query("select public.claim_scam_report('r1')"), /Expert/);
    await asUser(ids[0]);
    assert.equal((await db.query('select * from public.scam_reports')).rows.length, 1);
    await db.query("select public.suriin_patch_record('scam_reports','r1','{\"status\":\"Pending\",\"user_context\":\"more evidence\"}')");
    await assert.rejects(db.query("select public.suriin_patch_record('scam_reports','r1',$1)", [JSON.stringify({ user_id: ids[1] })]), /Ownership/);
    await asUser(ids[2]);
    await db.query("select public.claim_scam_report('r1')");
    assert.equal((await db.query("select assigned_to from public.scam_reports where id='r1'")).rows[0].assigned_to, ids[2]);
    await db.exec('reset role');
    for (let i = 0; i < 25; i++) await db.query("insert into public.scam_reports(id,user_id,status,risk_score,created_at,url) values($1,$2,'Pending',0.8,now(),'https://example.com')", [`extra-${i}`,ids[0]]);
    await asUser(ids[0]);
    const stats = (await db.query('select public.suriin_dashboard_stats() as stats')).rows[0].stats;
    assert.equal(stats.total, 26);
    await db.exec('reset role');
    await db.query("update public.users set data=data || '{\"suspended\":true}' where id=$1", [ids[0]]);
    await asUser(ids[0]);
    assert.equal((await db.query('select * from public.scam_reports')).rows.length, 0);
    await db.exec('reset role');
    await db.query("update public.users set role='expert' where id=$1", [ids[1]]);
    await asUser(ids[1]);
    await assert.rejects(db.query("select public.claim_scam_report('r1')"), /LOCKED/);
    await db.exec('reset role; set role anon');
    assert.equal((await db.query('select * from public.whitelist')).rows.length, 1);
    await assert.rejects(db.query("insert into public.blacklist(entity_name,source) values('Bad','SEC')"), /permission|policy/i);
    await db.exec('reset role');
    assert.equal((await db.query("select tablename from pg_tables where schemaname='public' and tablename in ('blacklists','sec_blacklist','sec_watchlist','sec_whitelist','settings','notifications')")).rows.length, 0);
    const input = { entity_name:'Example Merchant', domain:'www.merchant.ph/store?x=1', source:'DTI', registration_number:'DTI-1' };
    const upsert = async record => (await db.query("select public.upsert_intelligence('whitelist',$1::jsonb) id", [JSON.stringify(record)])).rows[0].id;
    const first = await upsert(input);
    assert.match(first, /^[0-9a-f-]{36}$/);
    assert.equal(await upsert({...input, registration_number:'DTI-2'}), first);
    assert.equal((await db.query("select registration_number from public.whitelist where id=$1",[first])).rows[0].registration_number,'DTI-2');
    assert.equal(await upsert({...input,domain:null}),await upsert({...input,domain:null}));
    await assert.rejects(upsert({...input,source:'UNKNOWN'}), /check constraint/i);
    await asUser(ids[3]);
    await db.query("select public.upsert_intelligence('blacklist',$1::jsonb)",[JSON.stringify({entity_name:'Illegal Seller',domain:'fake.ph',source:'SEC',reason:'Unregistered'})]);
    await asUser(ids[0]);
    await assert.rejects(db.query("select public.upsert_intelligence('blacklist',$1::jsonb)",[JSON.stringify({entity_name:'Other',domain:'other.ph',source:'SEC'})]), /policy|permission/i);
  } finally { await db.close(); }
});

test('intelligence upgrade archives legacy IDs and consolidates domain and name duplicates', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; grant usage on schema auth to anon,authenticated,service_role;
      create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}'::jsonb);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
      create publication supabase_realtime;`);
    const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
    await db.exec(schema.split('-- Unified official intelligence schema')[0]);
    for (const [id, domain] of [['old-a','www.same.ph'],['old-b','same.ph'],['old-c',null],['old-d',null]]) {
      await db.query('insert into public.sec_whitelist(id,data) values($1,$2::jsonb)',
        [id,JSON.stringify({entity_name:'Same Company',official_domain:domain,source:'DTI'})]);
    }
    await db.query('insert into public.blacklist(id,data) values($1,$2::jsonb)',
      ['old-threat',JSON.stringify({company_name:'Fraud Entity',domain:'BAD.PH',source:'SEC',source_url:'https://www.sec.gov.ph/advisory'})]);
    await db.exec(await readFile(new URL('../sql/intelligence-standardization.sql', import.meta.url), 'utf8'));
    assert.equal((await db.query('select * from public.whitelist')).rows.length,2);
    assert.equal((await db.query("select count(*)::int n from public.firestore_documents where collection_path like 'intelligence-upgrade/%'")).rows[0].n,5);
    const row = (await db.query('select * from public.blacklist')).rows[0];
    assert.equal(row.domain,'bad.ph'); assert.equal(row.source,'SEC'); assert.equal(row.data.legacy_id,'old-threat');
    const old = (await db.query('select id from public.whitelist where domain is null')).rows[0].id;
    const updated = (await db.query("select public.upsert_intelligence('whitelist',$1::jsonb) id",[JSON.stringify({entity_name:'Same Company',source:'DTI'})])).rows[0].id;
    assert.equal(updated,old);
  } finally { await db.close(); }
});
