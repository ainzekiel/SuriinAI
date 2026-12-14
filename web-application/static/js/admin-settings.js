/**
 * admin-settings.js — Suriin AI Admin Settings Logic
 * ═══════════════════════════════════════════════════════════════════════════
 * Handles:
 *   1. Tab navigation between Account and System sections
 *   2. Account settings (name, password, theme) - reused from settings.js
 *   3. System configuration (maintenance mode, registrations, AI threshold)
 *   4. Auto-save system config with debounce
 * ═══════════════════════════════════════════════════════════════════════════
 */

'use strict';

// ── Wait for auth to be ready ─────────────────────────────────────────────────
window.addEventListener('suriin:auth-ready', (e) => {
  const { user, role } = e.detail;
  if (user && role === 'admin') {
    initAdminSettings(user, role);
  } else if (user) {
    // Non-admin users shouldn't be on this page
    window.location.href = '/user-dashboard';
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════════════════════════════════════════

async function initAdminSettings(user, role) {
  // Auth also fires after reauthentication and user metadata updates.
  if (window.__settingsOwner === user.id) return;
  if (window.__settingsOwner) { window.location.reload(); return; }
  window.__settingsOwner = user.id;
  const db = window.__suriinRecords;

  // ── Setup tab navigation ─────────────────────────────────────────────────


  // ── Populate account info ─────────────────────────────────────────────────
  const emailEl = document.getElementById('settings-email');
  const createdEl = document.getElementById('settings-created');
  const lastLoginEl = document.getElementById('settings-last-login');
  const displayNameInput = document.getElementById('settings-display-name');

  if (emailEl) emailEl.textContent = user.email || '—';

  // Pre-fill display name from Supabase Auth
  if (displayNameInput) displayNameInput.value = user.displayName || '';

  // ── Setup form handlers (don't block on PostgreSQL) ──────────────────────
  setupProfilePicture(user);
  setupUpdateProfileForm(user, db);
  setupChangePasswordForm(user);
  setupThemeToggle(user, db);
  setupSystemConfig(db, user.id);


  // Fetch timestamps + profile fields from PostgreSQL
  if (db) {
    db.table('users').record(user.id).get()
      .then((userDoc) => {
        if (userDoc.exists) {
          const data = userDoc.data();
          for (const key of ['gender', 'address']) document.getElementById('settings-' + key).value = data[key] ?? user.user_metadata?.[key] ?? '';
          if (createdEl && data.createdAt) createdEl.textContent = formatSettingsDate(data.createdAt);
          if (lastLoginEl && data.lastLogin) lastLoginEl.textContent = formatSettingsDate(data.lastLogin);
          const fnEl = document.getElementById('settings-first-name');
          const lnEl = document.getElementById('settings-last-name');
          const phoneEl = document.getElementById('settings-phone');
          if (fnEl && data.firstName) fnEl.value = data.firstName;
          if (lnEl && data.lastName) lnEl.value = data.lastName;
          if (phoneEl && data.phone) phoneEl.value = data.phone;
          if (displayNameInput && data.displayName) displayNameInput.value = data.displayName;
        }
      })
      .catch((err) => console.error('[SuriinAI AdminSettings] Error fetching profile:', err));
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  TAB NAVIGATION
// ═══════════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
//  PROFILE PICTURE
// ═══════════════════════════════════════════════════════════════════════════════

function setupProfilePicture(user) {
  const picInput = document.getElementById('profile-pic-input');
  const picAvatar = document.getElementById('profile-pic-avatar');
  const picOverlay = document.getElementById('profile-pic-overlay');
  const removeBtn = document.getElementById('remove-profile-pic-btn');
  const navAvatar = document.getElementById('user-avatar');

  if (!picAvatar || !picInput) return;

  const db = window.__suriinRecords;

  function getInitials() {
    return (user.displayName || user.email || 'U')
      .split('@')[0].substring(0, 2).toUpperCase();
  }

  function applyPhoto(dataUrl) {
    const image = document.createElement('img');
    image.src = dataUrl;
    image.alt = 'Profile photo';
    picAvatar.replaceChildren(image);
    if (navAvatar) navAvatar.replaceChildren(image.cloneNode());
    if (removeBtn) removeBtn.style.display = '';
  }

  function clearPhoto() {
    const initials = getInitials();
    picAvatar.textContent = initials;
    if (navAvatar) navAvatar.textContent = initials;
    if (removeBtn) removeBtn.style.display = 'none';
  }

  function compressImage(file) {
    return new Promise((resolve, reject) => {
      const MAX_SIZE = 256;
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);

      img.onload = () => {
        URL.revokeObjectURL(objectUrl);

        let { width, height } = img;
        if (width > height) {
          if (width > MAX_SIZE) { height = Math.round(height * MAX_SIZE / width); width = MAX_SIZE; }
        } else {
          if (height > MAX_SIZE) { width = Math.round(width * MAX_SIZE / height); height = MAX_SIZE; }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);

        resolve(canvas.toDataURL('image/jpeg', 0.7));
      };

      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Failed to load image for compression.'));
      };

      img.src = objectUrl;
    });
  }

  // Show initials immediately
  picAvatar.textContent = getInitials();

  const avatarCacheKey = `suriin_avatar_${user.id}`;

  // Try sessionStorage cache
  let resolved = false;
  try {
    const fromStorage = sessionStorage.getItem(avatarCacheKey);
    if (fromStorage) {
      applyPhoto(fromStorage);
      resolved = true;
    }
  } catch (e) {}

  // Try navbar avatar
  if (!resolved) {
    try {
      const navImg = document.querySelector('#user-avatar img');
      if (navImg && navImg.src && navImg.src.startsWith('data:')) {
        applyPhoto(navImg.src);
        try { sessionStorage.setItem(avatarCacheKey, navImg.src); } catch (e) {}
        resolved = true;
      }
    } catch (e) {}
  }

  // Fetch from PostgreSQL
  if (db) {
    db.table('users').record(user.id).get()
      .then((doc) => {
        const savedPhoto = doc.exists ? doc.data().photoURL : null;
        if (savedPhoto) {
          try { sessionStorage.setItem(avatarCacheKey, savedPhoto); } catch (e) {}
          applyPhoto(savedPhoto);
        } else {
          try { sessionStorage.removeItem(avatarCacheKey); } catch (_) {}
          clearPhoto();
        }
      })
      .catch(() => {});
  }

  if (picOverlay) {
    picOverlay.addEventListener('click', () => picInput.click());
  }

  picInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    picInput.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      showAdminToast('Please select an image file (JPG, PNG, GIF).', 'error');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showAdminToast('Image must be 2 MB or smaller.', 'error');
      return;
    }
    if (!db) {
      showAdminToast('Database not available. Please refresh and try again.', 'error');
      return;
    }

    showAdminToast('Processing photo...', 'info');

    try {
      const compressed = await compressImage(file);
      await db.table('users').record(user.id).update({ photoURL: compressed });
      try { sessionStorage.setItem(`suriin_avatar_${user.id}`, compressed); } catch (e) {}
      applyPhoto(compressed);
      showAdminToast('Profile picture updated!', 'success');
    } catch (err) {
      console.error('[SuriinAI AdminSettings] Save error:', err);
      showAdminToast(`Failed to save photo: ${err.message}`, 'error');
    }
  });

  if (removeBtn) {
    removeBtn.addEventListener('click', async () => {
      if (!db) return;
      removeBtn.disabled = true;
      try {
        await db.table('users').record(user.id).update({ photoURL: null });
        try { sessionStorage.removeItem(`suriin_avatar_${user.id}`); } catch (e) {}
        clearPhoto();
        showAdminToast('Profile picture removed.', 'info');
      } catch (err) {
        console.error('[SuriinAI AdminSettings] Remove error:', err);
        showAdminToast(`Failed to remove: ${err.message}`, 'error');
      } finally {
        removeBtn.disabled = false;
      }
    });
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
//  UPDATE DISPLAY NAME
// ═══════════════════════════════════════════════════════════════════════════════

function setupUpdateProfileForm(user, db) {
  const form = document.getElementById('update-profile-form');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const firstName = (document.getElementById('settings-first-name')?.value || '').trim();
    const lastName  = (document.getElementById('settings-last-name')?.value  || '').trim();
    const gender = document.getElementById('settings-gender').value;
    const address = document.getElementById('settings-address').value.trim();
    const phone     = (document.getElementById('settings-phone')?.value       || '').trim();
    const newName   = (document.getElementById('settings-display-name')?.value || '').trim();
    const btn = document.getElementById('update-profile-btn');

    if (!newName || newName.length < 2) {
      showAdminToast('Display name must be at least 2 characters.', 'error');
      return;
    }

    btn.classList.add('loading');
    btn.disabled = true;

    try {
      if (!db) throw new Error('Account service unavailable. Please refresh and retry.');
      await db.table('users').record(user.id).update({ displayName: newName, firstName, lastName, phone, gender, address });
      await window.suriinSession.updateProfile({ displayName: newName });

      const avatarEl = document.getElementById('user-avatar');
      if (avatarEl && !avatarEl.querySelector('img')) avatarEl.textContent = newName.substring(0, 2).toUpperCase();

      showAdminToast('Profile updated successfully!', 'success');
    } catch (err) {
      console.error('[SuriinAI AdminSettings] Update profile error:', err);
      showAdminToast(`Failed to update profile: ${err.message}`, 'error');
    } finally {
      btn.classList.remove('loading');
      btn.disabled = false;
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
//  CHANGE PASSWORD
// ═══════════════════════════════════════════════════════════════════════════════

function setupChangePasswordForm(user) {
  const form = document.getElementById('change-password-form');
  if (!form) return;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const currentPwInput = document.getElementById('settings-current-password');
    const newPwInput = document.getElementById('settings-new-password');
    const confirmPwInput = document.getElementById('settings-confirm-password');
    const btn = document.getElementById('change-password-btn');

    const currentPassword = currentPwInput.value;
    const newPassword = newPwInput.value;
    const confirmPassword = confirmPwInput.value;

    if (!currentPassword || !newPassword || !confirmPassword) {
      showAdminToast('Please fill in all password fields.', 'error');
      return;
    }

    if (newPassword.length < 6) {
      showAdminToast('New password must be at least 6 characters.', 'error');
      return;
    }

    if (newPassword !== confirmPassword) {
      showAdminToast('New passwords do not match.', 'error');
      return;
    }

    if (currentPassword === newPassword) {
      showAdminToast('New password must be different from current password.', 'error');
      return;
    }

    btn.classList.add('loading');
    btn.disabled = true;

    try {
      await window.suriinSession.signIn(user.email, currentPassword);
      await window.suriinSession.updatePassword(newPassword);

      currentPwInput.value = '';
      newPwInput.value = '';
      confirmPwInput.value = '';

      showAdminToast('Password changed successfully!', 'success');
    } catch (err) {
      console.error('[SuriinAI AdminSettings] Change password error:', err);

      const errorMessages = {
        'auth/wrong-password': 'Current password is incorrect.',
        'auth/invalid-credential': 'Current password is incorrect.',
        'auth/weak-password': 'New password is too weak. Use at least 6 characters.',
        'auth/requires-recent-login': 'Session expired. Please log out and log in again.',
        'auth/too-many-requests': 'Too many attempts. Please try again later.',
        'auth/network-request-failed': 'Network error. Check your internet connection.',
      };

      const code = err.code || '';
      const message = errorMessages[code] || `Failed to change password: ${err.message}`;
      showAdminToast(message, 'error');
    } finally {
      btn.classList.remove('loading');
      btn.disabled = false;
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
//  THEME TOGGLE
// ═══════════════════════════════════════════════════════════════════════════════

function setupThemeToggle() {
  // The shared controller binds this control before authentication completes.
  const input = document.getElementById('theme-toggle');
  if (input && window.SuriinTheme) input.checked = window.SuriinTheme.get() === 'dark';
}

// ═══════════════════════════════════════════════════════════════════════════════
//  SYSTEM CONFIGURATION
// ═══════════════════════════════════════════════════════════════════════════════

async function setupSystemConfig(db, adminUid) {
  if (!db || window.__platformSettingsBound) return;
  window.__platformSettingsBound = true;
  const fields = {maintenanceMode:'maintenance-toggle',acceptNewRegistrations:'registration-toggle',aiConfidenceThreshold:'ai-threshold-slider'};
  const defaults = {maintenanceMode:false,acceptNewRegistrations:true,aiConfidenceThreshold:75};
  const ref = db.table('system_config').record('global_settings');
  let saved = {...defaults};
  let exists = false;
  const controls = Object.values(fields).map(id=>document.getElementById(id));
  const paint = () => {
    for (const [key,id] of Object.entries(fields)) { const input=document.getElementById(id); if(key==='aiConfidenceThreshold')input.value=saved[key];else input.checked=saved[key]; }
    document.getElementById('ai-threshold-value').textContent=saved.aiConfidenceThreshold+'%';
    document.getElementById('system-config-updated').textContent=formatSettingsDate(saved.updatedAt);
  };
  controls.forEach(c=>c.disabled=true);
  try {const doc=await ref.get();exists=doc.exists;if(exists)saved={...defaults,...doc.data()};paint();controls.forEach(c=>c.disabled=false);}
  catch {showAdminToast('Configuration unavailable. Refresh to try again.','error');return;}
  document.getElementById('ai-threshold-slider').oninput=e=>document.getElementById('ai-threshold-value').textContent=e.target.value+'%';
  for(const [key,id] of Object.entries(fields)) document.getElementById(id).onchange=async e=>{
    const value=key==='aiConfidenceThreshold'?Number(e.target.value):e.target.checked;
    controls.forEach(c=>c.disabled=true);
    try {
      const patch = { [key]: value, updatedAt: new Date().toISOString(), updatedBy: adminUid };
      if (exists) {
        await ref.update(patch);
      } else {
        await ref.upsert({ ...defaults, ...patch });
        exists = true;
      }
      saved = { ...saved, ...patch };
      showAdminToast('Saved', 'success');
    }
    catch {showAdminToast('Could not save configuration. Your change was reverted.','error');}
    finally {paint();controls.forEach(c=>c.disabled=false);}
  };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  UTILITIES
// ═══════════════════════════════════════════════════════════════════════════════

function formatSettingsDate(value) {
  if (!value) return '—';
  try {
    let d;
    if (typeof value === 'string') {
      d = new Date(value);
    } else if (value instanceof Date) {
      d = value;
    } else if (value && typeof value.toDate === 'function') {
      d = value.toDate();
    } else if (value && (value.seconds !== undefined || value._seconds !== undefined)) {
      d = new Date((value.seconds ?? value._seconds) * 1000);
    } else {
      d = new Date(value);
    }
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '—';
  }
}

function showAdminToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('removing');
    toast.addEventListener('animationend', () => toast.remove());
  }, 4000);
}
