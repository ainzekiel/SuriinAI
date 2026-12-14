/**
 * background.js — Suriin AI Scanner (Service Worker)
 * ============================================================
 * Manifest V3 uses a Service Worker instead of a persistent
 * background page. This worker wakes up on events and goes
 * dormant again when idle — you cannot rely on global state
 * persisting between events.
 *
 * Responsibilities:
 *  1. Listen for messages from popup.js to START / STOP auto-scan
 *  2. On START: set a periodic alarm using chrome.alarms API
 *  3. On each alarm tick: get the active tab → message content.js
 *     to extract viewport text → POST to the Python API
 *  4. On risky result: fire a browser notification (badge + popup)
 *  5. Persist auto-scan state in chrome.storage.local (survives
 *     worker restarts because service workers can be killed at any time)
 *  6. SUBMIT_REPORT: receive report payloads from popup.js and POST
 *     to the Flask backend asynchronously
 *  7. CHECK_NOTIFICATIONS: poll the Flask backend for unread notifications
 *  8. Notification badge alarm: periodically check for unread reports
 * ============================================================
 */

'use strict';

importScripts('web-origins.js', 'risk-contract.js', 'conversation-privacy.js');

// ── CONSTANTS ─────────────────────────────────────────────────────────────────

const ALARM_NAME = 'suriin_auto_scan';
const ALARM_NOTIF_CHECK = 'suriin_notif_check';
const ALARM_WATCHLIST_REFRESH = 'suriin_watchlist_refresh';
const SCAN_INTERVAL_MINUTES = 1;
const NOTIF_CHECK_INTERVAL_MINUTES = 1;
const WATCHLIST_REFRESH_INTERVAL_HOURS = 6;
const FLASK_API_URL = SuriinWebOrigins[0];
const API_ENDPOINT = FLASK_API_URL + '/api/scan-text';
const STORAGE_KEY_AUTO_SCAN = 'suriin_auto_scan_enabled';
const STORAGE_KEY_WATCHLIST_CACHE = 'suriin_watchlist_cache';
const WATCHLIST_CACHE_TTL = 6 * 60 * 60 * 1000; // 6 hours in milliseconds

