/**
 * admin-users.js — Admin user management table.
 * Features: tabbed filtering, peer-protection guardrails, self-lockout,
 *           suspend/reactivate toggle, role-change confirmation modal.
 */

'use strict';

let users = [];
let currentTab = 'experts'; // 'experts' | 'admins'

let pendingRoleChange = null;
let drawerUserId = null;
const activityCountCache = {};

// ── Boot ─────────────────────────────────────────────────────────────────────

window.addEventListener('suriin:auth-ready', (e) => {
  const { role } = e.detail;

  if (role !== 'admin') {
    window.location.href = '/admin-dashboard';
    return;
  }

  initRoleConfirmModal();
  initUserDrawer();
  initProvisionModal();
  initTabs();
  loadUsers();
});

// ── Filter ─────────────────────────────────────────────────────────────────--

function getFilteredUsers(roleFilter = null) {
  const targetRole = roleFilter || (currentTab === 'experts' ? 'expert' : 'admin');
  return users.filter((u) => normalizeRole(u.role) === targetRole);
}

// ── Tabs ─────────────────────────────────────────────────────────────────────

function initTabs() {
  const tabExperts = document.getElementById('tab-experts');
  const tabAdmins = document.getElementById('tab-admins');

  if (tabExperts) {
    tabExperts.addEventListener('click', () => switchTab('experts'));
  }
  if (tabAdmins) {
    tabAdmins.addEventListener('click', () => switchTab('admins'));
  }
}

function switchTab(tab) {
  if (tab === currentTab) return;

  currentTab = tab;

  // Update tab UI
  document.querySelectorAll('.user-tab').forEach((el) => {
    el.classList.toggle('user-tab--active', el.dataset.tab === tab);
  });

  // Update table headers based on tab
  const thead = document.getElementById('users-thead');
  if (thead) {
    if (tab === 'experts') {
      thead.innerHTML = `
        <tr>
          <th style="width: 20%; min-width: 140px;">Name</th>
          <th style="width: 30%; min-width: 200px;">Email</th>
          <th style="width: 15%; min-width: 100px;">Role</th>
          <th style="width: 15%; min-width: 100px;">Status</th>
          <th style="width: 20%; min-width: 140px;">Actions</th>
        </tr>
      `;
    } else {
      thead.innerHTML = `
        <tr>
          <th style="width: 22%; min-width: 140px;">Name</th>
          <th style="width: 32%; min-width: 200px;">Email</th>
          <th style="width: 20%; min-width: 120px;">Created Date</th>
          <th style="width: 26%; min-width: 140px;">Access Level</th>
        </tr>
      `;
    }
  }

  // Update empty state text
  const emptyTitle = document.getElementById('empty-title');
  const emptyDesc = document.getElementById('empty-desc');
  if (emptyTitle) {
    emptyTitle.textContent = tab === 'experts' ? 'No expert accounts found' : 'No system administrators found';
  }
  if (emptyDesc) {
    emptyDesc.textContent = tab === 'experts' 
      ? 'Expert analyst accounts from PostgreSQL will appear here.'
      : 'System administrator accounts from PostgreSQL will appear here.';
  }

  // Re-render table
  renderUsersTable();
}

// ── Role Confirm Modal ─────────────────────────────────────────────────────--

function initRoleConfirmModal() {
  const modal   = document.getElementById('role-confirm-modal');
  const backdrop = document.getElementById('role-confirm-backdrop');
  const cancelBtn = document.getElementById('role-confirm-cancel');
  const okBtn     = document.getElementById('role-confirm-ok');

  if (!modal) return;

  cancelBtn.addEventListener('click', () => {
    closeRoleConfirmModal(true);
  });

  okBtn.addEventListener('click', async () => {
    if (!pendingRoleChange) return;
    const { userId, nextRole } = pendingRoleChange;
    closeRoleConfirmModal(false);
    await commitRoleUpdate(userId, nextRole);
  });

  backdrop.addEventListener('click', () => {
    closeRoleConfirmModal(true);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('modal--hidden')) {
      closeRoleConfirmModal(true);
    }
  });
}

