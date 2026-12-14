/**
 * dashboard.js â€” Suriin AI Real-Time Dashboard Logic
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 * Handles:
 *   1. Real-time PostgreSQL listeners (onSnapshot) for the Reports collection
 *   2. User Dashboard: filtered to current user's reports only
 *   3. Expert Dashboard: all reports, with status filtering and update actions
 *   4. Stats card computation
 *   5. Toast notifications for status changes
 *   6. Report Details Modal (open/close/populate)
 *   7. PDF Evidence Download (print-based)
 * â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
 */

'use strict';

console.log('[Dashboard.js] File loaded successfully');

// Wait for auth event or check if already ready
function checkAuthAndInit() {
  console.log('[Dashboard.js] checkAuthAndInit called');
  console.log('[Dashboard.js] Auth ready?', window.__suriinAuthReady);
  console.log('[Dashboard.js] Auth data?', window.__suriinAuthData);
  
  if (window.__suriinAuthReady && window.__suriinAuthData) {
    const { user, role } = window.__suriinAuthData;
    console.log('[Dashboard.js] Initializing with stored auth data');
    initDashboard(user, role);
  }
}

// Check immediately
setTimeout(checkAuthAndInit, 0);

// Also listen for event in case auth finishes after this script loads
window.addEventListener('suriin:auth-ready', (e) => {
  console.log('[Dashboard.js] Received suriin:auth-ready event');
  const { user, role } = e.detail;
  initDashboard(user, role);
});

// â”€â”€ State â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
let allReports         = [];
let currentFilter      = 'all';  // status filter
let currentVerdictFilter = 'all';  // verdict filter
let currentTab         = 'active'; // 'active' | 'resolved'
let snapshotUnsubscribe = null;
let dashboardInitialized = false; // guard against double-init
let renderCount        = 0;       // 0 = first render, animate rows; >0 = silent swap
let lastSnapshotHash   = null;    // deduplicate identical snapshot fires (null = never rendered)
let userCurrentPage    = 1;       // current page for pagination
const userReportsPerPage = 10;    // items per page