function sanitizeScanText(input) {
  if (typeof input !== 'string') return '';
  let text = input;
  text = text.replace(/^[\s\n\r\t\u00A0]+|[\s\n\r\t\u00A0]+$/g, '');
  text = text.replace(/^["'\u201C\u201D\u2018\u2019]+|["'\u201C\u201D\u2018\u2019]+$/g, '');
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

// ── WATCHLIST CACHE FUNCTIONS ─────────────────────────────────────────────────────

async function getCachedWatchlist() {
  try {
    const result = await chrome.storage.local.get([STORAGE_KEY_WATCHLIST_CACHE]);
    const cacheData = result[STORAGE_KEY_WATCHLIST_CACHE];
    
    if (!cacheData || !cacheData.data || !cacheData.timestamp) {
      console.log('[SuriinAI BG] No watchlist cache found');
      return null;
    }
    
    // Check if cache is still valid
    const now = Date.now();
    if (now - cacheData.timestamp > WATCHLIST_CACHE_TTL) {
      console.log('[SuriinAI BG] Watchlist cache expired');
      await chrome.storage.local.remove([STORAGE_KEY_WATCHLIST_CACHE]);
      return null;
    }
    
    console.log('[SuriinAI BG] Using cached watchlist with', cacheData.data.length, 'items');
    return cacheData.data;
  } catch (error) {
    console.warn('[SuriinAI BG] Error reading watchlist cache:', error);
    return null;
  }
}

async function setCachedWatchlist(watchlistData) {
  try {
    const cacheData = {
      data: watchlistData,
      timestamp: Date.now(),
      version: '1.0'
    };
    
    await chrome.storage.local.set({ [STORAGE_KEY_WATCHLIST_CACHE]: cacheData });
    console.log('[SuriinAI BG] Cached watchlist with', watchlistData.length, 'items');
  } catch (error) {
    console.warn('[SuriinAI BG] Error caching watchlist:', error);
  }
}

async function fetchAndCacheWatchlist() {
  try {
    const rows = [];
    let cursor = null;
    do {
      const params = new URLSearchParams({ limit: '20' });
      if (cursor) params.set('cursor', cursor);
      const response = await fetch(`${FLASK_API_URL}/api/blacklist?${params}`, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`Watchlist HTTP ${response.status}`);
      const data = await response.json();
      rows.push(...(data.watchlist || []));
      const next = data.pagination?.hasMore ? data.pagination.nextCursor : null;
      if (next && next === cursor) throw new Error('Invalid pagination cursor');
      cursor = next;
    } while (cursor);
    await setCachedWatchlist(rows);
    return rows;
  } catch (error) { console.warn('Watchlist cache refresh failed:', error); return null; }
}

async function getWatchlist() {
  // Try cache first
  let watchlist = await getCachedWatchlist();
  
  if (!watchlist) {
    // Fetch from backend if cache miss
    watchlist = await fetchAndCacheWatchlist();
  }
  
  return watchlist;
}

// Simple local fuzzy matching to reduce API calls
function localWatchlistCheck(text, watchlist) {
  if (!watchlist || !text || text.length < 3) return null;
  
  const lowerText = text.toLowerCase();
  const companies = [];
  
  // Extract potential company names (simple heuristic)
  const words = lowerText.split(/\s+/);
  for (let i = 0; i < words.length; i++) {
    // Check single words and combinations
    for (let j = 1; j <= Math.min(4, words.length - i); j++) {
      const phrase = words.slice(i, i + j).join(' ');
      if (phrase.length < 3) continue;
      
      // Check against watchlist
      for (const item of watchlist) {
        const companyName = (item.company_name || '').toLowerCase();
        if (companyName.includes(phrase) || phrase.includes(companyName)) {
          companies.push({
            company_name: item.company_name,
            sec_category: item.sec_category,
            confidence: Math.max(0.7, 1 - Math.abs(companyName.length - phrase.length) / Math.max(companyName.length, phrase.length)),
            source: 'local_cache'
          });
        }
      }
    }
  }
  
  if (companies.length > 0) {
    // Return highest confidence match
    companies.sort((a, b) => b.confidence - a.confidence);
    return companies[0];
  }
  
  return null;
}

// ── INSTALLATION HOOK ─────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    console.log('[SuriinAI BG] Extension installed for the first time.');
    await chrome.storage.local.set({ [STORAGE_KEY_AUTO_SCAN]: false });
    await chrome.storage.local.set({ 'isAuthenticated': false });
    chrome.tabs.create({ url: FLASK_API_URL + '/' });
  }

  if (details.reason === 'update') {
    console.log('[SuriinAI BG] Extension updated to version', chrome.runtime.getManifest().version);
  }

  // Discard old scan caches that could contain participant identities.
  const oldScans = await chrome.storage.local.get(null);
  const legacyKeys = Object.keys(oldScans).filter(key => key.startsWith('suriin_last_scan_tab_') || key === 'suriin_last_scan' ||
    key.startsWith('suriin_scan_result_'));
  if (legacyKeys.length) await chrome.storage.local.remove(legacyKeys);

  // Start notification polling alarm on install/update
  startNotificationPolling();
  
  // Start watchlist refresh alarm
  chrome.alarms.create(ALARM_WATCHLIST_REFRESH, {
    delayInMinutes: 5, // Start 5 minutes after install
    periodInMinutes: WATCHLIST_REFRESH_INTERVAL_HOURS * 60
  });
});