function promptRoleChange(userId, oldRole, nextRole, userName, sourceEl) {
  const modal = document.getElementById('role-confirm-modal');
  const desc  = document.getElementById('role-confirm-desc');
  if (!modal) return;

  const roleLabel = (r) => r.charAt(0).toUpperCase() + r.slice(1);
  desc.innerHTML = `Change <strong>${escapeHtml(userName)}</strong>'s role from <strong>${roleLabel(oldRole)}</strong> to <strong>${roleLabel(nextRole)}</strong>?`;

  pendingRoleChange = { userId, oldRole, nextRole, sourceEl: sourceEl || null };
  modal.classList.remove('modal--hidden');
}

function closeRoleConfirmModal(revertSelect) {
  const modal = document.getElementById('role-confirm-modal');
  if (modal) modal.classList.add('modal--hidden');

  if (revertSelect && pendingRoleChange) {
    const { userId, oldRole } = pendingRoleChange;
    const select = pendingRoleChange.sourceEl || document.querySelector(`select[data-action="role"][data-user-id="${userId}"]`);
    if (select) select.value = oldRole;
  }
  pendingRoleChange = null;
}

function initUserDrawer() {
  const overlay = document.getElementById('user-drawer-overlay');
  const closeBtn = document.getElementById('user-drawer-close');
  const tbody = document.getElementById('users-tbody');

  if (overlay) {
    overlay.addEventListener('click', closeUserDrawer);
  }
  if (closeBtn) {
    closeBtn.addEventListener('click', closeUserDrawer);
  }

  if (tbody) {
    tbody.addEventListener('click', (event) => {
      if (event.target && event.target.closest && event.target.closest('select, button, a, input, label')) {
        return;
      }

      const tr = event.target && event.target.closest ? event.target.closest('tr[data-user-id]') : null;
      if (!tr || !tr.dataset || !tr.dataset.userId) return;
      openUserDrawer(tr.dataset.userId);
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('drawer-open')) {
      closeUserDrawer();
    }
  });

  const suspendBtn = document.getElementById('drawer-suspend-btn');
  if (suspendBtn) {
    suspendBtn.addEventListener('click', async () => {
      const userId = suspendBtn.dataset.userId;
      const isSuspended = suspendBtn.dataset.suspended === 'true';
      if (!userId) return;
      await toggleSuspension(userId, isSuspended);
    });
  }

  const roleSelect = document.getElementById('drawer-role-select');
  if (roleSelect) {
    roleSelect.addEventListener('change', () => {
      const userId = roleSelect.dataset.userId;
      const oldRole = roleSelect.dataset.currentRole;
      const nextRole = roleSelect.value;
      if (!userId || !oldRole || nextRole === oldRole) return;

      const userObj = users.find(u => u.id === userId);
      const userName = userObj?.displayName || userObj?.email || 'this user';
      promptRoleChange(userId, oldRole, nextRole, userName, roleSelect);
    });
  }

  const resetBtn = document.getElementById('drawer-password-reset-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', async () => {
      const email = resetBtn.dataset.email;
      if (!email) {
        alert('No email address found for this user.');
        return;
      }
      if (!window.suriinSession) {
        alert('Supabase Auth is not available on this page.');
        return;
      }

      try {
        await window.suriinSession.resetPassword(email);
        alert('Password reset email sent.');
      } catch (err) {
        console.error('[SuriinAI Admin] Failed to send password reset email:', err);
        alert('Unable to send password reset email.');
      }
    });
  }
}

function openUserDrawer(userId) {
  drawerUserId = userId;
  document.body.classList.add('drawer-open');

  const drawer = document.getElementById('user-drawer');
  const overlay = document.getElementById('user-drawer-overlay');
  if (drawer) drawer.setAttribute('aria-hidden', 'false');
  if (overlay) overlay.setAttribute('aria-hidden', 'false');

  renderUserDrawer(userId);
}

