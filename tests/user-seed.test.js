import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('user demo seed is additive and preserves reviews and private notes',async()=>{
 const db=new PGlite();
 try {
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
   create schema auth;create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
   create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
   create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
   create publication supabase_realtime;`);
  for(const path of ['schema.sql','sql/expert-private-notes.sql'])await db.exec(await readFile(new URL('../'+path,import.meta.url),'utf8'));
  await db.exec(`insert into auth.users(id,email) values('00000000-0000-4000-8000-000000000001','user@example.test'),('00000000-0000-4000-8000-000000000002','expert@example.test');
   update public.users set role='expert' where id='00000000-0000-4000-8000-000000000002';`);
  const sql=(await readFile(new URL('../sql/seed-user-reports.sql',import.meta.url),'utf8')).replaceAll('622f296c-eb3f-4b40-b9d1-ff6c5fa1afce','00000000-0000-4000-8000-000000000001');
  await db.exec(sql);
  const rows=(await db.query('select * from public.scam_reports')).rows;
  assert.equal(rows.find(r=>r.data.seed_scenario==='safe').data.expert_verdict,'Verified Safe');
  assert.equal(rows.length,7);assert.equal(rows.filter(r=>r.status==='Resolved').length,2);
  for(const r of rows){assert.ok(r.risk_score>=.9);assert.equal(r.data.risk_level,'CRITICAL');if(r.data.scan_snapshot){assert.equal(r.data.scan_snapshot.version,1);assert.ok(Math.abs(r.risk_score*100-r.data.scan_snapshot.final_risk_score)<1e-9);}assert.ok(r.data.evidence_items.length);assert.equal(r.data.is_demo,true);assert.equal(r.data.expert_notes,undefined);}
  await db.query("update public.scam_reports set data=data||'{\"verdict_reason\":\"Keep my review\"}' where id=$1",[rows[0].id]);
  await db.exec(sql);
  assert.equal((await db.query('select count(*)::int as n from public.scam_reports')).rows[0].n,7);
  assert.equal((await db.query('select data from public.scam_reports where id=$1',[rows[0].id])).rows[0].data.verdict_reason,'Keep my review');
 } finally {await db.close();}
});