// ── MESSAGE LISTENER ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      switch (message.action) {

      case 'STORE_ANONYMOUS_SCAN_RESULT': {
        if (!sender.tab || (!message.result?.conversation || message.result.conversation.privacy_version !== 2) && message.result?.success !== false) {
          sendResponse({success:false}); break;
        }
        await chrome.storage.session.set({[`suriin_scan_result_${sender.tab.id}_${message.scanId}`]:message.result});
        sendResponse({success:true}); break;
      }
      case 'GET_ANONYMOUS_SCAN_RESULT': {
        if (!sender.tab) { sendResponse({success:false}); break; }
        const key = `suriin_scan_result_${sender.tab.id}_${message.scanId}`;
        const data = await chrome.storage.session.get(key);
        sendResponse(data[key] || {success:false,status:'pending'}); break;
      }

      case 'SCAN_MANUAL_TARGET':
      case 'SCAN_CONVERSATION_TARGET': {
        const state = await chrome.storage.local.get([STORAGE_KEY_AUTO_SCAN,'suriin_user_role','suriin_id_token']);
        if (state.suriin_user_role === 'admin' || (message.action === 'SCAN_CONVERSATION_TARGET' && !state[STORAGE_KEY_AUTO_SCAN]) || !sender.tab) {
          sendResponse({ success: false, error: 'Automatic scanning is disabled' });
          break;
        }
        const response = await fetch(`${FLASK_API_URL}/api/scan-conversation`, {
          method: 'POST', headers: { 'Content-Type': 'application/json',
            ...(state.suriin_id_token ? {Authorization: 'Bearer ' + state.suriin_id_token} : {}) },
          body: JSON.stringify(message.snapshot), signal: AbortSignal.timeout(30000)
        });
        sendResponse(await response.json());
        break;
      }

      case 'START_AUTO_SCAN':
        if ((await chrome.storage.local.get('suriin_user_role')).suriin_user_role === 'admin') { sendResponse({success:false,error:'Scanning is unavailable for admin accounts.'}); break; }
        await startAutoScan();
        sendResponse({ success: true, autoScanActive: true });
        break;

      case 'STOP_AUTO_SCAN':
        await stopAutoScan();
        sendResponse({ success: true, autoScanActive: false });
        break;

      case 'GET_STATUS': {
        const stored = await chrome.storage.local.get(STORAGE_KEY_AUTO_SCAN);
        sendResponse({ autoScanActive: !!stored[STORAGE_KEY_AUTO_SCAN] });
        break;
      }

      // ── SUBMIT_REPORT: Receive report from popup, POST to Flask ──────────
      // Respond immediately so the popup message port doesn't time out on
      // pages with strict CSPs (e.g. YouTube) while the fetch is in-flight.
      // The actual submission runs async in the background; the result is
      // stored in chrome.storage.local for the popup to read on next open.
      case 'SUBMIT_REPORT':
        sendResponse(await submitReportToBackend(message.data));
        break;

      // ── SUBMIT_BULK_REPORT: Multiple flagged messages → POST to /api/push-reports ──
      case 'SUBMIT_BULK_REPORT':
        sendResponse(await submitBulkReportToBackend(message.data));
        break;

      // ── CHECK_NOTIFICATIONS: Query Flask for unread notifications ────────
      case 'CHECK_NOTIFICATIONS':
        try {
          const result = await checkNotifications();
          sendResponse(result);
        } catch (err) {
          console.error('[SuriinAI BG] Notification check failed:', err);
          sendResponse({ success: false, error: err.message, unreadCount: 0, notifications: [] });
        }
        break;

      // ── MARK_NOTIFICATION_READ: Update a single notification receipt ──
      case 'MARK_NOTIFICATION_READ':
        try {
          await markNotificationRead(message.notificationId, false, message.read !== false);
          // Immediately refresh badge count
          await pollNotificationBadge();
          sendResponse({ success: true });
        } catch (err) {
          console.error('[SuriinAI BG] Mark notification read failed:', err);
          sendResponse({ success: false, error: err.message });
        }
        break;

      // ── MARK_ALL_NOTIFICATIONS_READ: Set isRead=true on multiple notifications ─
      case 'MARK_ALL_NOTIFICATIONS_READ':
        try {
          await markNotificationRead(null, true);
          // Immediately refresh badge count
          await pollNotificationBadge();
          sendResponse({ success: true });
        } catch (err) {
          console.error('[SuriinAI BG] Mark all notifications read failed:', err);
          sendResponse({ success: false, error: err.message });
        }
        break;

      // ── STORE_AUTH_CREDENTIALS: Save user token/UID/role from content script ──
      case 'STORE_AUTH_CREDENTIALS':
        try {
          if (sender.frameId !== 0 || !sender.tab || !SuriinWebOrigins.includes(new URL(sender.url).origin)) {
            sendResponse({success:false, error:'Untrusted session source'});
            break;
          }
          const dataToStore = {
            isAuthenticated: Boolean(message.uid && message.idToken),
            'suriin_user_uid': message.uid || '',
            'suriin_user_email': message.email || '',
            'suriin_id_token': message.idToken || ''
          };
          // Also store role if provided
          if (message.role) {
            dataToStore['suriin_user_role'] = message.role;
          }
          if (message.role === 'admin') { dataToStore[STORAGE_KEY_AUTO_SCAN] = false; await stopAutoScan(); }
          await chrome.storage.local.set(dataToStore);
          sendResponse({ success: true });
        } catch (err) {
          sendResponse({ success: false, error: err.message });
        }
        break;

      // ── MOCK_SCAN: Call real API for auto-scan content script ─────
      case 'MOCK_SCAN':
        (async () => {
          try {
            const scanResult = await callScanAPI(message.text || '', message.anonymousConversation === true);
            sendResponse({ success: true, ...scanResult });
          } catch (err) {
            console.error('[SuriinAI BG] Real API failed:', err.message);
            sendResponse({ success: false, error: err.message });
          }
        })();
        break;

      // ── AUTO_MODE_ACTION: Handle action buttons from auto-mode popup ───────
      case 'AUTO_MODE_ACTION':
        try {
          const { action, scanResult } = message;

          // Store the action and scan result for the popup to retrieve
          await chrome.storage.local.set({
            'suriin_auto_mode_action': action,
            'suriin_auto_mode_scan_result': scanResult,
            'suriin_auto_mode_timestamp': Date.now()
          });

          // Open the popup (it will detect the action and show appropriate form)
          chrome.action.openPopup();

          sendResponse({ success: true, action });
        } catch (err) {
          console.error('[SuriinAI BG] Auto-mode action failed:', err);
          sendResponse({ success: false, error: err.message });
        }
        break;

      // ── GET_USER_ROLE: Fetch user role from PostgreSQL ────────────────────
      case 'GET_USER_ROLE':
        try {
          const role = await getUserRoleFromPostgreSQL();
          sendResponse({ success: true, role });
        } catch (err) {
          console.error('[SuriinAI BG] Failed to get user role:', err);
          sendResponse({ success: false, error: err.message, role: 'user' });
        }
        break;

      // ── EXPERT_CONFIRM_SCAM: Expert confirms scam with instant validation ──
      case 'EXPERT_CONFIRM_SCAM':
        sendResponse(await submitExpertConfirmedReport(message.data));
        break;

      // ── EXPERT_VERIFY_SAFE: Expert marks content as Verified Safe ──────────
      case 'EXPERT_VERIFY_SAFE':
        try {
          const result = await submitExpertVerifiedSafeReport(message.data);
          sendResponse(result);
        } catch (err) {
          console.error('[SuriinAI BG] Expert verify safe failed:', err);
          sendResponse({ success: false, error: err.message });
        }
        break;

      // ── EXPERT_INVESTIGATE: Expert starts investigation ────────────────────
      case 'EXPERT_INVESTIGATE':
        sendResponse(await submitExpertInvestigation(message.data));
        break;

      default:
        sendResponse({ success: false, error: `Unknown action: ${message.action}` });
      }
    } catch (err) {
      console.error('[SuriinAI BG] Message handler failed:', err);
      sendResponse({ success: false, error: err?.message || String(err) });
    }
  })();

  return true;
});

