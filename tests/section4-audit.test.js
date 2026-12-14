import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const ids=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004'];
test('Section 4 protects history and records role, auth and notification events',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
   create schema auth;grant usage on schema auth to anon,authenticated,service_role;
   create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
   create publication supabase_realtime;`);
  await db.exec(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  // The upgrade must also be safe on an existing schema.
  await db.exec(await readFile(new URL('../sql/case-review-actions.sql',import.meta.url),'utf8'));
  await db.exec(`alter table auth.users add email_confirmed_at timestamptz, add recovery_sent_at timestamptz, add last_sign_in_at timestamptz, add encrypted_password text;
    create table auth.sessions(user_id uuid);
    create table auth.audit_log_entries(payload jsonb);`);
  const upgrade=await readFile(new URL('../sql/section4-audit.sql',import.meta.url),'utf8');
  // Reproduce a deployed RPC with incompatible OUT columns (42P13).
  await db.exec(`drop function public.my_case_requests();
    drop function private.my_case_requests();
    create function private.my_case_requests() returns table(legacy_id text)
      language sql as $$ select 'legacy'::text $$;
    create function public.my_case_requests() returns table(legacy_id text)
      language sql as $$ select * from private.my_case_requests() $$;`);
  await db.exec(upgrade);
  await db.exec(upgrade);
  const sessionPatch=await readFile(new URL('../sql/section4-session-end.sql',import.meta.url),'utf8');
  await db.exec(sessionPatch);
  await db.exec(sessionPatch);
  await db.exec('set role anon');
  await assert.rejects(db.query('select * from public.my_case_requests()'), {code:'42501'});
  await db.exec('set role authenticated');
  const requests=await db.query('select * from public.my_case_requests()');
  assert.deepEqual(requests.fields.map(f=>f.name),['case_id','request_type','submitted_at','decision','explanation','decision_reason']);
  await db.exec('reset role');
  for(const [i,id] of ids.entries())await db.query('insert into auth.users(id,email) values($1,$2)',[id,`person${i}@example.com`]);
  await db.query("update public.users set role='expert' where id in ($1,$2)",[ids[1],ids[2]]);
  await db.query("update public.users set role='admin' where id=$1",[ids[3]]);
  await db.query("insert into public.scam_reports(id,user_id,status,url,risk_score,created_at,data) values('case-1',$1,'Pending','https://example.test',.9,now(),'{\"privacy_version\":2,\"evidence_items\":[{\"text\":\"Pay a fee\"}]}')",[ids[0]]);
  const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[id,JSON.stringify({email:`person${ids.indexOf(id)}@example.com`})]);await db.exec('set role authenticated');};

  for(const id of [ids[0],ids[1],ids[3]]){
    await db.query('insert into auth.sessions values($1)',[id]);
    await db.query('delete from auth.sessions where user_id=$1',[id]);
    await db.query('insert into auth.audit_log_entries values($1)',[JSON.stringify({actor_id:id,action:'logout'})]);
  }
  await db.query("update auth.users set email_confirmed_at=now(), encrypted_password='never-copy' where id=$1",[ids[0]]);
  await db.exec("set role service_role");
  await db.query("select set_config('request.headers',$1,false)",[JSON.stringify({'x-suriin-actor':ids[3]})]);
  await db.exec("insert into public.system_config(id) values('test-config')");
  await as(ids[1]);
  await db.exec("select public.claim_scam_report('case-1')");
  await db.exec("select public.claim_scam_report('case-1')");
  await as(ids[0]);
  await db.query("update public.users set name='Changed' where id=$1",[ids[0]]);
  for(const id of [ids[0],ids[1],ids[3]]){
    await as(id);
    if(id!==ids[3]) assert.equal((await db.query('select * from public.audit_logs')).rows.length,0);
    await assert.rejects(db.exec("insert into public.audit_logs(id) values('fake')"));
    await assert.rejects(db.exec("update public.audit_logs set action='fake'"));
    await assert.rejects(db.exec("delete from public.audit_logs"));
  }
  await db.query(`update public.users set data=data||'{"suspended":true}' where id=$1`,[ids[0]]);
  const rows=(await db.query('select * from public.audit_logs')).rows;
  for(const action of ['LOGIN','LOGOUT']) assert.deepEqual(rows.filter(r=>r.action===action).map(r=>r.actor_role).sort(),['admin','expert','user']);
  for(const action of ['EMAIL_VERIFIED','PASSWORD_CHANGED','PROFILE_UPDATED','SUSPEND_USER','REPORT_SUBMITTED']) assert.equal(rows.filter(r=>r.action===action).length,1,action);
  assert.equal(rows.filter(r=>r.action==='ASSIGNMENT_CLAIMED').length,1);
  assert.equal(rows.find(r=>r.action==='SYSTEM_CONFIG_INSERT').actor_id,ids[3]);
  assert.equal(rows.find(r=>r.action==='PROFILE_UPDATED').actor_id,ids[0]);
  assert.equal(rows.find(r=>r.action==='SUSPEND_USER').actor_id,ids[3]);
  assert.ok(rows.every(r=>r.timestamp && r.outcome && r.details));
  assert.doesNotMatch(JSON.stringify(rows),/never-copy|Pay a fee/);
  await db.exec('reset role');
  assert.equal((await db.query("select * from public.user_notifications where type='status_update'")).rows.length,1);
  assert.equal((await db.query("select * from public.user_notifications where type='account_activity' and user_id=$1",[ids[0]])).rows.length,2);
  const suspension=await readFile(new URL('../sql/expert-suspension-reason.sql',import.meta.url),'utf8');
  await db.exec(suspension);
  await db.exec(suspension);
  await as(ids[3]);
  const change=patch=>db.query("select public.suriin_patch_record('users',$1,$2)",[ids[1],JSON.stringify(patch)]);
  await assert.rejects(change({suspended:true,suspensionReason:'   '}),/reason/);
  await change({suspended:true,suspensionReason:'  Review needed  '});
  await change({suspended:false});
  await db.exec('reset role');
  assert.deepEqual((await db.query('select reason,admin_id from private.expert_suspensions')).rows,[{reason:'Review needed',admin_id:ids[3]}]);
  assert.equal((await db.query("select data ? 'suspensionReason' as exposed from public.users where id=$1",[ids[1]])).rows[0].exposed,false);
  await db.exec("select set_config('request.jwt.claim.sub','',false)");
  await db.query(`update public.users set data=data||'{"suspended":true}' where id=$1`,[ids[3]]);
  await as(ids[3]);
  assert.equal((await db.query('select * from public.audit_logs')).rows.length,0);
  await db.exec("reset role;select set_config('request.jwt.claim.sub','',false)");
  await db.query("delete from auth.users where id=$1",[ids[2]]);
  const removed=(await db.query("select action,actor_role from public.audit_logs where actor_id=$1",[ids[2]])).rows;
  assert.ok(removed.some(r=>r.action==='ACCOUNT_DELETED' && r.actor_role==='expert'));
  assert.ok(removed.some(r=>r.action==='REGISTRATION'));
 }finally{await db.close();}
});