function closeUserDrawer() {
  document.body.classList.remove('drawer-open');
  const drawer = document.getElementById('user-drawer');
  const overlay = document.getElementById('user-drawer-overlay');
  if (drawer) drawer.setAttribute('aria-hidden', 'true');
  if (overlay) overlay.setAttribute('aria-hidden', 'true');
  drawerUserId = null;
}

function renderUserDrawer(userId) {
  const user = users.find(u => u.id === userId);
  if (!user) return;

  const auth = window.__suriinAuth;
  const currentUid = auth?.user?.id || null;

  const role = normalizeRole(user.role);
  const suspended = user.suspended === true;
  const isSelf = user.id === currentUid;
  const isPeerAdmin = role === 'admin' && !isSelf;
  const isLocked = isSelf || isPeerAdmin;

  const nameEl = document.getElementById('drawer-name');
  const emailEl = document.getElementById('drawer-email');
  const uidEl = document.getElementById('drawer-uid');
  const joinedEl = document.getElementById('drawer-joined');
  const roleBadgeEl = document.getElementById('drawer-role-badge');
  const statusBadgeEl = document.getElementById('drawer-status-badge');

  if (nameEl) nameEl.textContent = user.displayName || 'Unnamed';
  if (emailEl) emailEl.textContent = user.email || '—';
  if (uidEl) uidEl.textContent = user.id;

  if (joinedEl) {
    const raw = user.createdAt;
    const d = raw ? new Date(raw) : null;
    joinedEl.textContent = d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : '—';
  }

  // Role badge with custom styling for admin
  if (roleBadgeEl) {
    if (role === 'admin') {
      roleBadgeEl.innerHTML = '<span class="badge badge--admin" style="background: linear-gradient(135deg, #6C63FF, #3ECFCF); border: 1px solid rgba(108, 99, 255, 0.5); color: #fff; padding: 4px 12px; border-radius: 6px; font-size: 0.75rem; font-weight: 600;">Admin</span>';
    } else {
      roleBadgeEl.innerHTML = buildRoleBadge(role);
    }
  }

  // Protected badge for admin
  const protectedBadgeEl = document.getElementById('drawer-protected-badge');
  if (protectedBadgeEl) {
    if (role === 'admin') {
      protectedBadgeEl.innerHTML = '<span class="badge badge--protected" style="background: rgba(108, 99, 255, 0.08); border: 1px solid rgba(108, 99, 255, 0.25); color: rgba(255, 255, 255, 0.7); padding: 2px 8px; border-radius: 4px; font-size: 0.7rem; font-weight: 500;">Protected</span>';
      protectedBadgeEl.style.display = '';
    } else {
      protectedBadgeEl.style.display = 'none';
    }
  }

  if (statusBadgeEl) statusBadgeEl.innerHTML = buildSuspensionBadge(suspended);

  const suspendBtn = document.getElementById('drawer-suspend-btn');
  if (suspendBtn) {
    if (role !== 'expert') {
      suspendBtn.style.display = 'none';
    } else {
      suspendBtn.style.display = '';
      suspendBtn.dataset.userId = user.id;
      suspendBtn.dataset.suspended = String(suspended);
      suspendBtn.disabled = isLocked;
      suspendBtn.className = suspended
        ? 'btn btn--ghost btn--sm btn-reactivate'
        : 'btn btn--ghost btn--sm btn-suspend';
      suspendBtn.textContent = suspended ? 'Reactivate' : 'Suspend';
    }
  }

  const roleSelect = document.getElementById('drawer-role-select');
  if (roleSelect) {
    roleSelect.dataset.userId = user.id;
    roleSelect.dataset.currentRole = role;
    roleSelect.value = role;
    roleSelect.disabled = isLocked;
  }

  const resetBtn = document.getElementById('drawer-password-reset-btn');
  if (resetBtn) {
    resetBtn.dataset.email = user.email || '';
  }

  // Handle Activity / Administrative Footprint sections
  const activitySection = document.getElementById('drawer-activity-section');
  const activityLabel = document.getElementById('drawer-activity-label');
  const activityValue = document.getElementById('drawer-activity-value');
  const adminActivitySection = document.getElementById('drawer-admin-activity-section');

  // Handle Actions sections
  const expertActions = document.getElementById('drawer-expert-actions');
  const adminActions = document.getElementById('drawer-admin-actions');

  if (role === 'admin') {
    // Hide expert activity, show admin footprint
    if (activitySection) activitySection.style.display = 'none';
    if (adminActivitySection) adminActivitySection.style.display = '';

    // Hide expert actions, show admin security safeguard
    if (expertActions) expertActions.style.display = 'none';
    if (adminActions) adminActions.style.display = '';

    return; // Skip the rest for admins
  }

  // For experts and users
  if (adminActivitySection) adminActivitySection.style.display = 'none';
  if (expertActions) expertActions.style.display = '';
  if (adminActions) adminActions.style.display = 'none';

  if (!activitySection || !activityLabel || !activityValue) return;

  if (role !== 'user' && role !== 'expert') {
    activitySection.style.display = 'none';
    return;
  }

  activitySection.style.display = '';
  activityLabel.textContent = role === 'user' ? 'Total Scams Reported' : 'Total Cases Resolved';
  activityValue.textContent = 'Loading…';

  loadActivityCount(user.id, role)
    .then((count) => {
      if (drawerUserId !== user.id) return;
      activityValue.textContent = String(count);
    })
    .catch((err) => {
      console.warn('[SuriinAI Admin] Failed to load activity count:', err);
      if (drawerUserId !== user.id) return;
      activityValue.textContent = '—';
    });
}

