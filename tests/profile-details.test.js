import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {PGlite} from '@electric-sql/pglite';
for(const name of ['settings','expert-settings','admin-settings']) test(`${name} saves gender, address and contact number`,async()=>{
 const source=readFileSync(`web-application/static/js/${name}.js`,'utf8');
 const start=source.indexOf('function setupUpdateProfileForm('),end=source.indexOf('\nfunction ',start+1);
 let submit,patch;
 const nodes=new Map();const values={'settings-first-name':'Test','settings-last-name':'Person','settings-display-name':'Test Person','settings-phone':'+639001234567','settings-gender':'Female','settings-address':' Sample street '};
 const get=id=>{if(!nodes.has(id))nodes.set(id,{value:values[id]||'',classList:{add(){},remove(){}},addEventListener(event,fn){submit=fn;},querySelector(){return null;}});return nodes.get(id);};
 const ctx=vm.createContext({document:{getElementById:get},window:{suriinSession:{updateProfile:async()=>{}}},console,showToast(){},showSettingsToast(){},showAdminToast(){}});
 vm.runInContext(source.slice(start,end<0?undefined:end),ctx);
 ctx.setupUpdateProfileForm({id:'test-user'},{table:()=>({record:()=>({update:async value=>{patch=value;}})})});
 await submit({preventDefault(){}});assert.equal(patch.gender,'Female');assert.equal(patch.address,'Sample street');assert.equal(patch.phone,'+639001234567');
});
test('signup trigger preserves profile fields and agreement through email confirmation',async()=>{
 const db=new PGlite();try{
 await db.exec('create schema private; create schema auth; create table public.users(id text,email text,name text,data jsonb); create table auth.users(id text,email text,raw_user_meta_data jsonb);');
 await db.exec(readFileSync('sql/profile-details.sql','utf8'));
 await db.exec('create trigger profile after insert on auth.users for each row execute function private.create_profile();');
 const metadata={gender:'Female',address:'Sample street',phone:'+639001234567',privacyAcceptedAt:'2026-11-08',termsAcceptedAt:'2026-11-08'};
 await db.query('insert into auth.users values ($1,$2,$3)', ['test','test@example.test',JSON.stringify(metadata)]);
 const {rows}=await db.query('select data from public.users');for(const [key,value] of Object.entries(metadata))assert.equal(rows[0].data[key],value);
 }finally{await db.close();}
});
