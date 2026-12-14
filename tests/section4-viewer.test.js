import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

test('audit viewer searches past the first page, filters and renders ten rows safely', async () => {
  const rows = Array.from({length: 27}, (_,i) => ({
    id:String(i), actor_id:'actor-'+i, actor_role:i===24?'expert':'user',
    target_type:'<unsafe>', target_id:'report-'+i, timestamp:'2026-12-01T12:00:00Z',
    action:'REPORT_SUBMITTED', outcome:i===24?'failed':'success'
  }));
  const query = {select(){return this}, order(){return this},
    range(offset){return Promise.resolve({data:rows.slice(offset,offset+8)})}};
  const element = () => ({options:[],style:{},classList:{add(){}},children:[],
    add(x){this.options.push(x)},appendChild(x){this.children.push(x)},
    set innerHTML(v){this.html=v;this.children=[]}, addEventListener(){}});
  const nodes={};
  const document={getElementById:id=>nodes[id]??=element(),createElement:element};
  const window={addEventListener(){},__suriinSupabase:{from:()=>query,
    channel:()=>({on(){return this},subscribe(){return this}})}};
  const ctx=vm.createContext({document,window,location:{search:''},URLSearchParams,
    Option:class {constructor(text,value){this.value=value}},clearTimeout,setTimeout});
  const run=code=>vm.runInContext(code,ctx);
  run(await readFile(new URL('../web-application/static/js/admin-audit-logs.js',import.meta.url),'utf8'));
  run('loadAuditLogs()');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(nodes['audit-count'].textContent,'27 entries');
  assert.equal(nodes['audit-tbody'].children.length,10);
  run('auditCurrentPage=3; renderAuditTable()');
  assert.equal(nodes['audit-tbody'].children.length,7);
  run("currentSearch='report-24'; currentFilter={role:'expert',outcome:'failed',action:'REPORT_SUBMITTED',startDate:'2026-11-30',endDate:'2026-12-02'};renderAuditTable()");
  assert.equal(nodes['audit-tbody'].children.length,1);
  assert.match(nodes['audit-tbody'].children[0].html,/&lt;unsafe&gt;/);
  assert.equal(run("currentFilter.endDate='2026-11-30';getFilteredAuditLogsForPdf().length"),0);
});