async function loadActivityCount(uid, role) {
  const cacheKey = `${uid}:${role}`;
  if (Object.prototype.hasOwnProperty.call(activityCountCache, cacheKey)) {
    return activityCountCache[cacheKey];
  }

  const db = window.__suriinRecords;
  if (!db) return 0;

  if (role === 'user') {
    const n = await db.table('scam_reports').filter('user_id', '==', uid).count();
    activityCountCache[cacheKey] = n;
    return n;
  }

  if (role === 'expert') {
    const n = await db.table('scam_reports').filter('reviewedBy','==',uid).filter('status','in',['Reviewed','Dismissed']).count();
    activityCountCache[cacheKey] = n;
    return n;
  }

  activityCountCache[cacheKey] = 0;
  return 0;
}

// ── Data Loading ─────────────────────────────────────────────────────────────

let unsubscribe_loadUsers;
async function loadUsers() {
  const db = window.__suriinRecords;
  if (!db) return;
  if (unsubscribe_loadUsers) unsubscribe_loadUsers();
  return new Promise(resolve => {
    unsubscribe_loadUsers = db.table('users').filter('role','in',['expert','admin']).sort('displayName').limit(20).subscribe(snapshot => {
      users = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })); updateUserStats(users); renderUsersTable(); if (drawerUserId) renderUserDrawer(drawerUserId); document.querySelectorAll('.is-skeleton').forEach(el => el.classList.remove('is-skeleton'));
      resolve();
    }, error => { console.error('Unable to load records:', error); resolve(); });
  });
}

async function updateUserStats() {
  const { data, error } = await window.__suriinSupabase.rpc('suriin_dashboard_stats');
  if (error) { console.error(error); return; }
  const counts = data.profiles;
  for (const [id,value] of Object.entries({ 'stat-total-users':counts.experts,
    'stat-active-users':counts.active_experts,'stat-suspended-users':counts.suspended_experts,
    'stat-expert-users':counts.new_experts,'tab-count-experts':counts.experts,'tab-count-admins':counts.admins })) {
    const el = document.getElementById(id); if (el) el.textContent = value;
  }
}

// ── Render ───────────────────────────────────────────────────────────────────