// â”€â”€ Page detection â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const isDashboardExpertPage = window.location.pathname.includes('admin-dashboard');

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  MAIN INIT
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function initDashboard(user, role) {
  if (!user || dashboardInitialized) return; // prevent double-init from both checkAuthAndInit + event

  const db = window.__suriinRecords;
  if (!db) {
    console.error('[Dashboard.js] PostgreSQL not available. Will retry on next auth event.');
    // Don't set dashboardInitialized = true here - allow retry when PostgreSQL is ready
    return;
  }
  
  // Initialize dashboard for user
  dashboardInitialized = true; // Set to true only after PostgreSQL check passes

  initFilterChips();
  initTabs();
  setupModal();
  // Notification bell is now handled by notification-bell.js
  // setupNotificationBell(user, db);

  // â”€â”€ Set up the real-time listener â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const reportsRef = db.table('scam_reports').sort('created_at','desc').limit(20);

  // Query without orderBy to avoid composite-index requirement while the index
  // may still be building, and to handle mixed created_at types (PostgreSQL
  // Timestamp vs ISO string). Sorting is done client-side after fetch.
  let query;
  if (isDashboardExpertPage) {
    query = reportsRef;
    // Expert query: all reports
  } else {
    query = reportsRef.filter('user_id', '==', user.id);
    // User query: filtered by user_id
  }

  // Normalise a created_at value (PostgreSQL Timestamp or ISO string) to ms.
  function toMs(val) {
    if (!val) return 0;
    if (typeof val === 'object' && typeof val.toMillis === 'function') return val.toMillis();
    if (typeof val === 'object' && val.seconds) return val.seconds * 1000;
    return new Date(val).getTime() || 0;
  }

  snapshotUnsubscribe = query.subscribe(
    (snapshot) => {
      // Build a lightweight hash of doc-ids + statuses to detect real changes
      const hash = snapshot.docs.map(d => d.id + (d.data().status || '')).join(',');
      if (lastSnapshotHash !== null && hash === lastSnapshotHash) {
        return; // identical to last render â€” skip
      }
      lastSnapshotHash = hash;

      allReports = [];
      snapshot.forEach((doc) => {
        allReports.push({ id: doc.id, ...doc.data() });
      });
      // Populate allReports array
      // Sort newest-first client-side (handles mixed Timestamp / ISO string types)
      allReports.sort((a, b) => toMs(b.created_at) - toMs(a.created_at));

      updateStats();
      renderTable();
    },
    (error) => {
      console.error('[SuriinAI Dashboard] Snapshot error:', error);
      showToast('Failed to load reports. Check PostgreSQL rules.', 'error');
    }
  );

  // â”€â”€ Open modal from URL param (if present) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const params = new URLSearchParams(window.location.search);
  const targetReportId = params.get('report_id');
  if (targetReportId) {
    openReportModal(targetReportId);
  }
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  STATS
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function updateStats() {
  if (isDashboardExpertPage) {
    updateExpertStats();
  } else {
    updateUserStats();
  }
}

async function updateUserStats() {
  const { data, error } = await window.__suriinSupabase.rpc('suriin_dashboard_stats');
  if (error) { console.error(error); return; }
  animateCounter('stat-total', data.total);
  animateCounter('stat-under-investigation', data.investigating);
  animateCounter('stat-confirmed', data.confirmed);
  animateCounter('stat-verified-safe', data.safe);
}

function updateExpertStats() {
  const total         = allReports.length;
  const pending       = allReports.filter(r => r.status === 'Unassigned' || r.status === 'Pending').length;
  const investigating = allReports.filter(r => r.status === 'Under Review' || r.status === 'Under Investigation').length;
  const resolved      = allReports.filter(r => r.status === 'Resolved' || r.status === 'Reviewed').length;

  animateCounter('stat-total', total);
  animateCounter('stat-pending', pending);
  animateCounter('stat-investigating', investigating);
  animateCounter('stat-resolved', resolved);
}

/** Smoothly animates a counter from its current value to the target.
 *  On the very first render (renderCount === 0) we set the value directly
 *  to avoid a rAF animation loop causing stat-card layout shifts on load. */
function animateCounter(elementId, target) {
  const el = document.getElementById(elementId);
  if (!el) return;

  // Strip skeleton state the first time real data arrives
  if (el.classList.contains('is-skeleton')) {
    el.classList.remove('is-skeleton');
    const label = el.parentElement && el.parentElement.querySelector('.stat-card__label');
    if (label) label.classList.remove('is-skeleton');
  }

  const current = parseInt(el.textContent) || 0;
  if (current === target) return;

  // First ever render: instant set â€” no animation to cause layout bounce
  if (renderCount === 0) {
    el.textContent = target;
    return;
  }

  const duration = 400;
  const start    = performance.now();

  function tick(now) {
    const elapsed  = now - start;
    const progress = Math.min(elapsed / duration, 1);
    const eased    = 1 - Math.pow(1 - progress, 3);
    const value    = Math.round(current + (target - current) * eased);
    el.textContent = value;
    if (progress < 1) requestAnimationFrame(tick);
  }

  requestAnimationFrame(tick);
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  TABLE RENDERING
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function renderTable() {
  const tbody      = document.getElementById('reports-tbody');
  const emptyState = document.getElementById('empty-state');
  const countEl    = document.getElementById('report-count');
  const reportsSection = document.querySelector('.reports-section');
  
  // Render table with current reports data
  
  if (!tbody) return;

  // Apply tab + status/verdict filters
  const statusHeading=document.getElementById('user-status-column');if(statusHeading)statusHeading.hidden=currentTab==='resolved';
  const verdictHeading=document.getElementById('user-verdict-column'); if(verdictHeading)verdictHeading.hidden=currentTab!=='resolved';
  const filtered = allReports.filter(r => window.UserReportView.matches(r,currentTab,currentFilter,currentVerdictFilter));

  // Show empty state inside table when no reports
  // Keep the table structure and filters visible
  if (allReports.length === 0) {
    if (emptyState) emptyState.style.display = 'none'; // Hide standalone empty state
    // Show empty message inside table body
    tbody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 48px 24px;">
          <div style="color: var(--clr-text-muted);">
            <div style="font-size: 2.5rem; margin-bottom: 16px;" aria-hidden="true">&#128237;</div>
            <div style="font-weight: 600; font-size: var(--font-md); margin-bottom: 8px; color: var(--clr-text-secondary);">No reports submitted yet</div>
            <div style="font-size: var(--font-sm); max-width: 400px; margin: 0 auto; line-height: 1.5;">
              You haven't submitted any scam reports yet. Install the <strong>Suriin AI Chrome Extension</strong> and browse normally &mdash; it will automatically detect and submit suspicious content for analysis.
            </div>
          </div>
        </td>
      </tr>
    `;
  } else {
    if (emptyState) emptyState.style.display = 'none';
  }

  // Update count (reflects filtered subset)
  if (countEl) {
    countEl.textContent = `${filtered.length} report${filtered.length !== 1 ? 's' : ''}`;
  }

  // If no reports at all, empty message was already set above - skip row building
  if (allReports.length === 0) {
    return;
  }

  // Build all row HTML in memory first, then swap atomically (no bounce)
  // Only apply entrance animation on the very first render; subsequent
  // onSnapshot updates (status changes, new reports) swap silently.
  const isFirstRender = renderCount === 0;
  renderCount++;

  let rowsHtml = '';
  if (filtered.length === 0 && allReports.length > 0) {
    // Filters active but no matches â€” full styled empty state (table never collapses)
    const cols = isDashboardExpertPage ? 8 : currentTab === 'resolved' ? 6 : 5;
    rowsHtml = `
      <tr class="filter-empty-row">
        <td colspan="${cols}">
          <div class="filter-empty-state">
            <svg class="filter-empty-state__icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8"/>
              <line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <p class="filter-empty-state__title">No reports match these filters</p>
            <span class="filter-empty-state__hint">Try adjusting the Status or Type filter above.</span>
          </div>
        </td>
      </tr>`;
  } else {
    // â”€â”€ Pagination Logic â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const totalPages = Math.ceil(filtered.length / userReportsPerPage);
    if (userCurrentPage > totalPages) userCurrentPage = totalPages;
    if (userCurrentPage < 1) userCurrentPage = 1;

    const startIndex = (userCurrentPage - 1) * userReportsPerPage;
    const paginatedReports = filtered.slice(startIndex, startIndex + userReportsPerPage);

    // Update Pagination UI
    const paginationContainer = document.getElementById('user-pagination');
    const btnPrev = document.getElementById('user-pagination-prev');
    const btnNext = document.getElementById('user-pagination-next');
    const pageNumbersContainer = document.getElementById('user-pagination-numbers');

    if (paginationContainer) {
      paginationContainer.style.display = totalPages > 1 ? 'flex' : 'none';

      // Show/hide Previous button (hidden on page 1)
      if (btnPrev) btnPrev.style.display = userCurrentPage > 1 ? 'inline-flex' : 'none';

      // Show/hide Next button (hidden on last page)
      if (btnNext) btnNext.style.display = userCurrentPage < totalPages ? 'inline-flex' : 'none';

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

          if (i === userCurrentPage) {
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
              userCurrentPage = i;
              renderTable();
            });
          }
          pageNumbersContainer.appendChild(pageBtn);
        }
      }
    }

    paginatedReports.forEach((report, index) => {
      const delay    = isFirstRender ? `animation-delay:${index * 0.04}s` : 'animation:none';
      const cells    = isDashboardExpertPage ? buildExpertRow(report) : buildUserRow(report);
      const rowClass = !isDashboardExpertPage ? ' class="row-clickable"' : '';
      const rowData  = !isDashboardExpertPage ? ` data-report-id="${escapeHtml(report.id)}" tabindex="0" aria-label="Open report ${escapeHtml(UserReportView.reference(report.id))}"` : '';
      rowsHtml += `<tr style="${delay}"${rowClass}${rowData}>${cells}</tr>`;
    });
  }
  // Swap content and trigger fade-in animation
  tbody.classList.remove('tbody--fade');
  // Force reflow so the animation restarts on re-filter
  void tbody.offsetHeight; // eslint-disable-line no-void
  tbody.innerHTML = rowsHtml;
  tbody.classList.add('tbody--fade');

  // Attach event listeners for status dropdowns (Expert only)
  if (isDashboardExpertPage) {
    tbody.querySelectorAll('.status-select').forEach((select) => {
      select.addEventListener('change', handleStatusChange);
    });
  }

  // Attach click listener on each row (User dashboard â€” row replaces View button)
  if (!isDashboardExpertPage) {
    tbody.querySelectorAll('tr[data-report-id]').forEach((row) => {
      row.addEventListener('keydown', event => {if(event.key==='Enter'||event.key===' '){event.preventDefault();openReportModal(row.dataset.reportId);}});
      row.addEventListener('click', () => {
        openReportModal(row.dataset.reportId);
      });
    });
  }
}

// â”€â”€ Risk Factor structured HTML â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function buildRiskFactorHtml(report, riskScore) {
  const rows = [];
  if (report.matched_company) {
    rows.push(
      `<div class="risk-factor-row">` +
      `<span class="risk-factor-badge risk-factor-badge--watchlist">SEC Watchlist</span>` +
      `<span class="risk-factor-value">${escapeHtml(report.matched_company)}</span>` +
      `</div>`
    );
  }
  if (Array.isArray(report.trigger_tokens) && report.trigger_tokens.length) {
    const tokens = report.trigger_tokens.filter(Boolean);
    if (tokens.length) {
      rows.push(
        `<div class="risk-factor-row">` +
        `<span class="risk-factor-badge risk-factor-badge--ai">AI Flagged</span>` +
        `<span class="risk-factor-value">${escapeHtml(tokens.join(', '))}</span>` +
        `</div>`
      );
    }
  }
  if (!rows.length) {
    const normRisk = typeof riskScore === 'number' ? riskScore : 0;
    const aiConf = report.ai_confidence ? `${Math.round(report.ai_confidence * 100)}%` : null;
    const aiVerdict = String(report.ai_verdict || '').toUpperCase();
    if (normRisk >= 0.40 || aiVerdict === 'WARNING' || aiVerdict === 'SUSPICIOUS' || aiVerdict === 'CRITICAL') {
      const detail = aiConf ? `Suspicious Pattern (${aiConf})` : 'Suspicious Pattern';
      rows.push(
        `<div class="risk-factor-row">` +
        `<span class="risk-factor-badge risk-factor-badge--ai">AI Flagged</span>` +
        `<span class="risk-factor-value">${escapeHtml(detail)}</span>` +
        `</div>`
      );
    } else if (report.heuristics) {
      rows.push(`<div class="risk-factor-row"><span class="risk-factor-value">${escapeHtml(report.heuristics)}</span></div>`);
    }
  }
  if (!rows.length) return '<p class="text-muted">No risk factors available.</p>';
  return `<div class="risk-factor-list">${rows.join('')}</div>`;
}

// â”€â”€ AI Verdict Badge â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

// â”€â”€ Expert Verdict Badge â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€


// â”€â”€ User Dashboard Row â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function buildUserRow(report) {
  const risk=UserReportView.risk(report),date=new Date(report.created_at);
  const received=Number.isNaN(date.getTime())?'Not recorded':`${escapeHtml(date.toLocaleDateString())}<small>${escapeHtml(date.toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}))}</small>`;
  return `<td>${escapeHtml(UserReportView.reference(report.id))}</td><td class="user-received">${received}</td><td>${escapeHtml(UserReportView.platform(report))}</td><td><span class="badge ${risk.className}">${escapeHtml(risk.label)}</span></td>${currentTab==='resolved'?'':'<td>'+buildStatusBadge(report.status||'Unassigned')+'</td>'}${currentTab === 'resolved' ? `<td><span class="badge verdict-badge ${UserReportView.verdictClass(report)}">${escapeHtml(UserReportView.outcome(report))}</span></td>` : ''}`;
}

// â”€â”€ Expert Dashboard Row â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function buildExpertRow(report) {
  const date      = formatDate(report.created_at);
  const userId    = escapeHtml(report.user_id || 'anonymous');
  const url       = escapeHtml(report.url || 'â€”');
  const evidenceRaw = report.evidence || report.text || '';
  const text      = escapeHtml(evidenceRaw.substring(0, 80));
  const riskScore = report.risk_score ?? 0;
  const riskLevel = classifyRisk(riskScore);
  const heuristic = escapeHtml(report.heuristics || 'â€”');
  const rawSt     = report.status || 'Unassigned';
  const status    = (rawSt === 'Under Investigation') ? 'Under Review'
    : (rawSt === 'Pending') ? 'Unassigned'
    : (rawSt === 'Reviewed') ? 'Resolved'
    : rawSt;

  return `
    <td>${date}</td>
    <td class="text-preview" title="${userId}">${userId}</td>
    <td class="url-cell" title="${url}">${url}</td>
    <td class="text-preview" title="${escapeHtml(evidenceRaw)}">${text || 'â€”'}</td>
    <td>${buildRiskBar(riskScore, riskLevel)}</td>
    <td class="text-preview" title="${heuristic}">${heuristic}</td>
    <td>${buildStatusBadge(status)}</td>
    <td>${buildStatusDropdown(report.id, status)}</td>
  `;
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  REPORT DETAILS MODAL
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function setupModal() {
  const overlay    = document.getElementById('report-modal-overlay');
  const closeBtn   = document.getElementById('modal-close-btn');
  const cancelBtn  = document.getElementById('modal-cancel-btn');
  const downloadBtn = document.getElementById('modal-download-pdf');

  if (!overlay) return; // Not on a page with a modal

  // Close handlers
  if (closeBtn)  closeBtn.addEventListener('click', closeReportModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeReportModal);

  // Close on overlay click (outside modal)
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeReportModal();
  });

  // Close on Escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !document.querySelector('.pdf-preview-overlay') && overlay.style.display !== 'none') {
      closeReportModal();
    }
  });

  // PDF download
  if (downloadBtn) {
    downloadBtn.addEventListener('click', downloadPdfEvidence);
  }
}

async function openReportModal(reportId) {
  let report = allReports.find(r => r.id === reportId);
  if (!report) {
    try {
      const doc = await window.__suriinRecords.table('scam_reports').record(reportId).get();
      if (doc.exists) report = { id: doc.id, ...doc.data() };
    } catch (_) { showToast('Could not load this report. Please retry.', 'error'); return; }
  }
  if (!report) {
    showToast('Report not found.', 'error');
    return;
  }

  const overlay = document.getElementById('report-modal-overlay');
  if (!overlay) return;

  // â”€â”€ Populate modal fields â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  document.getElementById('modal-title').textContent='Report details';
  const isClosed=UserReportView.closed(report);
  const dateEl=document.getElementById('modal-date');
  const dateValue=isClosed?(report.reviewedAt||report.resolvedAt):report.created_at;
  const parsedDate=new Date(dateValue);
  dateEl.textContent=(isClosed?'Reviewed: ':'Submitted: ')+(dateValue&&!Number.isNaN(parsedDate.getTime())?parsedDate.toLocaleString():'Not recorded');
  const statusEl=document.getElementById('modal-status');
  statusEl.innerHTML=isClosed?'':buildStatusBadge(report.status||'Unassigned');
  statusEl.hidden=isClosed;
  const outcomeEl=document.getElementById('modal-expert-verdict-header');
  outcomeEl.textContent=isClosed?'Review outcome: '+UserReportView.outcome(report):'';
  outcomeEl.className='badge verdict-badge '+UserReportView.verdictClass(report);
  outcomeEl.hidden=!isClosed;
  document.getElementById('modal-reference').textContent=UserReportView.platform(report)+' · '+UserReportView.reference(report.id);
  const copy=document.getElementById('modal-copy-reference');
  copy.textContent='Copy reference';
  copy.onclick=async()=>{try{await navigator.clipboard.writeText(String(report.id));copy.textContent='Copied';}catch{showToast('Could not copy the reference. Please retry.','error');}};
  UserReportView.render(report);
  document.getElementById('user-report-content').scrollTop=0;

  overlay.style.display = '';
  overlay.classList.remove('closing');
  document.body.style.overflow = 'hidden';

  // Store current report ID for PDF download
  overlay.dataset.currentReportId = reportId;

  // Configure PDF download button based on status
  const downloadBtn = document.getElementById('modal-download-pdf');
  if (downloadBtn) {
    const status = report.status || 'Pending';
    // Show PDF button only for Resolved or Reviewed status
    const showPdf = ['Resolved','Reviewed','Dismissed','Confirmed'].includes(status);
    
    downloadBtn.style.display = showPdf ? 'flex' : 'none';
    downloadBtn.disabled = !showPdf;
    
    if (showPdf) {
      downloadBtn.title = 'Download forensic report as PDF';
      downloadBtn.style.opacity = '1';
      downloadBtn.style.cursor = 'pointer';
    }
  }

  console.log(`[SuriinAI Dashboard] Modal opened for report: ${reportId}`);
}

function closeReportModal() {
  const overlay = document.getElementById('report-modal-overlay');
  if (!overlay || overlay.style.display === 'none') return;

  overlay.classList.add('closing');

  // Wait for animation to complete before hiding
  setTimeout(() => {
    overlay.style.display = 'none';
    overlay.classList.remove('closing');
    document.body.style.overflow = '';
  }, 220);
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  PDF EVIDENCE DOWNLOAD (Backend ReportLab)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

async function downloadPdfEvidence() {
  const overlay = document.getElementById('report-modal-overlay');
  if (!overlay) return;

  const reportId = overlay.dataset.currentReportId;
  if (!reportId) { showToast('Report ID not found.', 'error'); return; }

  // â”€â”€ Loading state â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const btn     = document.getElementById('modal-download-pdf');
  const btnText = btn && btn.querySelector('.btn-text');
  const origLabel = btnText ? btnText.textContent : null;
  if (btn)     btn.disabled = true;
  if (btnText) btnText.textContent = 'Generating...';

  try {
    // Get auth token - window.__suriinAuth is { user, role, profile }
    const auth = window.__suriinAuth;
    if (!auth || !auth.user) {
      throw new Error('Not authenticated');
    }
    const token = await window.suriinSession.accessToken();

    // Call backend endpoint
    const response = await fetch(`/api/report/evidence-pdf?report_id=${encodeURIComponent(reportId)}`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`
      }
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || `HTTP ${response.status}`);
    }

    const blob = await response.blob();
    window.SuriinPdfPreview.show(blob, `Suriin_Report_${reportId.slice(-6).toUpperCase()}.pdf`);

    showToast('PDF ready - preview opened.', 'success');

  } catch (err) {
    console.error('[SuriinAI] PDF generation error:', err);
    showToast('Failed to generate PDF: ' + err.message, 'error');
  } finally {
    if (btn)     btn.disabled = false;
    if (btnText) btnText.textContent = origLabel;
  }
}


// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  STATUS UPDATE (Expert only)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

async function handleStatusChange(e) {
  const select   = e.target;
  const reportId = select.dataset.reportId;
  const newStatus = select.value;

  try {
    // Get fresh token - window.__suriinAuth is { user, role, profile }
    let token;
    if (window.__suriinAuth && window.__suriinAuth.user) {
      token = await window.suriinSession.accessToken();
    } else {
      throw new Error('Not authenticated');
    }

    const response = await fetch(`/api/report/${reportId}/status`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ status: newStatus })
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    // Update local state
    const original = allReports.find(r => r.id === reportId);
    if (original) {
      original.status = newStatus;
      renderTable();
    }

    showToast('Status updated', 'success');

  } catch (err) {
    console.error('[SuriinAI Dashboard] Status update error:', err);
    showToast('Failed to update status. Please try again.', 'error');
    // Revert the select to original value
    const original = allReports.find(r => r.id === reportId);
    if (original) select.value = original.status;
  }
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  FILTER CHIPS (Expert only)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function initFilterChips() {
  const container = document.getElementById('expert-filter-chips');
  if (!container) return;

  container.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-chip');
    if (!btn) return;

    const filter = btn.dataset.filter;
    if (!filter) return;

    // Toggle active state
    const wasActive = btn.classList.contains('active');

    // Deactivate all
    container.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));

    if (!wasActive) {
      btn.classList.add('active');
      currentFilter = filter;
    } else {
      currentFilter = null;
    }

    renderTable();
  });
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// ═══════════════════════════════════════════════════════════════════════════════
//  TABS (User dashboard)
// ═══════════════════════════════════════════════════════════════════════════════

