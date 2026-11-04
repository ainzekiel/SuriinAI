import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

test('PDF preview enters top layer and closes without losing underlying dialog scroll or focus',()=>{
 const revoked=[],listeners=new Map();let focused;
 class Element {
  constructor(tag){this.tag=tag;this.children=[];this.style={};this.events={};}
  setAttribute(){}
  append(...items){this.children.push(...items);}
  addEventListener(name,fn){this.events[name]=fn;}
  showModal(){this.open=true;}
  close(){this.open=false;}
  remove(){this.removed=true;}
  focus(){focused=this;}
 }
 const body=new Element('body');body.style.overflow='hidden';
 const prior=new Element('button');
 const document={body,activeElement:prior,createElement:tag=>new Element(tag),addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)};
 const context={document,window:{},URL:{createObjectURL:()=> 'blob:local',revokeObjectURL:url=>revoked.push(url)}};
 vm.runInNewContext(readFileSync('web-application/static/js/pdf-preview.js','utf8'),context);
 assert.throws(()=>context.window.SuriinPdfPreview.show({type:'text/html'}));
 context.window.SuriinPdfPreview.show({type:'application/pdf'},'case.pdf');
 const modal=body.children[0],header=modal.children[0].children[0];
 assert.equal(modal.tag,'dialog');assert.equal(modal.open,true);
 assert.equal(header.children[1].download,'case.pdf');
 assert.equal(header.children[1].href,'blob:local');
 listeners.get('keydown')({key:'Escape',preventDefault(){},stopImmediatePropagation(){}});
 assert.equal(modal.removed,true);assert.equal(modal.open,false);
 assert.equal(body.style.overflow,'hidden');assert.equal(focused,prior);
 assert.deepEqual(revoked,['blob:local']);assert.equal(listeners.size,0);
});