function renderUsersTable() {
  const tbody      = document.getElementById('users-tbody');
  const emptyState = document.getElementById('users-empty');
  const table      = document.getElementById('users-table');

  if (!tbody) return;

  const auth       = window.__suriinAuth;
  const currentUid = auth?.user?.id || null;
  const filtered   = getFilteredUsers();

  tbody.innerHTML = '';

  const n = filtered.length;

  if (!n) {
    if (table) table.style.display = 'none';
    if (emptyState) emptyState.style.display = '';
    return;
  }

  if (table) table.style.display = '';
  if (emptyState) emptyState.style.display = 'none';

  // Render based on current tab
  if (currentTab === 'experts') {
    renderExpertsTable(tbody, filtered, currentUid);
  } else {
    renderAdminsTable(tbody, filtered, currentUid);
  }
}

function renderExpertsTable(tbody, filtered, currentUid) {
  filtered.forEach((user) => {
    const role      = normalizeRole(user.role);
    const suspended = user.suspended === true;
    const isSelf    = user.id === currentUid;

    const suspendBtnClass = suspended
      ? 'btn btn--ghost btn--sm btn-reactivate'
      : 'btn btn--ghost btn--sm btn-suspend';
    const suspendBtnLabel = suspended ? 'Reactivate' : 'Suspend';

    const tr = document.createElement('tr');
    tr.classList.add('row-clickable');
    tr.dataset.userId = user.id;
    if (isSelf) tr.classList.add('row--self');

    tr.innerHTML = `
      <td>${escapeHtml(user.displayName || 'Unnamed')}${isSelf ? ' <span class="badge badge--investigating" style="font-size:0.65rem;padding:1px 6px;">You</span>' : ''}</td>
      <td>${escapeHtml(user.email || '-')}</td>
      <td>
        <select class="role-select" data-action="role" data-user-id="${user.id}" data-current-role="${role}">
          <option value="user"   ${role === 'user'   ? 'selected' : ''}>User</option>
          <option value="expert" ${role === 'expert' ? 'selected' : ''}>Expert</option>
          <option value="admin"  ${role === 'admin'  ? 'selected' : ''}>Admin</option>
        </select>
      </td>
      <td>${buildSuspensionBadge(suspended)}</td>
      <td>
        <button class="${suspendBtnClass}" data-action="suspend" data-user-id="${user.id}" data-suspended="${suspended}">${suspendBtnLabel}</button>
      </td>
    `;

    tbody.appendChild(tr);
  });

  // Role dropdown — intercept with confirmation modal
  tbody.querySelectorAll('select[data-action="role"]').forEach((select) => {
    select.addEventListener('change', () => {
      const userId   = select.dataset.userId;
      const oldRole  = select.dataset.currentRole;
      const nextRole = select.value;
      if (nextRole === oldRole) return;

      const userObj  = users.find(u => u.id === userId);
      const userName = userObj?.displayName || userObj?.email || 'this user';
      promptRoleChange(userId, oldRole, nextRole, userName, select);
    });
  });

  // Suspend / Reactivate button
  tbody.querySelectorAll('button[data-action="suspend"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const isSuspended = btn.dataset.suspended === 'true';
      toggleSuspension(btn.dataset.userId, isSuspended);
    });
  });
}

function renderAdminsTable(tbody, filtered, currentUid) {
  filtered.forEach((user) => {
    const isSelf = user.id === currentUid;
    const createdAt = user.createdAt ? new Date(user.createdAt).toLocaleDateString() : '—';

    const tr = document.createElement('tr');
    tr.classList.add('row-clickable');
    tr.classList.add('row--protected-admin');
    tr.dataset.userId = user.id;
    if (isSelf) tr.classList.add('row--self');

    tr.innerHTML = `
      <td>${escapeHtml(user.displayName || 'Unnamed')}${isSelf ? ' <span class="badge badge--investigating" style="font-size:0.65rem;padding:1px 6px;">You</span>' : ''}</td>
      <td>${escapeHtml(user.email || '-')}</td>
      <td>${createdAt}</td>
      <td><span class="badge badge--info" style="font-size:0.7rem;background:rgba(108,99,255,0.15);border:1px solid rgba(108,99,255,0.3);padding:3px 8px;border-radius:6px;display:inline-block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;">System Administrator</span></td>
    `;

    tbody.appendChild(tr);
  });
}