function initTabs() {
  document.getElementById('filter-verdict')?.addEventListener('change',e=>{currentVerdictFilter=e.target.value;userCurrentPage=1;renderTable();});
  for(const tab of ['active','resolved']){
    document.getElementById('tab-'+tab)?.addEventListener('click',()=>{
      currentTab=tab;userCurrentPage=1;
      for(const name of ['active','resolved']){
        const active=name===tab,button=document.getElementById('tab-'+name);
        button.setAttribute('aria-pressed',String(active));
        button.className='btn btn--sm '+(active?'btn--primary':'btn--ghost');
        document.getElementById('user-filter-bar-'+name).hidden=!active;
      }
      renderTable();
    });
  }
  document.getElementById('filter-status')?.addEventListener('change', e=>{currentFilter=e.target.value;userCurrentPage=1;renderTable();});

}

//  UI BUILDERS
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•


function normalizeRisk(score) {
  const n = Number(score || 0);
  if (Number.isNaN(n)) return 0;
  return n > 1 ? Math.min(1, n / 100) : Math.max(0, n);
}

function buildThreatBadge(score) {
  const pct = Math.round(score * 100);
  let cls = 'badge--safe';
  let label = 'Safe';
  if (pct >= 85) {
    cls = 'badge--critical';
    label = 'Critical';
  } else if (pct >= 40) {
    cls = 'badge--warning';
    label = 'Warning';
  }

  return `<span class="badge ${cls}" title="Threat level: ${label}">${label} (${pct}/100)</span>`;
}

