/* Shared authenticated PDF preview; no external document viewer receives case data. */
(() => {
 function show(blob, filename='Suriin_Report.pdf') {
  if(blob.type!=='application/pdf')throw Error('The server did not return a PDF.');
  const prior=document.activeElement,url=URL.createObjectURL(blob),overlay=document.createElement('dialog');
  overlay.className='pdf-preview-overlay';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','PDF preview');
  const card=document.createElement('div');card.className='pdf-preview-card';
  const header=document.createElement('div');header.className='pdf-preview-header';
  const title=document.createElement('span');title.textContent='Suriin AI · Report preview';title.className='pdf-preview-header__title';
  const download=document.createElement('a');download.href=url;download.download=filename;download.textContent='Download PDF';download.className='pdf-preview-header__btn pdf-preview-header__btn--download';
  const close=document.createElement('button');close.textContent='Close preview';close.className='pdf-preview-header__btn pdf-preview-header__btn--close';
  const frame=document.createElement('iframe');frame.src=url;frame.title='Report PDF';frame.className='pdf-preview-frame';
  header.append(title,download,close);card.append(header,frame);overlay.append(card);document.body.append(overlay);overlay.showModal();
  const overflow=document.body.style.overflow;document.body.style.overflow='hidden';
  let closed=false;
  function cleanup(){if(closed)return;closed=true;overlay.close();overlay.remove();URL.revokeObjectURL(url);document.body.style.overflow=overflow;document.removeEventListener('keydown',keydown,true);prior?.focus();}
  function keydown(e){if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();cleanup();}if(e.key==='Tab'&&e.shiftKey&&document.activeElement===download){e.preventDefault();close.focus();}else if(e.key==='Tab'&&!e.shiftKey&&document.activeElement===close){e.preventDefault();download.focus();}}
  overlay.addEventListener('cancel',e=>{e.preventDefault();cleanup();});close.onclick=cleanup;overlay.onclick=e=>{if(e.target===overlay)cleanup();};document.addEventListener('keydown',keydown,true);close.focus();
 }
 async function caseReport(id,button){
  if(button){button.disabled=true;button.parentElement?.querySelector('.pdf-error')?.remove();}
  try{const token=await window.suriinSession.accessToken();const response=await fetch('/api/report/evidence-pdf?report_id='+encodeURIComponent(id),{headers:{Authorization:'Bearer '+token}});if(!response.ok)throw Error((await response.json()).error||'PDF unavailable');show(await response.blob(),'Suriin_Report_'+id.slice(-6).toUpperCase()+'.pdf');}
  catch(error){if(button){button.textContent='Retry PDF';button.title=error.message;}const status=document.createElement('p');status.className='pdf-error';status.setAttribute('role','alert');status.textContent=error.message;button?.parentElement?.append(status);}
  finally{if(button)button.disabled=false;}
 }
 window.SuriinPdfPreview={show,caseReport};
})();
