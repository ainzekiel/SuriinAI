import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('internal notes are staff-only and verdict reasons remain reporter-readable',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;
  grant usage on schema auth to authenticated;
  create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;create publication supabase_realtime;`);
  for(const f of ['schema.sql','sql/expert-review-reason.sql','sql/expert-private-notes.sql'])await db.exec(await readFile(new URL('../'+f,import.meta.url),'utf8'));
  const user='00000000-0000-4000-8000-000000000001',expert='00000000-0000-4000-8000-000000000002';
  await db.query('insert into auth.users(id) values($1),($2)',[user,expert]);await db.query("update public.users set role='expert' where id=$1",[expert]);
  await db.query("insert into public.scam_reports(id,user_id,assigned_to,status,data) values('test',$1,$2,'Under Investigation','{\"expert_notes\":\"Internal\"}')",[user,expert]);
  const as=async id=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role authenticated');};
  await as(expert);await db.query("select public.suriin_patch_record('scam_reports','test',$1)",[JSON.stringify({expert_notes:'Private draft',verdict_reason:'Requests a code'})]);
  assert.equal((await db.query("select public.get_case_internal_notes(array['test']) as notes")).rows[0].notes.test,'Private draft');
  await as(user);const row=(await db.query("select data from public.scam_reports where id='test'")).rows[0];assert.equal(row.data.expert_notes,undefined);assert.equal(row.data.verdict_reason,'Requests a code');
  assert.deepEqual((await db.query("select public.get_case_internal_notes(array['test']) as notes")).rows[0].notes,{});
  await assert.rejects(db.query('select * from private.case_internal_notes'),/permission denied/);
 }finally{await db.close();}
});