function buildStatusBadge(status) {
  const classMap = {
    'Unassigned': 'badge--unassigned',
    'Under Review': 'badge--review',
    'Under Investigation': 'badge--review',
    'Resolved': 'badge--resolved',
    'Reviewed': 'badge--resolved',
    'Dismissed': 'badge--safe',
    'Pending': 'badge--unassigned'
  };
  const cls = classMap[status] || 'badge--default';

  const displayMap = {
    'Under Investigation': 'Under expert review','Under Review':'Under expert review','Reviewing':'Under expert review',
    'Investigating': 'Under expert review',
    'Resolved': 'Resolved',
    'Reviewed': 'Verified',
    'Dismissed': 'Dismissed',
    'Pending': 'Awaiting expert review',
    'Unassigned': 'Awaiting expert review'
  };
  const normalized=String(status||'').trim().toLowerCase();
  const displayStatus=['pending','unassigned'].includes(normalized)?'Awaiting expert review':['under investigation','under review','reviewing','investigating'].includes(normalized)?'Under expert review':displayMap[status]||status;
  return `<span class="badge ${cls}">${escapeHtml(displayStatus)}</span>`;
}

function buildStatusDropdown(reportId, currentStatus) {
  const options = ['Unassigned', 'Under Review', 'Resolved'];
  const normCurrent = currentStatus === 'Pending' ? 'Unassigned' : currentStatus;
  const optionsHtml = options.map(opt =>
    `<option value="${opt}" ${opt === normCurrent ? 'selected' : ''}>${opt}</option>`
  ).join('');
  return `<select class="status-select" data-report-id="${reportId}">${optionsHtml}</select>`;
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  UTILITIES
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

function formatDate(iso) {
  if (!iso) return '<span class="text-muted">â€”</span>';
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}




function extractPlatform(url) {
  if (!url) return 'â€”';
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname.includes('facebook')) return 'Facebook';
    if (hostname.includes('twitter') || hostname.includes('x.com')) return 'Twitter/X';
    if (hostname.includes('instagram')) return 'Instagram';
    if (hostname.includes('telegram')) return 'Telegram';
    if (hostname.includes('discord')) return 'Discord';
    if (hostname.includes('whatsapp')) return 'WhatsApp';
    if (hostname.includes('youtube')) return 'YouTube';
    if (hostname.includes('tiktok')) return 'TikTok';
    if (hostname.includes('linkedin')) return 'LinkedIn';
    return hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function classifyRisk(score) {
  const pct = Math.round((score || 0) * 100);
  if (pct >= 85) return 'critical';
  if (pct >= 40) return 'warning';
  return 'safe';
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}


function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');

  toast.textContent = message;
  toast.className = `toast toast--${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.style.display = 'block';
  container.append(toast);

  setTimeout(() => {
    toast.remove();
  }, 3000);
}


// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
//  RISK FACTOR MODAL
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•



// Initialize on DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', checkAuthAndInit);
} else {
  checkAuthAndInit();
}

// ═══════════════════════════════════════════════════════════════════════════════
//  END OF DASHBOARD.JS
// ═══════════════════════════════════════════════════════════════════════════════