// ── ALARM LISTENER ────────────────────────────────────────────────────────────

if (chrome.alarms) {
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === ALARM_NAME) {
      console.log('[SuriinAI BG] Auto-scan alarm fired at', new Date().toLocaleTimeString());
      const stored = await chrome.storage.local.get(STORAGE_KEY_AUTO_SCAN);
      if (!stored[STORAGE_KEY_AUTO_SCAN]) {
        await clearAlarm();
        return;
      }
      await runAutoScanOnActiveTab();
    }

    // ── Notification polling alarm ──
    if (alarm.name === ALARM_NOTIF_CHECK) {
      console.log('[SuriinAI BG] Notification check alarm fired.');
      await pollNotificationBadge();
    }

    // ── Watchlist refresh alarm ──
    if (alarm.name === ALARM_WATCHLIST_REFRESH) {
      console.log('[SuriinAI BG] Watchlist refresh alarm fired.');
      await fetchAndCacheWatchlist();
    }
  });
}

// ── AUTO-SCAN CONTROL ─────────────────────────────────────────────────────────

async function startAutoScan() {
  console.log('[SuriinAI BG] Starting auto-scan...');
  await chrome.storage.local.set({ [STORAGE_KEY_AUTO_SCAN]: true });
  await clearAlarm();
  chrome.alarms.create(ALARM_NAME, {
    delayInMinutes:  0.1,
    periodInMinutes: SCAN_INTERVAL_MINUTES
  });
  setBadge('ON', '#6C63FF');
}

async function stopAutoScan() {
  console.log('[SuriinAI BG] Stopping auto-scan.');
  await chrome.storage.local.set({ [STORAGE_KEY_AUTO_SCAN]: false });
  await clearAlarm();
  setBadge('', '#6C63FF');
}

async function clearAlarm() {
  return chrome.alarms.clear(ALARM_NAME);
}

// ── NOTIFICATION POLLING ──────────────────────────────────────────────────────

/** Starts the periodic notification check alarm */
function startNotificationPolling() {
  chrome.alarms.create(ALARM_NOTIF_CHECK, {
    delayInMinutes:  1,
    periodInMinutes: NOTIF_CHECK_INTERVAL_MINUTES
  });
  console.log('[SuriinAI BG] Notification polling alarm started.');
}

chrome.runtime.onStartup.addListener(() => {
  startNotificationPolling();
  pollNotificationBadge();
});

/** Called by alarm — checks for unread notifications and updates badge */
async function pollNotificationBadge() {
  try {
    const result = await checkNotifications();
    if (result.success) {
      // Only set badge if auto-scan isn't showing its own badge
      const stored = await chrome.storage.local.get(STORAGE_KEY_AUTO_SCAN);
      if (!stored[STORAGE_KEY_AUTO_SCAN]) {
        setBadge(result.unreadCount > 0 ? String(result.unreadCount) : '', '#EF4444');
      }
    }
  } catch (err) {
    // Silently fail — backend might be down
    console.log('[SuriinAI BG] Notification poll skipped:', err.message);
  }
}

// ── REPORT SUBMISSION ─────────────────────────────────────────────────────────

