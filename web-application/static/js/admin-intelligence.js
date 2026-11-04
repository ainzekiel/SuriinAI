// Training corpus tools, retained alongside the unified intelligence lists.
let corpusData = [];
let corpusCurrentPage = 1;
const corpusPerPage = 10;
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
function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}
// ── Training Corpus ──────────────────────────────────────────────────────────

let corpusCursor = null;
let corpusLoadMore;
async function loadTrainingCorpus(more = false) {
  try {
    const params = new URLSearchParams({ limit: '20' });
    if (more && corpusCursor) params.set('cursor', corpusCursor);
    const response = await makeAuthenticatedRequest(`/api/admin/training-corpus?${params}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    if (!data.success) throw new Error(data.error);
    corpusData = more ? [...corpusData, ...(data.corpus || [])] : (data.corpus || []);
    corpusCursor = data.pagination?.has_more ? data.pagination.next_cursor : null;
    renderCorpusTable(corpusData);
    document.getElementById('corpus-count').textContent = corpusData.length;
    if (!corpusLoadMore) {
      corpusLoadMore = document.createElement('button');
      corpusLoadMore.className = 'btn btn--secondary'; corpusLoadMore.textContent = 'Load more training records';
      corpusLoadMore.onclick = () => loadTrainingCorpus(true);
      document.getElementById('corpus-section').appendChild(corpusLoadMore);
    }
    corpusLoadMore.hidden = !corpusCursor;
    corpusLoadMore.style.display = corpusCursor ? 'inline-flex' : 'none';
  } catch (error) { console.error(error); showToast('Failed to load training corpus','error'); }
}

function renderCorpusTable(data = corpusData) {
  const tbody = document.getElementById('corpus-tbody');
  const emptyState = document.getElementById('corpus-empty');

  tbody.innerHTML = '';

  if (data.length === 0) {
    emptyState.style.display = 'block';
    return;
  }

  emptyState.style.display = 'none';

  // --- Pagination Logic ---
  const totalPages = Math.ceil(data.length / corpusPerPage);
  if (corpusCurrentPage > totalPages) corpusCurrentPage = totalPages;
  if (corpusCurrentPage < 1) corpusCurrentPage = 1;

  const startIndex = (corpusCurrentPage - 1) * corpusPerPage;
  const paginatedData = data.slice(startIndex, startIndex + corpusPerPage);

  // Update Pagination UI
  const paginationContainer = document.getElementById('corpus-pagination');
  const btnPrev = document.getElementById('corpus-pagination-prev');
  const btnNext = document.getElementById('corpus-pagination-next');
  const pageNumbersContainer = document.getElementById('corpus-pagination-numbers');

  if (paginationContainer) {
    paginationContainer.style.display = totalPages > 1 ? 'flex' : 'none';

    // Show/hide Previous button (hidden on page 1)
    if (btnPrev) btnPrev.style.display = corpusCurrentPage > 1 ? 'inline-flex' : 'none';

    // Show/hide Next button (hidden on last page)
    if (btnNext) btnNext.style.display = corpusCurrentPage < totalPages ? 'inline-flex' : 'none';

    // Generate page number buttons
    if (pageNumbersContainer) {
      pageNumbersContainer.innerHTML = '';
      for (let i = 1; i <= totalPages; i++) {
        const pageBtn = document.createElement('button');
        pageBtn.className = 'btn btn--sm';
        pageBtn.textContent = i;
        pageBtn.style.minWidth = '32px';
        pageBtn.style.padding = '4px 8px';
        pageBtn.style.borderRadius = '4px';
        pageBtn.style.fontSize = 'var(--font-xs)';
        pageBtn.style.fontWeight = '500';

        if (i === corpusCurrentPage) {
          // Active page styling
          pageBtn.style.background = 'var(--clr-accent, #6C63FF)';
          pageBtn.style.color = '#fff';
          pageBtn.style.border = '1px solid var(--clr-accent, #6C63FF)';
        } else {
          // Inactive page styling
          pageBtn.style.background = 'transparent';
          pageBtn.style.color = 'var(--clr-text-secondary)';
          pageBtn.style.border = '1px solid var(--clr-border)';
          pageBtn.style.cursor = 'pointer';
          pageBtn.addEventListener('click', () => {
            corpusCurrentPage = i;
            renderCorpusTable(data);
          });
        }
        pageNumbersContainer.appendChild(pageBtn);
      }
    }
  }

  paginatedData.forEach(item => {
    const row = document.createElement('tr');
    const classificationClass = item.classification === 'Confirmed Threat' ? 'danger' :
                                item.classification === 'Verified Safe' ? 'success' : 'warning';

    row.innerHTML = `
      <td style="max-width: 400px;" title="${escapeHtml(item.full_text || '')}">
        <div style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
          ${escapeHtml(item.anonymized_text || '—')}
        </div>
      </td>
      <td><span class="badge badge--${classificationClass}">${escapeHtml(item.classification)}</span></td>
      <td>${escapeHtml(formatDate(item.created_at))}</td>
    `;
    tbody.appendChild(row);
  });
}

// ── Export JSONL ─────────────────────────────────────────────────────────────

function initExportButton() {
  const btn = document.getElementById('btn-export-jsonl');
  if (!btn) return;

  btn.addEventListener('click', exportCorpusAsJsonl);
}

async function exportCorpusAsJsonl() {
  if (corpusData.length === 0) {
    showToast('No training data to export', 'error');
    return;
  }

  try {
    const fullData = [];
    let cursor = null;
    do {
      const params = new URLSearchParams({ limit: '20' });
      if (cursor) params.set('cursor', cursor);
      const response = await makeAuthenticatedRequest(`/api/admin/training-corpus?${params}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (!data.success) throw new Error(data.error);
      fullData.push(...(data.corpus || []));
      const next = data.pagination?.has_more ? data.pagination.next_cursor : null;
      if (next && next === cursor) throw new Error('Invalid corpus pagination cursor');
      cursor = next;
    } while (cursor);

    // Convert to JSONL format for LLM training
    const jsonlLines = fullData.map(item => {
      // Map classification to simple labels for LLM training
      const label = item.classification === 'Confirmed Threat' ? 'threat' :
                    item.classification === 'Verified Safe' ? 'safe' : 'unknown';

      return JSON.stringify({
        text: item.full_text || item.anonymized_text || '',
        label: label,
        platform: item.platform || 'Unknown',
        report_id: item.report_id || '',
        created_at: item.created_at || ''
      });
    });

    const jsonlContent = jsonlLines.join('\n');

    // Create download
    const blob = new Blob([jsonlContent], { type: 'application/jsonl' });
    const url = URL.createObjectURL(blob);
    const timestamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');

    const a = document.createElement('a');
    a.href = url;
    a.download = `suriin_training_corpus_${timestamp}.jsonl`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast(`Exported ${fullData.length} records as JSONL`, 'success');
  } catch (err) {
    console.error('[Admin Intelligence] Export error:', err);
    showToast('Failed to export corpus: ' + err.message, 'error');
  }
}

