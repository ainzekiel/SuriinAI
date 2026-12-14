/* Unified official intelligence lists. Each request is one 20-row cursor page. */
'use strict';
async function makeAuthenticatedRequest(url, options = {}) {
  const token = await window.suriinSession.accessToken();
  const response = await fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } });
  if (response.status === 503 || response.status === 401) {
    const error = new Error(response.status === 503 ? 'The database service is unavailable. Restart the app to reconnect.' : 'Your session has expired. Sign in again.');
    error.status = response.status;
    throw error;
  }
  return response;
}

const intelligencePages = Object.fromEntries(['whitelist', 'blacklist'].map(table =>
  [table, { source: 'ALL', cursors: [null], page: 0, generation: 0, loaded: false }]));
let intelligenceStarted = false;
let scraperPoll;

function renderCollectionSummary(job) {
  const status = document.getElementById('scrape-status');
  const summary = document.getElementById('scrape-summary');
  const details = document.getElementById('scrape-details');
  const results = job?.results || [];
  const processed = results.reduce((total, result) => total + (result.whitelist || 0) + (result.blacklist || 0), 0);
  status.dataset.state = job?.status || 'idle';
  status.textContent = !job ? 'Ready to update' : job.status === 'failed' ? 'Update failed. Please try again.' :
    job.status === 'partial' ? processed ? 'Lists updated · Limited coverage' : 'Update incomplete · No records collected' : 'Lists updated';
  summary.hidden = !results.length;
  summary.open = false;
  details.replaceChildren();
  for (const result of results) {
    const card = document.createElement('div'); card.className = 'collection-source';
    const badge = document.createElement('span'); badge.className = `badge badge-${result.source.toLowerCase()}`;
    badge.textContent = result.source; card.append(badge);
    const counts = document.createElement('div'); counts.className = 'collection-source__counts';
    for (const [label, count] of [['Whitelist', result.whitelist || 0], ['Blacklist', result.blacklist || 0]]) {
      const item = document.createElement('span'); const value = document.createElement('strong');
      value.textContent = count.toLocaleString(); item.append(value, label); counts.append(item);
    }
    card.append(counts);
    const note = document.createElement('p'); note.className = 'collection-source__note';
    const notices = [];
    if (result.errors?.length) notices.push('Some official pages could not be reached.');
    if (result.warnings?.length) notices.push('Some pages did not provide readable records.');
    if (result.truncated) notices.push('More records may be available in a longer update.');
    note.textContent = notices.length ? `${notices.join(' ')} Existing records are retained.` : 'Available sources checked. Counts show records processed during this update.';
    card.append(note);
    for(const issue of [...(result.errors||[]),...(result.warnings||[])]){
      const line=document.createElement('p');line.className='collection-source-note';
      line.textContent=(issue.url?issue.url+' � ':'')+(issue.message||'Source unavailable');card.append(line);
    }
    if(result.truncated){const line=document.createElement('p');line.textContent='Page limit reached. This run does not cover every source record.';card.append(line);}
    details.append(card);
  }
}