/**
 * Submits multiple per-message scam reports to the Flask /api/push-reports endpoint.
 * Each item in data.items becomes its own PostgreSQL report document; they share
 * the same source identifier, url, and user context.
 * @param {Object} data - Bulk report data from popup.js handleReportSubmit
 * @returns {Promise<{success: boolean, reportIds?: string[], error?: string}>}
 */
async function submitBulkReportToBackend(data) {
  const stored = await chrome.storage.local.get([
    'suriin_user_uid', 'suriin_user_email', 'suriin_id_token'
  ]);

  if (!stored.suriin_user_uid) {
    throw new Error(
      'Not authenticated — user_id missing. ' +
      'Please open the Suriin AI web app and sign in first.'
    );
  }

  let items = Array.isArray(data.items) ? data.items : [];
  if (!items.length) {
    throw new Error('No report items provided.');
  }

  // Client-side dedup: drop duplicate evidence texts before sending
  const _bgSeenTexts = new Set();
  items = items.filter((item) => {
    const k = String(item.text || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!k || _bgSeenTexts.has(k)) return false;
    _bgSeenTexts.add(k);
    return true;
  });
  if (!items.length) {
    throw new Error('All report items were duplicates — nothing to submit.');
  }

  const _ts = String(data.threatSeverity || data.priority || 'Normal');
  const payload = {
    shared: {
      url:               data.url || '',
      ai_verdict:        String(data.aiVerdict || data.reportType || 'WARNING').toUpperCase(),
      threat_severity:   _ts === 'High' || _ts === 'HIGH' ? 'HIGH' : 'MEDIUM',
      user_context:      data.userContext || '',
      source_identifier: (data.sourceIdentifier && String(data.sourceIdentifier).trim()) || 'Anonymous',
      user_id:           stored.suriin_user_uid,
      user_email:        stored.suriin_user_email || ''
    },
    items: items.map((item) => ({
      text:             String(item.text || ''),
      risk_score:       Number(item.riskScore) || 0,
      ai_status:        String(item.aiStatus || ''),
      scan_snapshot: item.scanSnapshot || null,
      ai_confidence:    Number(item.aiConfidence) || 0,
      matched_company:  item.matchedCompany || null,
      trigger_tokens:   Array.isArray(item.triggerTokens) ? item.triggerTokens : []
    }))
  };

  // Report contents are deliberately excluded from logs.

  const headers = { 'Content-Type': 'application/json' };
  if (stored.suriin_id_token) {
    headers['Authorization'] = `Bearer ${stored.suriin_id_token}`;
  }

  let response;
  try {
    response = await fetch(`${FLASK_API_URL}/api/push-reports`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000)
    });
  } catch (fetchErr) {
    const msg = fetchErr?.name === 'TimeoutError' || fetchErr?.name === 'AbortError'
      ? 'Connection timed out. Make sure the Suriin AI web app is open and running.'
      : `Network error: ${fetchErr.message}`;
    throw new Error(msg);
  }

  const result = await response.json();
  if (!response.ok || !result.success) {
    throw new Error(result.error || `HTTP ${response.status}`);
  }

  console.log('[SuriinAI BG] Bulk report submitted:', result.report_ids);
  return { success: true, reportIds: result.report_ids };
}

/**
 * Submits a scam report to the Flask backend.
 * @param {Object} data - Report data from popup.js
 * @returns {Promise<{success: boolean, reportId?: string, error?: string}>}
 */
async function submitReportToBackend(data) {
  // Get stored auth credentials
  const stored = await chrome.storage.local.get([
    'suriin_user_uid', 'suriin_user_email', 'suriin_id_token'
  ]);

  // Guard: require a real user_id — never silently submit as anonymous
  if (!stored.suriin_user_uid) {
    throw new Error(
      'Not authenticated — user_id missing. ' +
      'Please open the Suriin AI web app and sign in first.'
    );
  }

  const payload = {
    report_keys: data.reportKeys,
    scan_snapshot: data.scanSnapshot || null,
    conversation:      data.conversation ? SuriinPrivacy.reportConversation(data.conversation) : null,
    evidence:          (data.evidence || data.text || ''),
    url:               data.url || '',
    risk_score:        data.riskScore || 0,
    ai_verdict:        String(data.aiVerdict || data.reportType || 'WARNING').toUpperCase(),
    threat_severity:   String(data.threatSeverity || data.priority || 'Normal') === 'High' ? 'HIGH' : 'MEDIUM',
    ai_confidence:     Number(data.aiConfidence) || 0,
    matched_company:   data.matchedCompany || null,
    trigger_tokens:    Array.isArray(data.triggerTokens) ? data.triggerTokens : [],
    user_context:      data.userContext || '',
    source_identifier: (data.sourceIdentifier && String(data.sourceIdentifier).trim()) || 'Anonymous',
    user_id:           stored.suriin_user_uid,
    user_email:        stored.suriin_user_email || ''
  };

  // Debug: log the outgoing payload (truncate text to keep logs readable)
  // Report contents are deliberately excluded from logs.

  const headers = { 'Content-Type': 'application/json' };

  // Add auth token if available
  if (stored.suriin_id_token) {
    headers['Authorization'] = `Bearer ${stored.suriin_id_token}`;
  }

  let response;
  try {
    response = await fetch(`${FLASK_API_URL}/api/push-report`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000)
    });
  } catch (fetchErr) {
    const msg = fetchErr?.name === 'TimeoutError' || fetchErr?.name === 'AbortError'
      ? 'Connection timed out. Make sure the Suriin AI web app is open and running.'
      : `Network error: ${fetchErr.message}`;
    throw new Error(msg);
  }

  const result = await response.json();

  if (!response.ok || !result.success) {
    throw new Error(result.error || `HTTP ${response.status}`);
  }

  console.log('[SuriinAI BG] Report submitted successfully:', result.report_id);
  return { success: true, reportId: result.report_id, alreadyReported: result.already_reported === true };
}