// ── Migrate Historical Data ──────────────────────────────────────────────────

function initMigrateButton() {
  const btn = document.getElementById('btn-migrate-data');
  if (!btn) return;

  btn.addEventListener('click', migrateHistoricalData);
}

async function migrateHistoricalData() {
  const btn = document.getElementById('btn-migrate-data');
  const statusDiv = document.getElementById('migration-status');
  const messageSpan = document.getElementById('migration-message');

  try {
    // Show loading state
    btn.disabled = true;
    btn.innerHTML = '<span>⏳</span><span>Migrating...</span>';
    if (statusDiv) {
      statusDiv.style.display = 'block';
      messageSpan.textContent = 'Migrating historical data...';
    }

    const response = await makeAuthenticatedRequest('/api/admin/migrate-historical-data', {
      method: 'POST'
    });

    if (!response.ok) {
      // Handle specific authentication errors
      if (response.status === 401) {
        console.error('[Admin Intelligence] Authentication failed for data migration');
        showToast('Authentication failed. Please refresh the page.', 'error');
        throw new Error('Authentication failed');
      }
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    if (!data.success) {
      throw new Error(data.error || 'Migration failed');
    }

    // Show success message
    if (statusDiv) {
      statusDiv.style.background = 'rgba(34, 197, 94, 0.1)';
      statusDiv.style.borderColor = 'rgba(34, 197, 94, 0.3)';
      messageSpan.textContent = `✅ Migration complete! Migrated: ${data.migrated}, Skipped: ${data.skipped}, Errors: ${data.errors}`;
    }

    showToast(`Migration complete! ${data.migrated} reports migrated.`, 'success');

    // Refresh corpus data
    await loadTrainingCorpus();

  } catch (err) {
    console.error('[Admin Intelligence] Migration error:', err);
    showToast('Migration failed: ' + err.message, 'error');

    if (statusDiv) {
      statusDiv.style.background = 'rgba(239, 68, 68, 0.1)';
      statusDiv.style.borderColor = 'rgba(239, 68, 68, 0.3)';
      messageSpan.textContent = '❌ Migration failed: ' + err.message;
    }
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<span>🔄</span><span>Migrate Historical Data</span>';
  }
}

// ── Utilities ─────────────────────────────────────────────────────────────────

function escapeHtml(text) {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.style.cssText = `
    background: ${type === 'error' ? '#ef4444' : type === 'success' ? '#22c55e' : '#6C63FF'};
    color: white;
    padding: 12px 20px;
    border-radius: 8px;
    margin-bottom: 10px;
    box-shadow: 0 4px 12px rgba(0,0,0,0.3);
    animation: slideIn 0.3s ease;
    font-size: 14px;
    max-width: 400px;
  `;
  toast.textContent = message;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.animation = 'slideOut 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

// ── Cleanup ───────────────────────────────────────────────────────────────────

window.addEventListener('beforeunload', () => {
  // Cleanup if needed
});