// ── PostgreSQL Mutations ──────────────────────────────────────────────────────

async function commitRoleUpdate(userId, nextRole) {
  const db   = window.__suriinRecords;
  const auth = window.__suriinAuth;
  if (!db || !auth?.user) return;

  if (userId === auth.user.id && nextRole !== 'admin') {
    alert('You cannot remove your own admin role.');
    await loadUsers();
    return;
  }


  try {
    await db.table('users').record(userId).update({
      role: normalizeRole(nextRole),
      updatedAt: new Date().toISOString()
    });

    // The users trigger records the committed change.

    await loadUsers();
  } catch (err) {
    console.error('[SuriinAI Admin] Failed to update role:', err);
    alert('Unable to update role. Check PostgreSQL permissions.');
    await loadUsers();
  }
}

let accountActionBusy = false;

function accountNotice(title, detail, failed = false) {
  document.getElementById('account-notice')?.remove();
  const toast = document.createElement('div');
  toast.id = 'account-notice';
  toast.className = 'account-notice' + (failed ? ' is-error' : '');
  toast.setAttribute('role', failed ? 'alert' : 'status');
  toast.innerHTML = '<span aria-hidden="true"></span><div><strong></strong><p></p></div><button type="button" aria-label="Dismiss notification">×</button>';
  toast.firstElementChild.textContent = failed ? '!' : '✓';
  toast.querySelector('strong').textContent = title;
  toast.querySelector('p').textContent = detail;
  toast.querySelector('button').onclick = () => toast.remove();
  document.body.append(toast);
  setTimeout(() => toast.remove(), 6000);
}