// ── NOTIFICATION CHECK ────────────────────────────────────────────────────────

/**
 * Queries the Flask backend for unread notifications for the current user.
 * @returns {Promise<{success: boolean, unreadCount: number, notifications: Array}>}
 */
async function checkNotifications() {
  const stored = await chrome.storage.local.get([
    'suriin_user_uid', 'suriin_id_token', 'suriin_user_role'
  ]);

  if (!stored.suriin_user_uid) {
    return { success: true, unreadCount: 0, notifications: [] };
  }

  const headers = {};
  if (stored.suriin_id_token) {
    headers['Authorization'] = `Bearer ${stored.suriin_id_token}`;
  }

  let url;
  const role = (stored.suriin_user_role || '').toLowerCase();
  
  if (role === 'expert' || role === 'admin') {
    // Query staff notifications for experts/admins
    url = `${FLASK_API_URL}/api/staff-notifications?role=${role}`;
  } else {
    // Query user notifications for regular users
    url = `${FLASK_API_URL}/api/user-notifications?uid=${stored.suriin_user_uid}`;
  }

  const response = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(30000)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();
  if (!data.success) throw new Error(data.error || 'Notifications unavailable');
  return {
    success: true,
    unreadCount: data.unread_count || 0,
    notifications: data.notifications || []
  };
}

// ── MARK NOTIFICATION READ ────────────────────────────────────────────────────

async function markNotificationRead(notificationId, all = false, read = true) {
  if (!notificationId && !all) return;
  const stored = await chrome.storage.local.get(['suriin_id_token']);
  const token = stored.suriin_id_token;
  if (!token) throw new Error('Authentication required');
  const res = await fetch(`${FLASK_API_URL}/api/notifications/mark-read`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ notification_id: notificationId, all, read }), signal: AbortSignal.timeout(30000)
  });
  if (!res.ok) throw new Error(`Notification update failed: ${res.status}`);
}

// ── SCAN RUNNER ───────────────────────────────────────────────────────────────

async function runAutoScanOnActiveTab() {
  if ((await chrome.storage.local.get('suriin_user_role')).suriin_user_role === 'admin') return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab || !tab.id) return;
    if (!tab.url || tab.url.startsWith('chrome') || tab.url.startsWith('about:')) return;

    // Delegate scanning to the content script — it will extract text chunks,
    // send MOCK_SCAN messages back, and handle inline DOM highlighting itself.
    try {
      await chrome.tabs.sendMessage(tab.id, { action: 'SCAN_PAGE_AUTO' });
    } catch (msgError) {
      console.log('[SuriinAI BG] Content script not ready on tab:', tab.id);
    }

  } catch (err) {
    console.error('[SuriinAI BG] Auto-scan error:', err);
  }
}

// ── API CALL ─────────────────────────────────────────────────────────────────

async function callScanAPI(text, anonymousConversation = false) {
  try {
    const sanitizedText = sanitizeScanText(text);
    
    const headers = { 'Content-Type': 'application/json' };
    const payload = { text: sanitizedText };

    // Conditionally attach auth credentials if available
    try {
      const stored = anonymousConversation ? {} : await chrome.storage.local.get(['suriin_id_token', 'suriin_user_uid']);
      if (stored.suriin_id_token) {
        headers['Authorization'] = `Bearer ${stored.suriin_id_token}`;
      }
      if (stored.suriin_user_uid) {
        payload.user_id = stored.suriin_user_uid;
      }
    } catch { /* proceed without token — guest mode */ }

    const response = await fetch(API_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000)
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const data = await response.json();

    return SuriinRisk.normalize(data);
  } catch (err) {
    console.error('[SuriinAI BG] API call failed:', err);
    throw new Error('Server offline or unreachable');
  }
}

