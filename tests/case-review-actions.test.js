import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const ids=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000004'];
test('dismissal and supervised reopening preserve decisions and deliver notifications atomically',async()=>{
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
  for(const [i,id] of ids.entries())await db.query('insert into auth.users(id,email) values($1,$2)',[id,`person${i}@example.com`]);
  await db.query("update public.users set role='expert' where id in ($1,$2)",[ids[1],ids[2]]);
  await db.query("update public.users set role='admin' where id=$1",[ids[3]]);
  await db.query("insert into public.scam_reports(id,user_id,status,url,risk_score,created_at,data) values('case-1',$1,'Pending','https://example.test',.9,now(),'{\"privacy_version\":2,\"evidence_items\":[{\"text\":\"Pay a fee\"}]}')",[ids[0]]);
  const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[id,JSON.stringify({email:`person${ids.indexOf(id)}@example.com`})]);await db.exec('set role authenticated');};
  const row=async()=> (await db.query("select * from public.scam_reports where id='case-1'")).rows[0];
  const patch=data=>db.query("select public.suriin_patch_record('scam_reports','case-1',$1)",[JSON.stringify(data)]);

  const act=(action,reason,version='',category=null)=>db.query("select public.case_review_action('case-1',$1,$2,$3,$4)",[action,reason,category,version]);
  await as(ids[1]);await db.query("select public.claim_scam_report('case-1')");
  await assert.rejects(patch({status:'Resolved',expert_verdict:'Dismissed'}));
  await assert.rejects(patch({status:'Resolved',expert_verdict:'Verified Safe',expertVerdict:'Confirmed Threat'}));
  await assert.rejects(act('dismiss','This duplicates [reference].','','Duplicate report'));
  await act('dismiss','This duplicates the already reported fee request.','','Duplicate report');
  let report=await row();assert.equal(report.status,'Dismissed');assert.equal(report.data.expert_verdict,undefined);
  const version=report.data.review_revision;
  await as(ids[2]);await assert.rejects(act('request','The wrong case was marked duplicate.',version));
  await as(ids[1]);await act('request','The disputed message came from a different account.',version);
  await assert.rejects(act('reopen','Please reconsider the wrong decision.',(await row()).data.review_revision));
  await as(ids[3]);await assert.rejects(act('reopen','I verified the incorrect case reference.',version));
  await act('decline','The case reference was checked and matches.',(await row()).data.review_revision);
  await act('reopen','New evidence shows a distinct payment request.',(await row()).data.review_revision);
  report=await row();assert.equal(report.status,'Unassigned');assert.equal(report.assigned_to,null);
  assert.equal(report.data.decision_history[0].closure_category,'Duplicate report');
  assert.equal(report.data.verdict_reason,undefined);
  await as(ids[1]);await db.query("select public.claim_scam_report('case-1')");
  await patch({status:'Resolved',expert_verdict:'Verified Safe',verdict_reason:'Verified the official sender.',reviewedBy:ids[1]});
  await as(ids[3]);await act('reopen','Review identified a conflicting sender address.',(await row()).data.review_revision);
  report=await row();assert.equal(report.data.decision_history.length,2);assert.equal(report.data.decision_history[1].expert_verdict,'Verified Safe');
  assert.equal(report.data.expert_verdict,undefined);
  await db.exec('reset role');
  assert.equal((await db.query("select count(*)::int n from public.user_notifications where type='case_review'")).rows[0].n,3);
  assert.equal((await db.query("select count(*)::int n from public.audit_logs where action='CASE_REOPEN' and data->'metadata'->'prior_decision'->>'expert_verdict'='Verified Safe'")).rows[0].n,1);

  await as(ids[1]);await db.query("select public.claim_scam_report('case-1')");
  const releaseAction=async action=>act(action,'Outside the scope of my expertise.',(await row()).data.review_revision);
  await releaseAction('release_request');
  await assert.rejects(releaseAction('release_approve'));
  await assert.rejects(db.query("select public.release_case_assignment('case-1',$1,$2,$3)",['Expert unavailable',ids[1],(await row()).data.claimedAt]));
  await as(ids[3]);await releaseAction('release_decline');assert.equal((await row()).assigned_to,ids[1]);
  await as(ids[1]);await releaseAction('release_request');
  await as(ids[3]);await releaseAction('release_approve');assert.equal((await row()).assigned_to,null);
  const requests=async()=> (await db.query('select * from public.my_case_requests()')).rows;
  await as(ids[1]);
  const mine=await requests();
  assert.deepEqual(mine.filter(r=>r.request_type==='Release').map(r=>r.decision).sort(),['Approved','Rejected']);
  assert.equal(mine.filter(r=>r.request_type==='Reopening'&&r.decision==='Rejected').length,1);
  await as(ids[2]);assert.deepEqual(await requests(),[]);
 }finally{await db.close();}
});
