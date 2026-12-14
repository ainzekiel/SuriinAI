/* Shared authenticated inbox. Polling also reconciles read state across clients. */
(() => {
'use strict';
let allNotifications = [], showAllNotifications = false;
let generation = 0, timer = null, controller = null, activeUser = null, refreshing = false;

async function notificationRequest(path, body) {
  const token = await window.__suriinGetIdToken();
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(15000)
  });
  const data = await response.json();
  if (!response.ok || !data.success) throw new Error(data.error || 'Notifications unavailable');
  return data;
}
function notificationFeedback(message) {
  let status = document.getElementById('notification-feedback');
  if (!status) {
    status = document.createElement('p'); status.id = 'notification-feedback';
    status.setAttribute('role', 'status'); status.style.padding = '12px';
    document.getElementById('notification-dropdown')?.append(status);
  }
  status.textContent = message; status.hidden = !message;
}
async function refreshNotifications() {
  if (!activeUser || refreshing) return;
  const version = generation; refreshing = true;
  try {
    const data = await notificationRequest('/api/notifications');
    if (version !== generation) return;
    allNotifications = data.notifications || [];
    updateNotificationBadge(); renderNotificationDropdown(); notificationFeedback('');
  } catch (_) {
    if (version === generation) {
      if (!allNotifications.length) document.getElementById('notification-empty').style.display = 'none';
      notificationFeedback('Notifications could not refresh. Reopen this menu to retry.');
    }
  } finally { if (version === generation) refreshing = false; }
}
async function acknowledgeNotification(notification, read = true) {
  const version = ++generation;
  refreshing = false; // Invalidate an older poll that could restore unread state.
  await notificationRequest('/api/notifications/mark-read', { notification_id: notification.id, read });
  if (version !== generation) return;
  notification.isRead = read;
  updateNotificationBadge(); renderNotificationDropdown(); notificationFeedback('');
}
function setupNotificationBell(user) {
  generation++; controller?.abort(); clearInterval(timer); refreshing = false;
  activeUser = user?.id || null; allNotifications = []; showAllNotifications = false;
  updateNotificationBadge(); renderNotificationDropdown();
  const bell = document.getElementById('notification-bell-btn');
  const dropdown = document.getElementById('notification-dropdown');
  if (!bell || !dropdown) return;
  dropdown.style.display = 'none'; bell.setAttribute('aria-expanded', 'false');
  if (!activeUser) return;
  controller = new AbortController(); const options = { signal: controller.signal };
  bell.addEventListener('click', event => {
    event.stopPropagation(); const open = dropdown.style.display === 'none';
    dropdown.style.display = open ? 'flex' : 'none'; bell.setAttribute('aria-expanded', String(open));
    if (open) {
      const avatar = document.getElementById('avatar-dropdown'); if (avatar) avatar.style.display = 'none';
      document.getElementById('user-avatar')?.setAttribute('aria-expanded', 'false');
      refreshNotifications();
    }
  }, options);
  document.addEventListener('click', event => {
    if (!document.getElementById('notification-bell-container')?.contains(event.target)) {
      dropdown.style.display = 'none'; bell.setAttribute('aria-expanded', 'false');
    }
  }, options);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && dropdown.style.display !== 'none') {
      dropdown.style.display = 'none'; bell.setAttribute('aria-expanded', 'false'); bell.focus();
    }
  }, options);
  document.getElementById('mark-all-read-btn')?.addEventListener('click', async event => {
    const version = ++generation; refreshing = false;
    const button = event.currentTarget; button.disabled = true;
    try { await notificationRequest('/api/notifications/mark-read', { all: true }); if (version === generation) await refreshNotifications(); }
    catch (_) { notificationFeedback('Could not mark all as read. Please retry.'); }
    finally { button.disabled = false; }
  }, options);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshNotifications(); }, options);
  timer = setInterval(() => { if (!document.hidden) refreshNotifications(); }, 10000);
  refreshNotifications();
}
window.addEventListener('suriin:auth-ready', event => setupNotificationBell(event.detail?.user));
window.addEventListener('suriin:signed-out', () => setupNotificationBell(null));
if (window.__suriinAuthReady) setupNotificationBell(window.__suriinAuthData?.user);

function updateNotificationBadge() {
  const badge = document.getElementById('notification-badge');
  if (!badge) return;

  const unreadCount = allNotifications.filter(n => !n.isRead).length;

  if (unreadCount === 0) {
    badge.style.display = 'none';
  } else {
    badge.style.display = 'flex';
    // Show count up to 9, then '+' for 10+
    badge.textContent = unreadCount > 9 ? '+' : unreadCount.toString();
  }
}