// ── RESULT HANDLING ───────────────────────────────────────────────────────────

function handleAutoScanResult(result, tab) {
  switch (result.status) {
    case 'safe':
      setBadge('✓', '#22C55E');
      break;
    case 'warning':
      setBadge('!', '#FBBF24');
      showNotification('Suriin AI — Review Needed', result.message, 'warning');
      break;
    case 'critical':
      setBadge('!!', '#EF4444');
      showNotification('🚨 Suriin AI — CRITICAL RISK DETECTED', result.message, 'critical');
      break;
  }
}

// ── NOTIFICATION ──────────────────────────────────────────────────────────────

function showNotification(title, message, type) {
  if (!chrome.notifications) return;

  const notificationId = `suriin_${type}_${Date.now()}`;
  chrome.notifications.create(notificationId, {
    type:     'basic',
    iconUrl:  'icons/suriin-ai-48.png',
    title,
    message,
    priority: type === 'critical' ? 2 : 1
  });
}

// ── BADGE HELPERS ─────────────────────────────────────────────────────────────

function setBadge(text, color) {
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}

// ── EXPERT-SPECIFIC FUNCTIONS ─────────────────────────────────────────────────

/**
 * Fetches the user's role from PostgreSQL via the Flask backend.
 * @returns {Promise<string>} User role ('user', 'expert', or 'admin')
 */
async function getUserRoleFromPostgreSQL() {
  const stored = await chrome.storage.local.get([
    'suriin_user_uid', 'suriin_id_token'
  ]);

  if (!stored.suriin_user_uid) {
    throw new Error('No user UID available');
  }

  const headers = { 'Content-Type': 'application/json' };
  if (stored.suriin_id_token) {
    headers['Authorization'] = `Bearer ${stored.suriin_id_token}`;
  }

  const response = await fetch(`${FLASK_API_URL}/api/user-role?uid=${stored.suriin_user_uid}`, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const data = await response.json();
  return data.role || 'user';
}

/**
 * Submits an expert-confirmed scam report.
 * Status: 'Reviewed', expert_verdict: 'Confirmed Threat'
 * @param {Object} data - Report data from popup.js
 * @returns {Promise<{success: boolean, reportId?: string, error?: string}>}
 */
async function submitExpertConfirmedReport(data) {
  const stored = await chrome.storage.local.get([
    'suriin_user_uid', 'suriin_user_email', 'suriin_id_token'
  ]);

  if (!stored.suriin_user_uid) {
    throw new Error('Not authenticated — user_id missing');
  }

  const now = new Date().toISOString();

  const payload = {
    scan_snapshot: data.scanSnapshot || null,
    conversation: data.conversation ? SuriinPrivacy.reportConversation(data.conversation) : null,
    text:         data.text || '',
    url:          data.url || '',
    risk_score:   data.riskScore || 0,
    heuristics:   data.riskMessage || '',
    user_context: 'Internal Expert Discovery',
    source_identifier: (data.sourceIdentifier && String(data.sourceIdentifier).trim()) || 'Anonymous',
    user_id:      stored.suriin_user_uid,
    user_email:   stored.suriin_user_email || '',
    // Expert-specific fields
    status:       'Reviewed',
    expert_verdict: 'Confirmed Threat',
    reviewed_by:  stored.suriin_user_uid,
    reviewed_at:  now,
    resolved_at:  now,
    reviewedBy:   stored.suriin_user_uid,
    reviewedByEmail: stored.suriin_user_email || '',
    reviewedAt:   now,
    resolvedAt:   now,
    remediation_template: data.remediationTemplate || '',
    remediation_plan:     data.remediationPlan || '',
    verdict_reason:       data.verdictReason || '',
    expert_notes:         data.expertNotes || '',
    ai_confidence:        Number(data.aiConfidence) || 0,
    trigger_tokens:       Array.isArray(data.triggerTokens) ? data.triggerTokens : [],
    matched_company:      data.matchedCompany || null
  };

  // Report contents are deliberately excluded from logs.

  const headers = { 'Content-Type': 'application/json' };
  if (stored.suriin_id_token) {
    headers['Authorization'] = `Bearer ${stored.suriin_id_token}`;
  }

  const response = await fetch(`${FLASK_API_URL}/api/push-report`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000)
  });

  const result = await response.json();

  if (!response.ok || !result.success) {
    throw new Error(result.error || `HTTP ${response.status}`);
  }

  console.log('[SuriinAI BG] Expert confirmed report submitted:', result.report_id);
  return { success: true, reportId: result.report_id };
}

