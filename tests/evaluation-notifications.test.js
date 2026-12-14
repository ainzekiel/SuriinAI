import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
const read = path => readFile(new URL('../'+path,import.meta.url),'utf8');
test('evaluation provisioning, duplicate protection and report notification audit',async()=>{
 const db=new PGlite({extensions:{pgcrypto}});
 try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; grant usage on schema auth to anon,authenticated,service_role;
    create table auth.users(id uuid primary key,email text unique,raw_user_meta_data jsonb,instance_id uuid,aud text,role text,encrypted_password text,email_confirmed_at timestamptz,raw_app_meta_data jsonb,created_at timestamptz,updated_at timestamptz,confirmation_token text,recovery_token text,email_change text,email_change_token_new text,email_change_token_current text,reauthentication_token text,phone_change text,phone_change_token text);
    create table auth.identities(id uuid primary key,user_id uuid references auth.users,provider_id text,identity_data jsonb,provider text,created_at timestamptz,updated_at timestamptz,unique(provider_id,provider));
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create publication supabase_realtime;
  `);
  await db.exec(await read('schema.sql'));
  await db.exec(await read('sql/notification-audit.sql'));
  const setup=await read('evaluation/create-test-accounts.sql');
  const rows=(await db.exec(setup)).at(-1).rows;
  assert.equal(rows.length,3);
  assert.equal(new Set(rows.map(r=>r.password)).size,3);
  for(const r of rows){
    const result=await db.query(`select p.role from public.users p join auth.users u using(id)
      join auth.identities i on i.user_id=u.id where u.email=$1 and u.email_confirmed_at is not null
      and extensions.crypt($2,u.encrypted_password)=u.encrypted_password`,[r.login_email,r.password]);
    assert.equal(result.rows[0].role,r.app_role);
  }
  await assert.rejects(db.exec(setup),/already exists/);
  await db.exec(`insert into public.scam_reports(id,user_id,status) select 'case1',id,'pending' from public.users where role='user';
    insert into public.staff_notifications values ('n1','expert','new_report','test',now(),false,'{"report_id":"case1"}');
    insert into public.user_notifications(id,user_id,type,message,created_at,data) select 'n2',id,'report_resolved','test',now(),'{"reportId":"case1"}' from public.users where role='user';
    update public.user_notifications set is_read=true where id='n2';`);
  assert.equal((await db.query("select id from public.audit_logs where target_id='case1' and action='REPORT_NOTIFICATION_CREATED'")).rows.length,2);
 } finally {await db.close()}
});

import vm from 'node:vm';
test('open extension inbox polls and toggles one receipt both ways',async()=>{
 const source=await read('chrome-extension/popup.js');
 let poll,button,current=[],hidden=true;
 const ctx={
   isAuthenticated:true,viewNotifications:{getClientRects:()=>[1]},
   setInterval(fn,delay){assert.equal(delay,10000);poll=fn},
   document:{hidden:false,addEventListener(){},getElementById:()=>null,createElement(){
     button={lastChild:{},setAttribute(){},addEventListener(_,fn){this.click=()=>fn({stopPropagation(){}})}};
     return {dataset:{},querySelector:()=>button,addEventListener(){}};
   }},
   notifList:{appendChild(){}},notifEmpty:{style:{}},btnMarkAllNotif:null,
   notifBadge:{classList:{add(){hidden=true},remove(){hidden=false}}},
   escapeHtml:String,formatTimeAgo:()=>'',console,
   chrome:{runtime:{async sendMessage(msg){
     if(msg.action==='CHECK_NOTIFICATIONS')return {success:true,notifications:structuredClone(current)};
     assert.equal(msg.action,'MARK_NOTIFICATION_READ');
     assert.equal(msg.notificationId,'n1');
     assert.equal(typeof msg.read,'boolean');
     current[0].isRead=msg.read;
     return {success:true};
   }}}
 };
 vm.runInNewContext(source.slice(source.indexOf('let _cachedNotifications'),source.indexOf('function formatTimeAgo(')),ctx);
 await poll();assert.equal(hidden,true);
 current=[{id:'n1',isRead:false,message:'Example'}];
 await poll();assert.equal(hidden,false);assert.equal(button.title,'Mark as read');
 await button.click();assert.equal(hidden,true);assert.equal(button.title,'Mark as unread');
 await button.click();assert.equal(hidden,false);assert.equal(button.title,'Mark as read');
});