async function toggleSuspension(userId, currentlySuspended) {
  const db = window.__suriinRecords;
  const actor = window.__suriinAuth?.user;
  const expert = users.find(u => u.id === userId);
  if (!db || !actor || accountActionBusy || expert?.role !== 'expert' || userId === actor.id) return;
  accountActionBusy = true;
  const suspend = !currentlySuspended;
  const name = expert.displayName || expert.email || 'This expert';
  const dialog = document.createElement('dialog');
  try {
    let count = 0;
    if (suspend) {
      const cases = await db.table('scam_reports').filter('assigned_to','==',userId).all();
      count = cases.docs.filter(doc => !['resolved','reviewed','dismissed','confirmed','closed'].includes(String(doc.data().status || '').toLowerCase())).length;
    }
    const action = suspend ? 'Suspend' : 'Reactivate';
    dialog.className = 'account-dialog' + (suspend ? '' : ' restore');
    dialog.setAttribute('aria-labelledby','account-title');
    dialog.setAttribute('aria-describedby','account-description');
    dialog.innerHTML = `
      <form>
        <header><span aria-hidden="true">${suspend ? 'Ⅱ' : '✓'}</span>
          <h2 id="account-title">${action} expert account?</h2>
          <button type="button" aria-label="Close" data-cancel>×</button>
        </header>
        <p id="account-description"><strong></strong> ${suspend ? 'will lose access until an administrator reactivates this account.' : 'will be able to sign in and review cases again.'}</p>
        ${suspend ? `<div class="account-cases"><b>${count} open case${count === 1 ? '' : 's'}</b>
          ${count ? 'Assignments stay with this expert. Reassign cases separately.' : 'No cases need reassignment.'}
          <a>Open Case Management ↗</a></div>
          <label for="account-reason">Reason for suspension <small>Required</small></label>
          <textarea id="account-reason" rows="3" maxlength="500" required autofocus aria-describedby="reason-help" placeholder="Explain why access needs to be suspended."></textarea>
          <div id="reason-help">Avoid sensitive details.<span>0 / 500</span></div>` : ''}
        <p class="account-error" role="alert"></p>
        <footer><button type="button" class="btn btn--ghost" data-cancel>Cancel</button>
        <button type="submit" class="btn">${action} account</button></footer>
      </form>`;
    dialog.querySelector('strong').textContent = name;
    const reason = dialog.querySelector('textarea');
    if (reason) {
      dialog.querySelector('a').href = '/admin-dashboard?owner=' + encodeURIComponent(userId) + '#case-oversight';
      reason.oninput = () => {
        reason.setCustomValidity(reason.value.trim() ? '' : 'Enter a reason for suspension.');
        dialog.querySelector('#reason-help span').textContent = reason.value.length + ' / 500';
      };
    }
    const form = dialog.querySelector('form');
    const submit = form.querySelector('[type=submit]');
    const error = form.querySelector('.account-error');
    dialog.oncancel = e => { if (submit.disabled) e.preventDefault(); };
    form.querySelectorAll('[data-cancel]').forEach(btn => btn.onclick = () => dialog.close());
    form.onsubmit = async e => {
      e.preventDefault();
      if (submit.disabled) return;
      if (reason && !reason.value.trim()) {
        reason.setCustomValidity('Enter a reason for suspension.');
        reason.reportValidity();
        return;
      }
      error.textContent = '';
      const label = submit.textContent;
      form.querySelectorAll('button, textarea, a').forEach(el => el.inert = true);
      submit.disabled = true;
      submit.textContent = suspend ? 'Suspending…' : 'Reactivating…';
      try {
        await db.table('users').record(userId).update({
          suspended: suspend, updatedAt: new Date().toISOString(),
          ...(suspend ? { suspensionReason: reason.value.trim() } : {})
        });
      } catch {
        form.querySelectorAll('button, textarea, a').forEach(el => el.inert = false);
        submit.disabled = false;
        submit.textContent = label;
        error.textContent = 'Could not save the change. Check the account status and try again.';
        return;
      }
      dialog.close('saved');
    };
    const closed = new Promise(resolve => dialog.onclose = resolve);
    document.body.append(dialog);
    dialog.showModal();
    await closed;
    if (dialog.returnValue === 'saved') {
      accountNotice(suspend ? 'Account suspended' : 'Account reactivated',
        name + (suspend ? ' can no longer sign in.' : ' can sign in again.'));
      await loadUsers();
    }
  } catch {
    accountNotice('Unable to load account details', 'Refresh the page and try again.', true);
  } finally {
    dialog.remove();
    accountActionBusy = false;
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function normalizeRole(role) {
  const normalized = String(role || '').toLowerCase();
  if (normalized === 'admin')  return 'admin';
  if (normalized === 'expert') return 'expert';
  return 'user';
}

function buildSuspensionBadge(isSuspended) {
  return isSuspended
    ? '<span class="badge badge--critical">Suspended</span>'
    : '<span class="badge badge--resolved">Active</span>';
}

function buildRoleBadge(role) {
  if (role === 'admin') {
    return '<span class="badge badge--investigating">Admin</span>';
  }
  if (role === 'expert') {
    return '<span class="badge badge--pending">Expert</span>';
  }
  return '<span class="badge badge--dismissed">User</span>';
}

function escapeHtml(input) {
  return String(input || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// ── Expert Provisioning Modal ────────────────────────────────────────────────

function initProvisionModal() {
  const modal = document.getElementById('createExpertModal');
  const backdrop = document.getElementById('create-expert-backdrop');
  const openBtn = document.getElementById('btn-provision-expert');
  const closeBtn = document.getElementById('create-expert-close');
  const cancelBtn = document.getElementById('btn-cancel-provision');
  const form = document.getElementById('create-expert-form');

  if (!modal || !openBtn || !form || form.dataset.inviteBound) return;
  form.dataset.inviteBound = 'true';

  // Open modal
  openBtn.addEventListener('click', () => {
    openProvisionModal();
  });

  // Close handlers
  const closeModal = () => closeProvisionModal();
  if (backdrop) backdrop.addEventListener('click', closeModal);
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeModal);

  // Escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('modal--hidden')) {
      closeModal();
    }
  });

  // Form submission
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await submitProvisionExpert();
    });
  }
}