/**
 * Submits an expert verified-safe report.
 * Status: 'Reviewed', expert_verdict: 'Verified Safe'
 * @param {Object} data - Report data from popup.js
 * @returns {Promise<{success: boolean, reportId?: string, error?: string}>}
 */
async function submitExpertVerifiedSafeReport(data) {
  const stored = await chrome.storage.local.get([
    'suriin_user_uid', 'suriin_user_email', 'suriin_id_token'
  ]);

  if (!stored.suriin_user_uid) {
    throw new Error('Not authenticated — user_id missing');
  }

  const now = new Date().toISOString();

  const payload = {
    scan_snapshot: data.scanSnapshot || null,
    conversation: data.conversation ? SuriinPrivacy.reportConversation(data.conversation) : null,
    text:         data.text || '',
    url:          data.url || '',
    risk_score:   data.riskScore || 0,
    heuristics:   data.riskMessage || '',
    user_context: 'Internal Expert Discovery',
    source_identifier: (data.sourceIdentifier && String(data.sourceIdentifier).trim()) || 'Anonymous',
    user_id:      stored.suriin_user_uid,
    user_email:   stored.suriin_user_email || '',
    status:       'Reviewed',
    expert_verdict: 'Verified Safe',
    reviewed_by:  stored.suriin_user_uid,
    reviewed_at:  now,
    resolved_at:  now,
    reviewedBy:   stored.suriin_user_uid,
    reviewedByEmail: stored.suriin_user_email || '',
    reviewedAt:   now,
    resolvedAt:   now,
    safety_justification_template: data.safetyTemplate || '',
    safety_justification:          data.safetyNotes || '',
    expert_notes:         data.expertNotes || '',
    ai_confidence:        Number(data.aiConfidence) || 0,
    trigger_tokens:       Array.isArray(data.triggerTokens) ? data.triggerTokens : [],
    matched_company:      data.matchedCompany || null
  };

  // Report contents are deliberately excluded from logs.

  const headers = { 'Content-Type': 'application/json' };
  if (stored.suriin_id_token) {
    headers['Authorization'] = `Bearer ${stored.suriin_id_token}`;
  }

  const response = await fetch(`${FLASK_API_URL}/api/push-report`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000)
  });

  const result = await response.json();

  if (!response.ok || !result.success) {
    throw new Error(result.error || `HTTP ${response.status}`);
  }

  console.log('[SuriinAI BG] Expert verified-safe report submitted:', result.report_id);
  return { success: true, reportId: result.report_id };
}

/**
 * Submits an expert investigation request.
 * Status: 'Investigating', assigned to current expert.
 * @param {Object} data - Report data from popup.js
 * @returns {Promise<{success: boolean, reportId?: string, error?: string}>}
 */
async function submitExpertInvestigation(data) {
  const stored = await chrome.storage.local.get([
    'suriin_user_uid', 'suriin_user_email', 'suriin_id_token'
  ]);

  if (!stored.suriin_user_uid) {
    throw new Error('Not authenticated — user_id missing');
  }

  const now = new Date().toISOString();

  const payload = {
    scan_snapshot: data.scanSnapshot || null,
    conversation: data.conversation ? SuriinPrivacy.reportConversation(data.conversation) : null,
    text:         data.text || '',
    url:          data.url || '',
    risk_score:   data.riskScore || 0,
    heuristics:   data.riskMessage || '',
    user_context: 'Internal Expert Discovery',
    source_identifier: (data.sourceIdentifier && String(data.sourceIdentifier).trim()) || 'Anonymous',
    user_id:      stored.suriin_user_uid,
    user_email:   stored.suriin_user_email || '',
    // Expert investigation fields
    status:         'Under Investigation',
    assigned_to:    stored.suriin_user_uid,
    assigned_email: stored.suriin_user_email || '',
    claimed_at:     now,
    expert_notes:   (data.investigationNotes || data.expert_notes || data.expertNotes || '').trim(),
    ai_confidence:  Number(data.aiConfidence) || 0,
    trigger_tokens: Array.isArray(data.triggerTokens) ? data.triggerTokens : [],
    matched_company: data.matchedCompany || null
  };

  // Report contents are deliberately excluded from logs.

  const headers = { 'Content-Type': 'application/json' };
  if (stored.suriin_id_token) {
    headers['Authorization'] = `Bearer ${stored.suriin_id_token}`;
  }

  const response = await fetch(`${FLASK_API_URL}/api/push-report`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000)
  });

  const result = await response.json();

  if (!response.ok || !result.success) {
    throw new Error(result.error || `HTTP ${response.status}`);
  }

  console.log('[SuriinAI BG] Expert investigation submitted:', result.report_id);
  return { success: true, reportId: result.report_id };
}
