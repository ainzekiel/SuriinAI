'use strict';
const $=s=>document.querySelector(s);
const all=s=>document.querySelectorAll(s);
function menu(open){
  $('#menu').setAttribute('aria-expanded',String(open));
  $('#nav').classList.toggle('open',open);
}
$('#menu').onclick=()=>menu(!$('#nav').classList.contains('open'));
document.addEventListener('click',event=>{if(!event.target.closest('#menu')) menu(false)});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && $('#nav').classList.contains('open')){menu(false);$('#menu').focus()}
});
const views={
  user:'Open a reviewed report to read the expert’s explanation and download a PDF.',
  expert:'Experts inspect a claimed case and add recommendations before submitting a verdict.',
  admin:'Administrators track unassigned reports, active investigations and expert workloads.',
  analytics:'Compare report activity over time, by platform and by scam category.',
  audit:'Filter recorded events by actor, action, role, status or date.',
  report:'Preview the incident report and confirm its reference before saving a copy.'
};
all('[data-view]').forEach(b=>b.onclick=()=>{
  const id=b.dataset.view;
  all('[data-view]').forEach(a=>a.setAttribute('aria-pressed',String(a===b)));
  $('#zoom').href=$('#full').href=$('#shot').src='assets/'+id+'.webp';
  $('#description').textContent=$('#shot').alt=views[id];
});
const player=$('video');
all('[data-time]').forEach(b=>b.onclick=()=>{
  player.currentTime=Number(b.dataset.time);
  player.play().catch(()=>player.focus());
  player.scrollIntoView({block:'center'});
});
$('#copy').onclick=async()=>{
  try{
    await navigator.clipboard.writeText('chrome://extensions');
    $('#copy').textContent='Address copied';
  }catch{
    const selection=window.getSelection();
    selection.selectAllChildren($('li:nth-child(2) code'));
    $('#copy').textContent='Address selected — copy manually';
  }
};
const r=window.releaseInfo;
all('[data-ver]').forEach(el=>el.textContent=r.version);
$('[data-size]').textContent=Math.ceil(r.size/1024)+' KB';
$('#checksum').textContent=r.sha256;
if(r.origin){
  $('[data-mode]').textContent='Desktop Chrome';
  $('#service b').textContent='Connect your account';
  const link=document.createElement('a');
  link.href=r.origin;link.textContent='Open Suriin AI';
  $('#service p').replaceChildren(link,' in the same Chrome profile after installation. Sign in to access reports and expert review.');
  $('#connection').textContent='Check that '+r.origin+' is available and that Chrome allows access to the site. Reload the extension and webpage after installing an update.';
}