function openProvisionModal() {
  const modal = document.getElementById('createExpertModal');
  if (!modal) return;

  // Reset form
  const form = document.getElementById('create-expert-form');
  if (form) form.reset();

  // Clear errors
  document.getElementById('error-expert-email').textContent = '';
  document.getElementById('provision-error').style.display = 'none';
  document.getElementById('provision-error').textContent = '';

  // Show modal
  modal.style.display = 'block';
  modal.classList.remove('modal--hidden');

  // Prevent background scrolling
  document.body.style.overflow = 'hidden';
}

function closeProvisionModal() {
  const modal = document.getElementById('createExpertModal');
  if (modal) {
    modal.classList.add('modal--hidden');
    modal.style.display = 'none';
  }

  // Restore background scrolling
  document.body.style.overflow = '';
}

async function submitProvisionExpert() {
  if (document.getElementById('btn-submit-provision').disabled) return;
  const firstName = document.getElementById('expert-firstname').value.trim();
  const lastName = document.getElementById('expert-lastname').value.trim();
  const phone = document.getElementById('expert-phone').value.trim();
  const email = document.getElementById('expert-email').value.trim();
  // Clear previous errors
  document.getElementById('error-expert-email').textContent = '';
  document.getElementById('provision-error').style.display = 'none';

  // Validate
  let hasError = false;

  if (!firstName || !lastName) {
    document.getElementById('provision-error').textContent = 'First and last name are required.';
    document.getElementById('provision-error').style.display = 'block';
    hasError = true;
  }

  if (!email) {
    document.getElementById('error-expert-email').textContent = 'Email is required.';
    hasError = true;
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    document.getElementById('error-expert-email').textContent = 'Please enter a valid email address.';
    hasError = true;
  }

  if (hasError) return;

  // Show loading state
  const submitBtn = document.getElementById('btn-submit-provision');
  const btnText = submitBtn.querySelector('.btn-text');
  const spinner = submitBtn.querySelector('.spinner');

  submitBtn.disabled = true;
  btnText.textContent = 'Creating...';
  spinner.style.display = 'inline-block';

  try {
    // Get Supabase auth token
    const auth = window.__suriinAuth;
    if (!auth?.user) {
      document.getElementById('provision-error').textContent = 'Authentication required. Please sign in again.';
      document.getElementById('provision-error').style.display = 'block';
      submitBtn.disabled = false;
      btnText.textContent = 'Create Account';
      spinner.style.display = 'none';
      return;
    }

    const idToken = await window.suriinSession.accessToken();

    const response = await fetch('/api/admin/provision-expert', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${idToken}`
      },
      body: JSON.stringify({
        firstName,
        lastName,
        phone,
        role: document.getElementById('staff-role').value,
        email
      })
    });

    const data = await response.json();

    if (data.success) {
      // Success - close modal and refresh users
      closeProvisionModal();
      const notice = document.getElementById('staff-invitation-status');
      notice.textContent = `Invitation sent to ${email}. The recipient has 24 hours to activate their account.`;
      await loadUsers();
    } else {
      // Show error
      document.getElementById('provision-error').textContent = data.error || 'Failed to create expert account.';
      document.getElementById('provision-error').style.display = 'block';
    }
  } catch (err) {
    console.error('[SuriinAI Admin] Failed to provision expert:', err);
    document.getElementById('provision-error').textContent = 'Network error. Please try again.';
    document.getElementById('provision-error').style.display = 'block';
  } finally {
    submitBtn.disabled = false;
    btnText.textContent = 'Create Account';
    spinner.style.display = 'none';
  }
}