async function loadIntelligence(table, reset = false) {
  const state = intelligencePages[table];
  if (reset) { state.cursors = [null]; state.page = 0; }
  const generation = ++state.generation;
  const params = new URLSearchParams({ source: state.source });
  if (state.cursors[state.page]) params.set('cursor', state.cursors[state.page]);
  const status = document.getElementById(`${table}-status`);
  status.textContent = 'Loading…';
  try {
    const response = await makeAuthenticatedRequest(`/api/v1/admin/${table}?${params}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to load list');
    if (generation !== state.generation) return;
    state.loaded = true;
    state.cursors[state.page + 1] = data.pagination.next_cursor;
    const tbody = document.getElementById(`${table}-tbody`);
    tbody.replaceChildren();
    for (const record of data.records) {
      const row = document.createElement('tr');
      for (const value of [record.entity_name, record.domain || 'No verified domain']) {
        const cell = row.insertCell(); cell.textContent = value;
      }
      const badge = document.createElement('span');
      badge.className = `badge badge-${String(record.source).toLowerCase()}`;
      badge.textContent = record.source; row.insertCell().append(badge);
      const reasonCell = row.insertCell();
      reasonCell.textContent = table === 'whitelist' ? (record.registration_number || '—') : (record.reason || '—');
      if (table === 'blacklist' && (record.record_type || record.data?.record_type) === 'consumer_warning') {
        const note = document.createElement('small');
        note.textContent = 'General consumer advisory � not a named scam entity; excluded from scam matching';
        note.style.display = 'block'; reasonCell.prepend(note);
      }
      if (table === 'whitelist') row.insertCell().textContent = record.category || '—';
      const cell = row.insertCell();
      const safeUrl = value => { try { const url=new URL(value); return ['http:', 'https:'].includes(url.protocol) ? url.href : null; } catch { return null; } };
      const exact = [record.scraped_from_url,record.data?.scraped_from_url,record.evidence_url,record.data?.evidence_url,record.advisory_url,record.registry_url].map(safeUrl).find(Boolean);
      const index = [record.index_url,record.data?.index_url].map(safeUrl).find(Boolean);
      const addLink=(url,label)=>{const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=label;link.title=url;link.style.display='block';cell.append(link);return link;};
      if(exact) addLink(exact,'Source document');
      if(index && index!==exact) addLink(index,'Scraped list / index');
      if(!index){
        const directory=record.source==='SEC' ? (table==='blacklist' ? 'https://appointment.sec.gov.ph/investors-education-and-information/advisories/' : record.category==='Capital Market' ? 'https://eramp.sec.gov.ph/capital-market-participants' : record.category==='Financing' ? 'https://www.sec.gov.ph/lending-companies-and-financing-companies-2/list-of-financing-companies/' : 'https://www.sec.gov.ph/lending-companies-and-financing-companies-2/list-of-lending-companies-2/') : record.source==='DTI' ? (table==='blacklist' ? 'https://www.dti.gov.ph/uncategorized/dti-advisories' : 'https://trustmark.dti.gov.ph/obd') : null;
        if(directory && directory!==exact)addLink(directory,'Publisher directory (fallback)');
      }
      if(!exact && !index){const note=document.createElement('small');note.textContent='Exact source URL not recorded; update lists to capture provenance.';cell.append(note);}
      const sourceUrl=index||exact;
      if(sourceUrl){const link=document.createElement('a');link.href=sourceUrl;link.target='_blank';link.rel='noopener noreferrer';badge.replaceWith(link);link.append(badge);}
      if (record.historical_advisory) {
        const note = document.createElement('small');
        note.textContent = `Historical advisory${record.published_date ? ' · ' + record.published_date : ''}`;
        note.style.display = 'block'; cell.append(note);
      }
      tbody.append(row);
    }
    status.textContent = data.records.length ? `Page ${state.page + 1} · ${data.records.length} records` : 'No records for this source.';
    document.getElementById(`${table}-prev`).disabled = state.page === 0;
    document.getElementById(`${table}-next`).disabled = !data.pagination.has_more;
  } catch (error) {
    if (generation === state.generation) status.textContent = error.message;
  }
}

async function pollScrapers() {
  const button = document.getElementById('scrape-now');
  const status = document.getElementById('scrape-status');
  try {
    const response = await makeAuthenticatedRequest('/api/v1/admin/scrapers/status');
    if (!response.ok) throw new Error('Unable to check collection status');
    const { job } = await response.json();
    if (!job || job.status !== 'running') {
      clearTimeout(scraperPoll); button.disabled = false; button.textContent = 'Update Lists';
      button.setAttribute('aria-busy', 'false');
      renderCollectionSummary(job);
      if (job) await Promise.all(['whitelist', 'blacklist'].map(table => loadIntelligence(table, true)));
      return;
    }
    button.disabled = true; button.textContent = 'Updating…'; button.setAttribute('aria-busy', 'true');
    status.dataset.state = 'running'; status.textContent = 'Checking official sources…';
    scraperPoll = setTimeout(pollScrapers, 2500);
  } catch (error) {
    console.warn('[Intelligence collection]', error);
    button.disabled = false; button.textContent = 'Update Lists'; button.setAttribute('aria-busy', 'false');
    status.dataset.state = 'failed'; status.textContent = [401, 503].includes(error.status) ? error.message : 'Unable to check the update. Please try again.';
  }
}

async function startIntelligence(detail) {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => startIntelligence(detail), { once: true });
    return;
  }
  if (!detail?.user || detail.role !== 'admin' || intelligenceStarted) return;
  intelligenceStarted = true;
  await Promise.all([loadIntelligence('blacklist'), loadIntelligence('whitelist')]);
  await pollScrapers();
}

document.addEventListener('DOMContentLoaded', () => {
  for (const table of ['whitelist', 'blacklist']) {
    document.getElementById(`${table}-source`).onchange = event => {
      intelligencePages[table].source = event.target.value; loadIntelligence(table, true);
    };
    document.getElementById(`${table}-prev`).onclick = () => {
      if (intelligencePages[table].page > 0) { intelligencePages[table].page--; loadIntelligence(table); }
    };
    document.getElementById(`${table}-next`).onclick = () => {
      const state = intelligencePages[table]; if (state.cursors[state.page + 1]) { state.page++; loadIntelligence(table); }
    };
  }
  document.querySelectorAll('[data-intelligence-tab]').forEach(button => {
    button.onclick = () => {
      document.querySelectorAll('[data-intelligence-tab]').forEach(tab => tab.classList.toggle('user-tab--active', tab === button));
      for (const table of ['whitelist', 'blacklist']) {
        document.getElementById(`${table}-section`).style.display = table === button.dataset.intelligenceTab ? 'block' : 'none';
      }
    };
  });
  document.getElementById('scrape-now').onclick = async () => {
    const button = document.getElementById('scrape-now'); button.disabled = true; button.textContent = 'Updating…';
    button.setAttribute('aria-busy', 'true'); document.getElementById('scrape-summary').open = false;
    document.getElementById('scrape-status').textContent = 'Starting update…';
    try {
      const response = await makeAuthenticatedRequest('/api/v1/admin/scrapers/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sources: ['SEC', 'DTI'] }) });
      const data = await response.json();
      if (!response.ok && response.status !== 409) throw new Error(data.error || 'Collection failed');
      await pollScrapers();
    } catch (error) {
      console.warn('[Intelligence collection]', error);
      button.disabled = false; button.textContent = 'Update Lists'; button.setAttribute('aria-busy', 'false');
      const status = document.getElementById('scrape-status'); status.dataset.state = 'failed';
      status.textContent = [401, 503].includes(error.status) ? error.message : 'Unable to start the update. Please try again.';
    }
  };
  startIntelligence(window.__suriinAuthData);
});
window.addEventListener('suriin:auth-ready', event => startIntelligence(event.detail));
window.addEventListener('beforeunload', () => clearTimeout(scraperPoll));
