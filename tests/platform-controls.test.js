import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('platform controls enforce signup, maintenance and validated values',async()=>{
 const db=new PGlite();try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;grant usage on schema auth to anon,authenticated,service_role;
 create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
 create publication supabase_realtime;`);
 await db.exec(await readFile('schema.sql','utf8'));
 await db.exec(await readFile('sql/platform-controls.sql','utf8'));
 const user='00000000-0000-4000-8000-000000000001',admin='00000000-0000-4000-8000-000000000002',next='00000000-0000-4000-8000-000000000003';
 await db.query('insert into auth.users(id,email) values($1,$2),($3,$4)',[user,'user@example.com',admin,'admin@example.com']);
 await db.query("update public.users set role='admin' where id=$1",[admin]);
 await db.exec(`insert into public.system_config values('global_settings','{"acceptNewRegistrations":false,"maintenanceMode":true}');`);
 await assert.rejects(db.query('insert into auth.users(id,email) values($1,$2)',[next,'next@example.com']),/registrations/);
 await assert.rejects(db.exec(`update public.system_config set data='{"aiConfidenceThreshold":101}'`),/threshold/);
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated');
 assert.equal((await db.query('select private.platform_available() as allowed')).rows[0].allowed,false);
 await assert.rejects(db.query("insert into public.scam_reports(id,user_id,status) values('blocked',$1,'Pending')",[user]),/maintenance/);
 await db.query("select set_config('request.jwt.claim.sub',$1,false)",[admin]);
 assert.equal((await db.query('select private.platform_available() as allowed')).rows[0].allowed,true);
 await db.exec(`update public.system_config set data='{"maintenanceMode":false,"acceptNewRegistrations":true}' where id='global_settings';reset role;`);
 await db.query('insert into auth.users(id,email) values($1,$2)',[next,'next@example.com']);
 }finally{await db.close();}
});