function renderNotificationDropdown() {
  const list = document.getElementById('notification-list');
  const emptyState = document.getElementById('notification-empty');
  const markAllBtn = document.getElementById('mark-all-read-btn');

  if (!list || !emptyState) return;

  const unreadCount = allNotifications.filter(n => !n.isRead).length;

  // Show/hide mark all button
  if (markAllBtn) {
    markAllBtn.style.display = unreadCount > 0 ? 'block' : 'none';
  }

  // Clear list
  list.innerHTML = '';

  if (allNotifications.length === 0) {
    emptyState.style.display = 'flex';
    return;
  }

  emptyState.style.display = 'none';

  // Determine notifications to render (cap at 10 unless showAll is true)
  const notificationsToRender = showAllNotifications ? allNotifications : allNotifications.slice(0, 10);

  // Render each notification
  notificationsToRender.forEach((notification) => {
    const notifEl = document.createElement('div');
    notifEl.className = `notification-item ${notification.isRead ? 'is-read' : ''}`;
    notifEl.dataset.notificationId = notification.id;
    notifEl.tabIndex = 0;
    notifEl.setAttribute('role', 'link');
    notifEl.addEventListener('keydown', event => { if (event.target === notifEl && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); notifEl.click(); } });

    const message = notification.message || 'Notification';
    const timestamp = formatRelativeTime(notification.created_at);

    notifEl.innerHTML = `
      <div class="notification-item__message">${escapeHtml(message)}</div>
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
        <div class="notification-item__timestamp">${timestamp}</div>
        <button class="notification-item__mark-read" title="Mark as read" aria-label="Mark as read">
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
          <span class="label">Mark as read</span>
        </button>
      </div>
    `;

    // Click on individual mark as read button
    const markReadBtn = notifEl.querySelector('.notification-item__mark-read');
    if (markReadBtn) {
      const label = notification.isRead ? 'Mark as unread' : 'Mark as read';
      markReadBtn.title = label;
      markReadBtn.setAttribute('aria-label', label);
      markReadBtn.querySelector('.label').textContent = label;
      markReadBtn.addEventListener('click', async (e) => {
        e.stopPropagation(); // Prevent modal from opening
        try {
          await acknowledgeNotification(notification, !notification.isRead);
        } catch (err) {
          notificationFeedback('Could not update this notification. Please retry.');
        }
      });
    }

    // Click to open modal and mark as read
    notifEl.addEventListener('click', async () => {
      if (!notification.isRead) {
        try {
          await acknowledgeNotification(notification);
        } catch (err) {
          notificationFeedback('Could not mark this notification as read. Please retry.');
        }
      }
      
      const dropdown = document.getElementById('notification-dropdown');
      if (dropdown) dropdown.style.display = 'none';
      document.getElementById('notification-bell-btn')?.setAttribute('aria-expanded', 'false');

      const rid = notification.reportId || notification.report_id;
      if (!rid) return;
      
      const role = window.__suriinAuthData?.role || 'user';
      const dash = role === 'admin' ? '/admin-dashboard' : role === 'expert' ? '/expert-dashboard' : '/user-dashboard';
      const key = role === 'admin' ? 'case' : 'report_id';
      window.location.href = `${dash}?${key}=${encodeURIComponent(rid)}`;
    });

    list.appendChild(notifEl);
  });

  // Add "View all" footer if there are more than 10 notifications
  if (allNotifications.length > 10) {
    const footerEl = document.createElement('div');
    footerEl.className = 'notification-footer';
    footerEl.innerHTML = `
      <button class="notification-footer__toggle" style="width: 100%; padding: 8px 12px; background: none; border: none; color: var(--clr-accent); font-size: var(--font-sm); cursor: pointer; text-align: center;">
        ${showAllNotifications ? 'Show fewer' : `View all ${allNotifications.length} notifications`}
      </button>
    `;
    
    const toggleBtn = footerEl.querySelector('.notification-footer__toggle');
    toggleBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      showAllNotifications = !showAllNotifications;
      renderNotificationDropdown();
    });
    
    list.appendChild(footerEl);
  }
}

function formatRelativeTime(postgresTimestamp) {
  if (!postgresTimestamp) return 'Unknown time';

  try {
    const now = new Date();
    const notifDate = postgresTimestamp.toDate ? postgresTimestamp.toDate() : new Date(postgresTimestamp);
    if (!Number.isFinite(notifDate.getTime())) return 'Unknown time';
    const diffMs = now - notifDate;
    const diffMins = Math.floor(diffMs / (1000 * 60));

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins} min${diffMins !== 1 ? 's' : ''} ago`;

    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours} hour${diffHours !== 1 ? 's' : ''} ago`;

    const diffDays = Math.floor(diffHours / 24);
    if (diffDays < 7) return `${diffDays} day${diffDays !== 1 ? 's' : ''} ago`;

    return notifDate.toLocaleDateString();
  } catch (err) {
    console.error('[SuriinAI NotificationBell] Error formatting time:', err);
    return 'Unknown time';
  }
}

function escapeHtml(input) {
  return String(input || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

})();
