
"""
app.py — Suriin AI Web Application (Flask Backend)
====================================================
Serves the dashboard UI and exposes API endpoints for the
Suriin AI Chrome Extension to submit scam-detection reports.

Supabase Admin SDK is used for:
  - PostgreSQL (report storage)
  - Auth token verification (RBAC)
"""

import os
import hashlib
import secrets
import smtplib
import ssl
import traceback
import time
from threading import Lock
from datetime import datetime, timezone, timedelta
from lib.scan_snapshot import attach_snapshot, validate_snapshot
import platform
import socket
import re

from flask import Flask, render_template, request, jsonify, g, redirect
from flask_mail import Message
from flask_cors import CORS, cross_origin
from dotenv import load_dotenv

# ── SEC Watchlist Utilities ────────────────────────────────────────────────────
from lib.scanners.v7_testing_model import TargetTooLongError
from sec_utils import get_cache_metrics, reset_cache_metrics

# ── Load environment variables ─────────────────────────────────────────────────
load_dotenv(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), '.env'))

from supabase_store import get_db, verify_access_token, delete_auth_user, InvalidTokenError, BridgeUnavailableError, operation

# ── Flask App ──────────────────────────────────────────────────────────────────
app = Flask(__name__)
# Local servers can outlive a checkout update. Keep templates aligned with static assets.
app.config["TEMPLATES_AUTO_RELOAD"] = True

@app.route('/favicon.ico')
def favicon():
    return app.send_static_file('brand/suriin-ai-32.png')

@app.url_defaults
def version_browser_assets(endpoint, values):
    if endpoint == 'static' and values.get('filename', '').endswith('.js'):
        path = os.path.join(app.static_folder, values['filename'])
        if os.path.isfile(path):
            values.setdefault('v', str(os.stat(path).st_mtime_ns))

@app.context_processor
def supabase_template_config():
    # Only public configuration is exposed; server credentials stay in the bridge.
    return {'supabase_public_config': {
        'url': os.getenv('NEXT_PUBLIC_SUPABASE_URL') or os.getenv('SUPABASE_URL', ''),
        'anonKey': os.getenv('NEXT_PUBLIC_SUPABASE_ANON_KEY') or os.getenv('SUPABASE_ANON_KEY', ''),
    }}

from activity_audit import audit_response
app.after_request(audit_response)


@app.before_request
def enforce_api_identity():
    if request.method == 'OPTIONS' or not request.path.startswith('/api/'):
        return None
    public = {'/api/platform-config', '/api/scan-conversation', '/api/health', '/api/extension/status', '/api/scan', '/api/scan-text', '/api/v1/scan', '/api/check-domain', '/api/blacklist'}
    if request.path in public:
        return None
    header = request.headers.get('Authorization', '')
    if not header.startswith('Bearer '):
        return jsonify({'success': False, 'error': 'Authentication required'}), 401
    try:
        identity = verify_access_token(header[7:])
    except InvalidTokenError:
        return jsonify({'success': False, 'error': 'Invalid or expired access token'}), 401
    except BridgeUnavailableError:
        return jsonify({'success': False, 'error': 'The database service is unavailable. Restart the app to reconnect.', 'code': 'SERVICE_UNAVAILABLE'}), 503
    except Exception:
        app.logger.exception('Authentication service failure')
        return jsonify({'success': False, 'error': 'Authentication service is temporarily unavailable', 'code': 'SERVICE_UNAVAILABLE'}), 503
    g.user_uid = identity['uid']
    g.user_email = identity.get('email', '')
    payload = request.get_json(silent=True)
    if payload is None: payload={}
    if not isinstance(payload, dict) or ('shared' in payload and not isinstance(payload['shared'], dict)):
        return jsonify(success=False,error='Invalid report payload'),400
    supplied_ids = (payload.get('user_id'), payload.get('shared', {}).get('user_id'), request.args.get('uid'))
    if any(value and value != g.user_uid for value in supplied_ids):
        return jsonify({'success': False, 'error': 'User identity mismatch'}), 403
    if request.path.startswith(('/api/admin/', '/api/v1/admin/')) or request.path == '/api/management-summary':
        profile = get_db().table('users').record(g.user_uid).get()
        if not profile.exists or profile.to_dict().get('role') != 'admin':
            return jsonify({'success': False, 'error': 'Admin access required'}), 403
        g.user_role = 'admin'
    return None


@app.before_request
def validate_submitted_assessment():
    if request.method == 'POST' and request.path in ('/api/submit-report','/api/submit-scam-report','/api/push-report','/api/push-reports'):
        data = request.get_json(silent=True)
        try:
            if not isinstance(data, dict): raise ValueError('Invalid report payload')
            if not isinstance(data.get('items', []), list): raise ValueError('Invalid report items')
            for item in [data, *data.get('items', [])]:
                if not isinstance(item,dict): raise ValueError('Invalid report item')
                evidence=item.get('evidence') or item.get('text') or ''
                if not isinstance(evidence,str): raise ValueError('Evidence must be text')
                if len(evidence)>60000: raise ValueError('Evidence exceeds 60,000 characters. Submit a smaller selection.')
            validate_snapshot(data.get('scan_snapshot'))
            for item in data.get('items', []):
                if isinstance(item, dict): validate_snapshot(item.get('scan_snapshot'))
        except ValueError as error:
            return jsonify(success=False, error=str(error)), 400


def platform_settings():
    doc = get_db().table('system_config').record('global_settings').get()
    return doc.to_dict() if doc.exists else {}


@app.route('/maintenance')
def maintenance_page():
    return '<!doctype html><title>Platform maintenance</title><main style="max-width:520px;margin:15vh auto;padding:24px;font:16px system-ui"><h1>Platform maintenance</h1><p>Please try again later.</p><a href="/">Return to sign in</a></main>', 503


@app.route('/api/platform-config')
def public_platform_config():
    try:
        config = platform_settings()
        return jsonify(maintenanceMode=config.get('maintenanceMode', False),
                       acceptNewRegistrations=config.get('acceptNewRegistrations', True))
    except Exception:
        return jsonify(error='Platform configuration unavailable'), 503


@app.before_request
def enforce_platform_maintenance():
    if request.method == 'OPTIONS' or not (request.path.startswith('/api/') or request.path == '/scan'):
        return None
    if request.path in ('/api/platform-config', '/api/health', '/api/extension/status'):
        return None
    try:
        if not platform_settings().get('maintenanceMode', False):
            return None
        uid = getattr(g, 'user_uid', None)
        header = request.headers.get('Authorization', '')
        if not uid and header.startswith('Bearer '):
            uid = verify_access_token(header[7:])['uid']
        if uid:
            profile = get_db().table('users').record(uid).get()
            if profile.exists and profile.to_dict().get('role') == 'admin':
                return None
        return jsonify(success=False, error='Platform maintenance in progress. Please try again later.', code='MAINTENANCE'), 503
    except Exception:
        return jsonify(success=False, error='Platform configuration unavailable'), 503


# Register SEC Watchlist API blueprint
from sec_api import sec_api
app.register_blueprint(sec_api)
from intelligence_api import intelligence_api, start_scrapers
app.register_blueprint(intelligence_api)

from notification_service import inbox as notification_inbox, mark_read as acknowledge_notification, event_id as notification_event_id


def notification_role():
    profile = db.table('users').record(g.user_uid).get()
    return (profile.to_dict() or {}).get('role', 'user')


@app.route('/api/notifications/mark-read', methods=['POST'])
def mark_notification_read():
    try:
        role = notification_role()
        payload = request.get_json(silent=True) or {}
        if payload.get('all') is True:
            ids = [row['id'] for row in notification_inbox(db, g.user_uid, role) if not row.get('isRead')]
        else:
            record_id = payload.get('notification_id')
            if not isinstance(record_id, str) or not record_id.strip():
                return jsonify(success=False, error='notification_id is required'), 400
            ids = [record_id]
        read = payload.get('read', True)
        if not isinstance(read, bool) or (not read and payload.get('all') is True):
            return jsonify(success=False, error='Invalid notification state'), 400
        for record_id in ids:
            acknowledge_notification(db, g.user_uid, role, record_id, read)
        return jsonify(success=True)
    except PermissionError:
        return jsonify(success=False, error='Forbidden'), 403
    except LookupError:
        return jsonify(success=False, error='Notification not found'), 404
    except Exception:
        app.logger.exception('Notification acknowledgement failed')
        return jsonify(success=False, error='Could not mark notifications read. Please retry.'), 503


@app.route('/api/check-domain', methods=['GET'])
def check_domain():
    from scrapers.common import extract_domain
    supplied = (request.args.get('domain') or request.args.get('url') or '').strip()
    domain = extract_domain(supplied)
    if not domain:
        return jsonify({'error': 'A valid domain or URL is required'}), 400
    domain = domain.lower().rstrip('.')
    blacklist = db.table('blacklist').filter('domain', '==', domain).limit(1).rows()
    whitelist = db.table('whitelist').filter('domain', '==', domain).limit(1).rows()
    return jsonify({'domain': domain, 'blacklisted': bool(blacklist),
                    'whitelisted': bool(whitelist) and not blacklist,
                    'registry': whitelist[0].to_dict() if whitelist else None})

@app.route('/api/blacklist', methods=['GET'])
def public_blacklist_page():
    query = db.table('blacklist').sort('id').limit(20)
    cursor = request.args.get('cursor')
    if cursor:
        row = query.record(cursor).get()
        if not row.exists:
            return jsonify({'error': 'Invalid cursor'}), 400
        query = query.after(row)
    rows = query.rows()
    return jsonify({'watchlist': [{
        'company_name': row.to_dict().get('company_name') or row.to_dict().get('entity_name') or row.to_dict().get('domain'),
        'category': row.to_dict().get('category'), 'source_url': row.to_dict().get('source_url')
    } for row in rows if row.to_dict().get('record_type') != 'consumer_warning'], 'pagination': {'hasMore': len(rows)==20, 'nextCursor': rows[-1].id if len(rows)==20 else None}})

@app.route('/auth/recovery')
def password_recovery():
    return render_template('password-recovery.html')


def submit_public_auth_request(email, *, password=None, profile=None):
    from urllib.error import HTTPError, URLError
    from urllib.parse import urlencode
    from urllib.request import Request, urlopen
    import json
    import os

    provider = os.getenv('SUPABASE_URL') or os.getenv('NEXT_PUBLIC_SUPABASE_URL')
    key = os.getenv('SUPABASE_ANON_KEY') or os.getenv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY')
    if not provider or not key:
        return jsonify(error='Signup is unavailable. Check the server’s public Supabase URL and API key.'), 503
    base = provider.rstrip('/') + '/auth/v1/'
    redirect_to = app.config['PUBLIC_APP_URL'].rstrip('/') + '/auth/verify-email'
    headers = {'apikey': key, 'Content-Type': 'application/json'}
    try:
        if password is None:
            endpoint, payload = 'resend', {'type': 'signup', 'email': email}
        else:
            with urlopen(Request(base + 'settings', headers=headers), timeout=10) as response:
                if json.load(response).get('mailer_autoconfirm') is not False:
                    return jsonify(error='Email confirmation must be enabled in Supabase before registration.'), 503
            endpoint, payload = 'signup', {'email': email, 'password': password, 'data': profile}
        url = base + endpoint + '?' + urlencode({'redirect_to': redirect_to})
        with urlopen(Request(url, headers=headers, data=json.dumps(payload).encode()), timeout=20):
            return jsonify(success=True)
    except HTTPError as exc:
        try:
            details = json.loads(exc.read())
        except (ValueError, UnicodeError):
            details = {}
        code = str(details.get('error_code') or details.get('code') or '')
        reason = str(details.get('msg') or details.get('message') or '').lower()
        app.logger.warning('Supabase email authentication failed (HTTP %s, code %.80s)', exc.code, code)
        if exc.code == 429:
            return jsonify(error='Too many email requests. Wait before requesting another verification email.'), 429
        if code in ('email_exists', 'user_already_exists'):
            return jsonify(error='This email already has an account. Sign in or use password recovery.'), 409
        if code == 'weak_password':
            return jsonify(error='This password does not meet the authentication provider’s password policy.'), 400
        if 'email' in reason and ('sending' in reason or 'smtp' in reason or 'not authorized' in reason):
            return jsonify(error='Supabase could not send the verification email. Check its Auth SMTP settings and email logs.'), 503
        if 'database error' in reason:
            return jsonify(error='Supabase could not save the account. Check the Auth logs and user-profile database trigger.'), 503
        if exc.code in (401, 403):
            return jsonify(error='Supabase refused registration. Check the public API key and email signup settings.'), 503
        return jsonify(error='The authentication provider rejected this request. Check the Supabase Auth logs for the reported signup error.'), 400 if exc.code < 500 else 503
    except (TimeoutError, URLError):
        return jsonify(error='The server could not reach Supabase. Please try again.'), 503


@app.post('/auth/register-user')
def register_email_user():
    fields = request.get_json(silent=True) or {}
    profile = fields.get('profile')
    email = str(fields.get('email', '')).strip().lower()
    password = fields.get('password', '')
    if (not isinstance(profile, dict) or not profile.get('privacyAcceptedAt') or not profile.get('termsAcceptedAt')
            or not re.fullmatch(r'[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+', email)
            or not isinstance(password, str) or not 8 <= len(password.encode()) <= 72
            or not all(re.search(rule, password) for rule in ('[A-Z]', '[a-z]', '[0-9]', r'[^\w\s]|_'))):
        return jsonify(error='Check your email, agreements and password requirements.'), 400
    if platform_settings().get('acceptNewRegistrations', True) is not True:
        return jsonify(error='Registration is currently closed.'), 403
    safe_profile = {key: str(profile[key])[:512] for key in (
        'displayName', 'firstName', 'lastName', 'phone', 'gender', 'address',
        'privacyPolicyVersion', 'privacyAcceptedAt', 'termsVersion', 'termsAcceptedAt') if key in profile}
    return submit_public_auth_request(email, password=password, profile=safe_profile)


@app.get('/auth/verify-email')
def verify_email_page():
    return render_template('verify-email.html'), 200, {'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}


@app.post('/auth/request-signup')
def request_signup():
    form = request.get_json(silent=True)
    if not isinstance(form, dict):
        return jsonify(error='Invalid registration request.'), 400
    email = str(form.get('email', '')).strip().lower()
    if len(email) > 254 or not re.fullmatch(r'[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+', email):
        return jsonify(error='Enter a valid email address.'), 400
    profile = form.get('profile')
    if profile is None:
        return submit_public_auth_request(email)
    return jsonify(error='Reload the registration page to sign up with your password.'), 409
    if profile is not None:
        if not isinstance(profile, dict) or not profile.get('privacyAcceptedAt') or not profile.get('termsAcceptedAt'):
            return jsonify(error='Complete the registration form and review the agreements.'), 400
        profile = {k: str(profile[k])[:512] for k in (
            'displayName','firstName','lastName','phone','gender','address','privacyPolicyVersion',
            'privacyAcceptedAt','termsVersion','termsAcceptedAt') if k in profile}
    if app.config['MAIL_SUPPRESS_SEND'] or app.config['SMTP_CONFIGURATION_ERRORS']:
        return jsonify(error='Signup email is unavailable. The administrator must configure SMTP and the public application URL.'), 503
    try:
        if platform_settings().get('acceptNewRegistrations', True) is not True:
            return jsonify(error='Registration is currently closed.'), 403
    except Exception as exc:
        app.logger.error('Signup registration settings unavailable (%s)', type(exc).__name__)
        return jsonify(error='Registration settings could not be loaded from the database.'), 503
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    try:
        issued = operation({'operation':'issue_signup_challenge','email':email,'hash':digest,'profile':profile})
    except Exception as exc:
        detail = str(exc).lower()
        if 'unsupported application table' in detail or 'unknown operation' in detail:
            reason = 'The running Supabase bridge needs restarting to load signup support.'
        elif 'issue_signup_challenge' in detail or 'signup_challenges' in detail:
            reason = 'Check that sql/pending-signups.sql was applied to the configured Supabase project.'
        else:
            reason = 'Check the Supabase bridge connection and the pending-signup migration.'
        app.logger.error('Signup challenge storage failed (%s). %s', type(exc).__name__, reason)
        return jsonify(error='The verification request could not be saved. ' + reason), 503
    if not issued:
        return jsonify(error='No new email was requested. Wait a minute and try again. If the previous request expired, submit the registration form again.'), 429
    try:
        base = app.config['PUBLIC_APP_URL'].rstrip('/')
        link = base + '/auth/confirm-signup#' + token
        msg = Message('Confirm your Suriin AI email address', recipients=[email])
        msg.body = f'Open {link} within 30 minutes and choose your password to create your account.'
        msg.html = render_template('email-signup.html', link=link)
    except Exception as exc:
        app.logger.error('Signup template rendering failed (%s)', type(exc).__name__)
        return jsonify(error='The server could not prepare the signup email template.'), 503
    try:
        mail.send(msg)
    except Exception as exc:
        if isinstance(exc, smtplib.SMTPAuthenticationError):
            reason = 'The SMTP provider rejected the sender login. Check SMTP_USER and SMTP_PASSWORD.'
        elif isinstance(exc, ssl.SSLError):
            reason = 'The secure SMTP connection failed. Check the host, port and TLS settings.'
        elif isinstance(exc, (smtplib.SMTPSenderRefused, smtplib.SMTPRecipientsRefused, smtplib.SMTPDataError)):
            reason = 'The SMTP provider declined the message. Check the verified sender and provider delivery log.'
        elif isinstance(exc, OSError):
            reason = 'The app could not complete the connection to the configured SMTP server.'
        else:
            reason = 'The mail transport failed before delivery was confirmed.'
        app.logger.error('Signup SMTP failure (%s, SMTP status %s)', type(exc).__name__, getattr(exc, 'smtp_code', 'unavailable'))
        return jsonify(error=reason), 503
    return jsonify(success=True)


@app.route('/auth/confirm-signup', methods=['GET', 'POST'])
def confirm_signup():
    if request.method == 'GET':
        return render_template('confirm-signup.html')
    token = request.form.get('token', '')
    password = request.form.get('password', '')
    if not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
        return render_template('confirm-signup.html', error='Open the latest confirmation email to continue.'), 400
    if (password != request.form.get('confirm') or not 8 <= len(password.encode()) <= 72
            or not all(re.search(pattern,password) for pattern in ('[A-Z]','[a-z]','[0-9]',r'[^\w\s]|_'))):
        return render_template('confirm-signup.html', token=token, error='Enter matching passwords that meet the requirements.'), 400
    try:
        if platform_settings().get('acceptNewRegistrations', True) is not True:
            return render_template('confirm-signup.html', error='Registration is currently closed.'), 403
        operation({'operation':'complete_verified_signup','hash':hashlib.sha256(token.encode()).hexdigest(),
                   'password':password})
    except Exception:
        return render_template('confirm-signup.html', error='Unable to create this account. Sign in if already registered, or start a fresh registration.'), 400
    return redirect('/login?account=ready', code=303)

# One Waitress process serves concurrent requests on this deployment.
_invite_lock = Lock()
_invite_busy = set()
_invite_recent = {}

@app.route('/api/admin/provision-expert', methods=['POST'])
def provision_expert():
    fields = request.get_json(silent=True) or {}
    email = str(fields.get('email', '')).strip().lower()
    profile = {k: str(fields.get(k, '')).strip() for k in ('firstName', 'lastName', 'phone')}
    role = fields.get('role', 'expert')
    if role not in ('expert', 'admin'):
        return jsonify(success=False, error='Choose Expert or Administrator.'), 400
    profile['role'] = role
    if not re.fullmatch(r'[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+', email) or not all((profile['firstName'], profile['lastName'])):
        return jsonify(success=False, error='Enter a valid email and both names.'), 400
    mail_errors = app.config.get('SMTP_CONFIGURATION_ERRORS')
    if mail_errors:
        settings = sorted(set(re.findall(r'\b(?:MAIL_[A-Z_]+|SMTP_[A-Z_]+|PUBLIC_APP_URL)\b', str(mail_errors))))
        detail = ', '.join(settings) if settings else 'the SMTP configuration and PUBLIC_APP_URL'
        return jsonify(success=False, error=f'Staff invitation email is unavailable. Correct {detail} in the Flask server environment, then restart Flask.'), 503
    if app.config['MAIL_SUPPRESS_SEND']:
        return jsonify(success=False, error='Flask email delivery is disabled (MAIL_SUPPRESS_SEND). Enable mail delivery in the server configuration and restart Flask.'), 503
    with _invite_lock:
        now = time.monotonic()
        for address in [k for k, until in _invite_recent.items() if until <= now]:
            del _invite_recent[address]
        if email in _invite_busy or email in _invite_recent:
            return jsonify(success=False, error='An invitation is being sent or was just sent. Check the inbox before retrying in one minute.'), 429
        _invite_busy.add(email)
    try:
        response, status = _send_staff_invitation(email, profile, role)
        if status == 201:
            with _invite_lock:
                _invite_recent[email] = time.monotonic() + 60
        return response, status
    finally:
        with _invite_lock:
            _invite_busy.discard(email)


def _send_staff_invitation(email, profile, role):
    temporary = secrets.token_urlsafe(24)
    verification = secrets.token_urlsafe(32)
    profile['verification_hash'] = hashlib.sha256(verification.encode()).hexdigest()
    profile['must_change_password'] = True
    digest = hashlib.sha256(temporary.encode()).hexdigest()
    base = app.config['PUBLIC_APP_URL'].rstrip('/')
    try:
        operation({'operation': 'invite_expert', 'data': {
            'email': email, 'profile': profile, 'credential_hash': digest,
            'expires_at': (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat()
        }})
    except RuntimeError as exc:
        detail = str(exc).lower()
        if detail == 'account already exists':
            return jsonify(success=False, error='This email already belongs to an account.'), 409
        if 'expert_invitations' in detail and ('schema cache' in detail or 'does not exist' in detail):
            reason = 'Staff invitation storage is unavailable. Apply sql/expert-invitations.sql in the configured Supabase project.'
        elif 'unsupported application table' in detail or 'unknown operation' in detail:
            reason = 'Restart the Supabase bridge to load staff invitation support.'
        else:
            reason = 'Staff invitation storage is unavailable. Check the Supabase bridge connection and database permissions.'
        app.logger.error('Staff provisioning failed. %s', reason)
        return jsonify(success=False, error=reason), 503
    try:
        staff_role = 'administrator' if role == 'admin' else 'expert'
        msg = Message(f'Activate your Suriin AI {staff_role} account', recipients=[email])
        verification_link = base + '/auth/verify-staff#' + verification
        msg.body = f'Verify your email at {verification_link} within 24 hours. Then sign in with your temporary password: {temporary}'
        msg.html = render_template('email-expert-activation.html', base=base, temporary=temporary, verification_link=verification_link,
                                   role_name='administrator' if role == 'admin' else 'expert')
        mail.send(msg)
    except Exception:
        operation({'operation': 'cancel_expert_invitation', 'email': email, 'hash': digest})
        return jsonify(success=False, error='The activation email could not be sent. Please try again.'), 503
    return jsonify(success=True), 201


@app.get('/auth/verify-staff')
def verify_staff_page():
    return render_template('verify-email.html', staff=True), 200, {'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}


@app.post('/auth/verify-staff')
def verify_staff_email():
    import json
    import os
    from urllib.error import HTTPError, URLError
    from urllib.parse import urlencode
    from urllib.request import Request, urlopen

    token = (request.get_json(silent=True) or {}).get('token', '')
    if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{43}', token):
        return jsonify(success=False), 400
    provider = os.getenv('SUPABASE_URL')
    key = os.getenv('SUPABASE_SERVICE_ROLE_KEY')
    if not provider or not key:
        return jsonify(success=False, error='Flask is missing its server-side Supabase configuration for staff verification.'), 503
    endpoint = provider.rstrip('/') + '/rest/v1/expert_invitations'
    headers = {'apikey': key, 'Authorization': 'Bearer ' + key}
    digest = hashlib.sha256(token.encode()).hexdigest()
    def invitation_url(columns):
        return endpoint + '?' + urlencode({
            'select': columns, 'profile->>verification_hash': 'eq.' + digest,
            'expires_at': 'gt.' + datetime.now(timezone.utc).isoformat()
        })
    invalid = 'This invitation has expired, was replaced, or has already been verified. If you verified earlier, sign in with your temporary password. Otherwise ask the administrator for a new invitation.'
    try:
        with urlopen(Request(invitation_url('profile'), headers=headers), timeout=10) as response:
            rows = json.load(response)
        if not rows:
            return jsonify(success=False, error=invalid), 400
        profile = rows[0]['profile']
        profile.pop('verification_hash')
        profile['verified'] = True
        # Recheck the hash and expiry during the write so concurrent clicks cannot both succeed.
        update = Request(invitation_url('expires_at'), method='PATCH',
                         headers={**headers, 'Content-Type': 'application/json', 'Prefer': 'return=representation'},
                         data=json.dumps({'profile': profile}).encode())
        with urlopen(update, timeout=10) as response:
            if not json.load(response):
                return jsonify(success=False, error=invalid), 400
    except HTTPError as exc:
        app.logger.warning('Staff verification database request failed (HTTP %s)', exc.code)
        return jsonify(success=False, error=f'Staff verification could not access invitation storage (HTTP {exc.code}). Ask the administrator to check the Flask Supabase project, service key and table permissions.'), 503
    except (URLError, TimeoutError):
        return jsonify(success=False, error='Flask could not reach the invitation database. Please reopen the email link after connectivity is restored.'), 503
    return jsonify(success=True)


@app.post('/auth/staff-first-login')
def staff_first_login():
    import json
    import os
    from urllib.error import HTTPError, URLError
    from urllib.parse import urlencode
    from urllib.request import Request, urlopen

    fields = request.get_json(silent=True) or {}
    email = str(fields.get('email', '')).strip().lower()
    temporary = str(fields.get('password', ''))
    ticket = secrets.token_urlsafe(32)
    digest = hashlib.sha256(temporary.encode()).hexdigest()
    provider = os.getenv('SUPABASE_URL')
    key = os.getenv('SUPABASE_SERVICE_ROLE_KEY')
    if not provider or not key:
        return jsonify(error='Staff sign-in requires the server-side Supabase configuration.'), 503
    endpoint = provider.rstrip('/') + '/rest/v1/expert_invitations?'
    headers = {'apikey': key, 'Authorization': 'Bearer ' + key}
    # Filter on the fixed-width digest. Compare the email locally rather than interpreting it as a database filter.
    filters = {'credential_hash': 'eq.' + digest}
    try:
        lookup = Request(endpoint + urlencode({**filters, 'select': 'email,profile,expires_at'}), headers=headers)
        with urlopen(lookup, timeout=10) as result:
            rows = json.load(result)
        if len(rows) != 1 or rows[0]['email'] != email:
            return jsonify(success=False), 404
        row = rows[0]
        now = datetime.now(timezone.utc)
        if datetime.fromisoformat(row['expires_at'].replace('Z', '+00:00')) <= now:
            return jsonify(error='Your staff invitation expired. Ask your administrator to send a new one.'), 410
        profile = row['profile']
        if profile.get('verified') is not True:
            return jsonify(error='Open your most recent staff verification email before using this temporary password.'), 403
        profile.update(ticket_hash=hashlib.sha256(ticket.encode()).hexdigest(),
                       ticket_until=(now + timedelta(minutes=10)).isoformat(timespec='milliseconds').replace('+00:00', 'Z'))
        filters.update({'profile->>verified': 'eq.true', 'profile->>must_change_password': 'eq.true',
                        'expires_at': 'gt.' + now.isoformat(), 'select': 'expires_at'})
        update = Request(endpoint + urlencode(filters), method='PATCH',
                         headers={**headers, 'Content-Type': 'application/json', 'Prefer': 'return=representation'},
                         data=json.dumps({'profile': profile}).encode())
        with urlopen(update, timeout=10) as result:
            if not json.load(result):
                return jsonify(error='The invitation changed or expired. Use the latest invitation.'), 410
    except HTTPError as exc:
        app.logger.warning('Staff first-login storage returned HTTP %s', exc.code)
        return jsonify(error=f'Staff invitation storage returned HTTP {exc.code}. Check the Flask database configuration.'), 503
    except (URLError, TimeoutError):
        return jsonify(error='Flask could not reach staff invitation storage. Please try again.'), 503
    response = jsonify(success=True)
    response.set_cookie('staff_setup', ticket, max_age=600, httponly=True, samesite='Strict',
                        secure=app.config['PUBLIC_APP_URL'].startswith('https://'), path='/auth/activate-expert')
    return response


@app.route('/auth/activate-expert', methods=['GET', 'POST'])
def activate_expert():
    if request.method == 'GET':
        if not request.cookies.get('staff_setup'):
            return redirect('/login?staff=1', code=302)
        return render_template('confirm-signup.html', staff=True)
    email = request.form.get('email', '').strip().lower()
    temporary = request.form.get('temporary', '')
    password = request.form.get('password', '')
    if (password != request.form.get('confirm') or password == temporary or
            not 8 <= len(password.encode()) <= 72 or
            not all(re.search(rule, password) for rule in ('[A-Z]', '[a-z]', '[0-9]', r'[^\w\s]|_'))):
        return jsonify(error='Enter matching passwords with uppercase and lowercase letters, a number, and a symbol (8–72 bytes).'), 422
    from staff_activation import ActivationError, finish_staff_activation
    ticket = request.cookies.get('staff_setup', '')
    if not re.fullmatch(r'[A-Za-z0-9_-]{43}', ticket):
        return jsonify(error='Your password-change cookie is missing or expired. Sign in again on this same site with your temporary password.'), 410
    try:
        activated_email = finish_staff_activation(ticket, password)
    except ActivationError as exc:
        return jsonify(error=str(exc)), exc.status
    response = jsonify(success=True, email=activated_email)
    response.delete_cookie('staff_setup', path='/auth/activate-expert')
    return response

_app_started_at = time.time()
CORS(app, resources={
    r"/api/*": {
        "origins": ["chrome-extension://*", "http://localhost:*", "http://127.0.0.1:*"],
        "methods": ["POST", "GET", "OPTIONS"],
        "allow_headers": ["Content-Type", "Authorization"]
    }
})  # Allow cross-origin requests from Chrome Extension and localhost

# Validate delivery settings without preventing the web application from starting.
from smtp_settings import configure_email, VerifiedMail
app.config.update(configure_email(os.environ))
mail = VerifiedMail(app)

# ═══════════════════════════════════════════════════════════════════════════════
#  SUPABASE QUOTA MITIGATION - CACHING INFRASTRUCTURE
# ═══════════════════════════════════════════════════════════════════════════════

# Inboxes are recipient-specific; do not cache read state by role.

# Get PostgreSQL client after app initialization
db = get_db()

# ═══════════════════════════════════════════════════════════════════════════════
#  AI MODEL LOADING
# ═══════════════════════════════════════════════════════════════════════════════
MODEL_PRECISION = os.environ.get('SURIIN_V7_PRECISION', 'fp32').strip().lower()
if MODEL_PRECISION not in {'fp32', 'int8'}:
    raise ValueError('SURIIN_V7_PRECISION must be fp32 or int8')
MODEL_PATH = os.path.join(os.path.dirname(__file__), f'xlmr_v7_seed42_{MODEL_PRECISION}_testing')
nlp_engine = None

# ═══════════════════════════════════════════════════════════════════════════════
#  LOCAL WATCHLIST (SEC / DTI)
# ═══════════════════════════════════════════════════════════════════════════════

_SCAN_TEXT_WS_RE = re.compile(r'\s+')
_SCAN_TEXT_EDGE_QUOTES_RE = re.compile(r'^["\'\u201C\u201D\u2018\u2019]+|["\'\u201C\u201D\u2018\u2019]+$')
def sanitize_scan_text(value: str) -> str:
    if not isinstance(value, str):
        return ''
    text = value.strip()
    text = _SCAN_TEXT_EDGE_QUOTES_RE.sub('', text)
    text = _SCAN_TEXT_WS_RE.sub(' ', text).strip()
    return text

try:
    from lib.scanners.v7_testing_model import V7TestingModel
    nlp_engine = V7TestingModel(MODEL_PATH)
    print(f'[SuriinAI] Loaded {nlp_engine.metadata["model_version"]}')
except Exception as error:
    app.logger.exception('Unable to load v7 model: %s', error)


# ═══════════════════════════════════════════════════════════════════════════════
#  TEMPLATE ROUTES
# ═══════════════════════════════════════════════════════════════════════════════

@app.route('/')
def login_page():
    """Serves the public introduction without requiring an account."""
    if request.args.get('auth_error'):
        return render_template('index.html')
    return render_template('landing.html')


@app.route('/login')
def login():
    """
    Login page for both web app and Chrome extension.
    If extension=true in query params, displays a streamlined login UI.
    After successful Supabase authentication, stores token in extension storage.
    """
    extension_mode = request.args.get('extension') == 'true'
    return render_template('index.html', extension_mode=extension_mode)


@app.route('/user-dashboard')
def user_dashboard():
    """Serves the General User (victim) dashboard."""
    return render_template('user-dashboard.html')


@app.route('/expert-dashboard')
def expert_dashboard():
    """Serves the Expert investigator triage dashboard."""
    return render_template('expert-dashboard.html')


@app.route('/expert-resolved')
def expert_resolved_dashboard():
    """Serves the Expert resolved case history dashboard."""
    return render_template('expert-resolved.html')


@app.route('/expert-analytics')
def expert_analytics():
    """Serves the Expert scam analytics dashboard."""
    return render_template('expert-analytics.html')


@app.route('/expert-settings')
def expert_settings():
    """Serves the Expert account settings and notification preferences page."""
    return render_template('expert-settings.html')


@app.route('/admin-dashboard')
def admin_dashboard():
    """Serves the Admin command center dashboard."""
    return render_template('admin-dashboard.html')


@app.route('/admin-users')
def admin_users_page():
    """Serves the Admin user management dashboard."""
    return render_template('admin-users.html')


@app.route('/admin-analytics')
def admin_analytics():
    """Serves the Admin Threat Analytics dashboard."""
    return render_template('admin-analytics.html')


@app.route('/admin-audit-logs')
def admin_audit_logs():
    """Serves the Admin Audit Logs page."""
    return render_template('admin-audit-logs.html')


@app.route('/admin-intelligence')
def admin_intelligence_page():
    """Serves the Admin Threat Intelligence & Training Data page."""
    return render_template('admin-intelligence.html')


@app.route('/admin-settings')
def admin_settings():
    """Serves the Admin Settings page."""
    return render_template('admin-settings.html')


@app.route('/scam-awareness')
def scam_awareness():
    """Serves the Scam Awareness educational page."""
    return render_template('scam-awareness.html')


@app.route('/settings')
def settings_page():
    """Serves the Account Settings page."""
    return render_template('settings.html')


@app.route('/terms')
def terms_page():
    """Public service terms; does not require authentication."""
    return render_template('terms.html')


@app.route('/privacy')
def privacy_page():
    """Serves the Privacy Policy page."""
    return render_template('privacy.html')


@app.route('/help')
def help_page():
    """Serves the Help & Getting Started guide."""
    return render_template('help.html')


@app.route('/admin/analytics')
def admin_analytics_page():
    """Serves the admin Analytics & Insights page."""
    return render_template('admin-analytics.html')


@app.route('/admin/user-management')
def admin_user_management_page():
    """Serves the admin User Management page."""
    return render_template('admin-user-management.html')

# ═══════════════════════════════════════════════════════════════════════════════
#  AUTHENTICATION DECORATOR
# ═══════════════════════════════════════════════════════════════════════════════

# ═══════════════════════════════════════════════════════════════════════════════
#  API ROUTES
# ═══════════════════════════════════════════════════════════════════════════════

@app.route('/api/health', methods=['GET'])
def api_health():
    uptime_seconds = int(max(0, time.time() - _app_started_at))

    app_version = os.getenv('APP_VERSION', 'dev')
    server_time_utc = datetime.now(timezone.utc).isoformat()
    hostname = socket.gethostname()
    python_version = platform.python_version()

    supabase_admin_ok = False
    try:
        if os.getenv('SUPABASE_URL'):
            _db_check = get_db()
            list(_db_check.table('users').limit(1).all_rows())
            supabase_admin_ok = True
    except Exception:
        supabase_admin_ok = False

    return jsonify({
        'uptime_seconds': uptime_seconds,
        'server_time_utc': server_time_utc,
        'app_version': app_version,
        'hostname': hostname,
        'python_version': python_version,
        'supabase_admin_ok': supabase_admin_ok
    }), 200


@app.route('/api/extension/status', methods=['GET'])
@cross_origin(origins='*')
def api_extension_status():
    return jsonify({'status': 'online'}), 200


@app.route('/api/management-summary', methods=['GET'])
@cross_origin(origins='*')
def get_management_summary():
    """Admin-only operational counts; authentication is enforced before this route."""
    from lib.admin_overview import management_counts
    try:
        reports = [doc.to_dict() for doc in get_db().table('scam_reports').all_rows()]
        return jsonify(success=True, metrics=management_counts(reports),
                       updated_at=datetime.now(timezone.utc).isoformat(), timezone='UTC'), 200
    except Exception:
        app.logger.exception('Management summary unavailable')
        return jsonify(success=False, error='Operational metrics are unavailable.'), 503


def _notify_experts_new_report(report_id, submitter_id, ai_verdict='WARNING'):
    """Creates a broadcast notification for all experts via staff_notifications."""
    try:
        short_uid = '#USR-' + str(submitter_id)[:6].upper()
        verdict_upper = str(ai_verdict or 'WARNING').upper()
        report_type_label = 'Critical' if verdict_upper == 'CRITICAL' else 'Warning'
        # Use staff_notifications with targetRole for broadcast (prevents write-amplification)
        created = db.table('staff_notifications').record(notification_event_id('new-report', report_id)).create_once({
            'targetRole': 'expert',
            'type': 'new_report',
            'message': f"New {report_type_label} report by {short_uid}",
            'report_id': report_id,
            'isRead': False,
            'created_at': datetime.now(timezone.utc).isoformat()
        })
        app.logger.info(f"[Staff Notifications] Broadcast new_report to experts for report {report_id}")
        
        # Trigger email notification
        if created:
            notify_expert_of_new_report(report_id)
    except Exception as e:
        g.audit_notice_failed = True
        app.logger.error('Failed to notify experts')


@app.route('/api/user-role', methods=['GET'])
def get_user_role():
    try:
        uid = (request.args.get('uid') or '').strip()
        if uid and uid != g.user_uid:
            return jsonify({'success': False, 'error': 'UID mismatch'}), 403

        user_doc = db.table('users').record(g.user_uid).get()
        if not user_doc.exists:
            return jsonify({'success': True, 'role': 'user'}), 200

        data = user_doc.to_dict() or {}
        role = str(data.get('role') or 'user').strip().lower()
        if role not in ('user', 'expert', 'admin'):
            role = 'user'

        return jsonify({'success': True, 'role': role}), 200

    except Exception as e:
        app.logger.error(f"[UserRole] Error: {str(e)}")
        return jsonify({'success': False, 'error': str(e)}), 500

@app.route('/api/submit-report', methods=['POST'])
def submit_report():
    """
    Receives a scam-detection report from the Chrome Extension.

    Expected JSON body:
      {
        "text":       str,   — extracted page text
        "risk_score": float, — 0.0 to 1.0
        "heuristics": str,   — human-readable explanation
        "url":        str,   — (optional) source URL
        "user_id":    str    — (optional) Supabase UID of the logged-in user
      }

    Returns:
      { "success": true, "report_id": "<postgres_doc_id>" }
    """
    try:
        data = request.get_json(force=True)

        # ── Validate required fields ──────────────────────────────────────
        text = data.get('text', '').strip()
        if not text:
            return jsonify({'success': False, 'error': 'Missing required field: text'}), 400

        risk_score = data.get('risk_score', 0.0)
        heuristics = data.get('heuristics', '')

        # ── Build the PostgreSQL document ──────────────────────────────────
        report = {
            'text':        text[:5000],        # Cap at 5 000 chars
            'risk_score':  float(risk_score),
            'heuristics':  heuristics,
            'url':         data.get('url', ''),
            'user_id':     g.user_uid,
            'source_identifier': str(data.get('source_identifier') or data.get('sourceIdentifier') or '').strip()[:100] or 'Anonymous',
            'status':      'Unassigned',
            'created_at':  datetime.now(timezone.utc).isoformat(),
        }

        # ── Write to PostgreSQL ────────────────────────────────────────────
        attach_snapshot(report, data)
        doc_ref = db.table('scam_reports').insert(report)
        report_id = doc_ref.id

        _notify_experts_new_report(report_id, g.user_uid)

        return jsonify({'success': True, 'report_id': report_id}), 201

    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


def predict_scam_analysis(text):
    if nlp_engine is None:
        raise RuntimeError('AI model not loaded')
    return nlp_engine.predict(text)


@app.route('/api/scan-conversation', methods=['POST'])
def scan_conversation_target():
    from lib.scanners.conversation import scan_conversation
    try:
        return jsonify(scan_conversation(request.get_json(silent=True), get_db(), nlp_engine, ai_threshold=platform_settings().get('aiConfidenceThreshold'))), 200
    except ValueError as error:
        return jsonify(success=False, error=str(error)), 400
    except (BridgeUnavailableError, RuntimeError):
        return jsonify(success=False, error='Scanning service temporarily unavailable'), 503


@app.route('/api/v1/scan', methods=['POST'])
@app.route('/scan', methods=['POST'])
@app.route('/api/scan-text', methods=['POST'])
def scan_text():
    from lib.scanners.pipeline import RiskPipeline
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get('text'), str):
        return jsonify({'success': False, 'error': 'A text string is required'}), 400
    if len(data['text']) > 50000:
        return jsonify(success=False, error='Select a shorter passage (50,000 characters maximum).'), 400
    text = sanitize_scan_text(data['text'])
    if not text.strip():
        return jsonify({'success': False, 'error': 'No text provided'}), 400
    try:
        result = RiskPipeline(get_db(), predict_scam_analysis, ai_threshold=platform_settings().get('aiConfidenceThreshold')).scan(text)
        # Backend owns the numerical score, risk band and independent warning state.
        level, score = result['risk_level'], result['final_risk_score']
        legacy = result['display_status'].capitalize()
        black_matches = [m for m in result['registry_matches'] if m['type'] == 'BLACKLIST']
        black = bool(black_matches)
        analysis = result['nlp_analysis']
        detail = result['explanation']
        if result['model_warning_message']:
            detail = result['model_warning_message'] + ' ' + detail
        result.update(prediction='Suspicious' if result['model_warning'] else 'Not evaluated' if result['nlp_skipped'] else 'No model warning',
            risk_score=score, threat_level=legacy, overall_status=level, overall_score=score,
            # Retained only for existing report storage, never presented as a probability.
            confidence=score / 100, confidence_kind='risk_score_fraction', score=score, message=detail,
            watchlist={'status': 'MATCHED' if black else 'NO_BLACKLIST_MATCH',
                'matched_company': black_matches[0]['entity_name'] if black else None,
                'detail': result['reason'], 'sec_watchlist_hits': black_matches},
            sec_watchlist_hits=black_matches,
            ai_scan={'status': 'NOT_EVALUATED' if result['nlp_skipped'] else 'SUSPICIOUS' if result['model_warning'] else 'CLEAN',
                'detail': analysis['explanation'] if analysis else 'NLP inference was not needed for this domain result.',
                'warning_message': result['model_warning_message'],
                'trigger_tokens': [item['text'] for item in result['evidence']],
                'scam_type': analysis.get('scam_type') if analysis else None, 'techniques': result['techniques'], 'evidence': result['evidence'],
                'indicators': result['indicators'],
                'model_score': analysis['scam_probability'] if analysis else None,
                'scam_threshold': analysis.get('scam_threshold') if analysis else None,
                'ai_confidence': analysis['scam_probability'] if analysis else None})
        result['breakdown'].update(
            message_tone={'is_flagged': result['model_warning'], 'severity': 'warning' if result['model_warning'] else 'safe',
                          'display_text': result['ai_scan']['detail']},
            gov_records={'is_flagged': black, 'severity': 'warning' if black else 'safe', 'display_text': result['reason']})
        result.update(success=True, scanned_at=datetime.now(timezone.utc).isoformat())
        return jsonify(result), 200
    except TargetTooLongError as error:
        return jsonify(success=False, error=str(error)), 400
    except (BridgeUnavailableError, RuntimeError):
        return jsonify({'success': False, 'error': 'Scanning service temporarily unavailable. Please try again.'}), 503
    except Exception:
        app.logger.exception('Contextual scan failed')
        return jsonify({'success': False, 'error': 'Unable to complete scan'}), 500


@app.route('/api/update-report-status', methods=['POST'])
def update_report_status():
    """
    Notifies the reporter after an assigned Expert has saved a review.
    When status is changed to 'Resolved', automatically:
      1. Creates a Notification document for the user
      2. Sends an email notification to the user's registered email
    """
    try:
        # ── Verify Supabase ID token ──────────────────────────────────────
        auth_header = request.headers.get('Authorization', '')
        if not auth_header.startswith('Bearer '):
            return jsonify({'success': False, 'error': 'Missing or invalid Authorization header'}), 401

        id_token = auth_header.split('Bearer ')[1]
        decoded_token = verify_access_token(id_token)
        uid = decoded_token['uid']

        # ── Check role in PostgreSQL Users collection ──────────────────────
        user_doc = db.table('users').record(uid).get()
        if not user_doc.exists:
            return jsonify({'success': False, 'error': 'User not found'}), 403

        user_data = user_doc.to_dict()
        if user_data.get('role') != 'expert':
            return jsonify({'success': False, 'error': 'Insufficient permissions'}), 403

        # ── Update the report status ──────────────────────────────────────
        data = request.get_json(force=True)
        report_id = data.get('report_id', '').strip()
        new_status = data.get('status', '').strip()
        expert_notes = data.get('expert_notes', '').strip()
        expert_verdict = data.get('expert_verdict', '').strip()
        safety_justification = (data.get('safety_justification') or data.get('safetyJustification') or '').strip()
        remediation_plan = (data.get('remediation_plan') or data.get('remediationPlan') or '').strip()

        if not report_id or not new_status:
            return jsonify({'success': False, 'error': 'Missing report_id or status'}), 400

        allowed_statuses = ['Unassigned', 'Under Investigation', 'Resolved',
                              'Pending', 'Under Review', 'Reviewing', 'Reviewed', 'Dismissed']  # legacy compat
        if new_status not in allowed_statuses:
            return jsonify({
                'success': False,
                'error': f'Invalid status. Allowed: {allowed_statuses}'
            }), 400

        # Reviews are committed by the authenticated database client. Never use
        # the service role to overwrite ownership checks from a stale screen.
        saved = db.table('scam_reports').record(report_id).get()
        saved_report = saved.to_dict() if saved.exists else {}
        if saved_report.get('assigned_to') != uid:
            return jsonify({'success': False, 'error': 'Case is no longer assigned to you'}), 409
        if saved_report.get('status') != new_status or (expert_verdict and saved_report.get('expert_verdict') != expert_verdict):
            return jsonify({'success': False, 'error': 'Save the review before requesting notifications'}), 409
        expert_notes = saved_report.get('expert_notes', '')
        expert_verdict = saved_report.get('expert_verdict', '')

        # ── If Resolved/Reviewed: trigger notification + email ─────
        if new_status in ('Resolved', 'Reviewed'):
            _trigger_resolution_notifications(report_id, uid, expert_notes)
            
            # Report submission/review is not consent to model-training reuse.
            # Training contributions require a separate reviewed workflow.

        return jsonify({'success': True, 'report_id': report_id, 'status': new_status}), 200

    except InvalidTokenError:
        return jsonify({'success': False, 'error': 'Invalid authentication token'}), 401
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/submit-scam-report', methods=['POST'])
def submit_scam_report():
    """
    Receives a scam report from the Chrome Extension (Flows A & B).
    Saves to the Reports collection with consent tracking and priority.

    Expected JSON body:
      {
        "text":         str,   — scanned text (max 5000 chars)
        "url":          str,   — source URL
        "risk_score":   float, — 0.0 to 1.0
        "heuristics":   str,   — AI analysis message
        "report_type":  str,   — 'critical_report' or 'expert_review_request'
        "user_context": str,   — user-provided additional context
        "priority":     str,   — 'High' or 'Normal'
        "user_id":      str,   — Supabase UID
        "user_email":   str    — user's email address
      }
    """
    try:
        data = request.get_json(force=True)

        # ── Validate required fields ──────────────────────────────────────
        text = data.get('text', '').strip()
        if not text:
            return jsonify({'success': False, 'error': 'Missing required field: text'}), 400

        risk_score = data.get('risk_score', 0.0)
        report_type = data.get('report_type', 'critical_report')
        priority = data.get('priority', 'Normal')
        user_id = g.user_uid

        # ── Build the PostgreSQL document ──────────────────────────────────
        report = {
            'text':              text[:5000],
            'url':               data.get('url', ''),
            'risk_score':        float(risk_score),
            'heuristics':        data.get('heuristics', ''),
            'report_type':       report_type,
            'user_context':      data.get('user_context', ''),
            'source_identifier': str(data.get('source_identifier') or data.get('sourceIdentifier') or '').strip()[:100] or 'Anonymous',
            'priority':          priority,
            'user_id':           user_id,
            'user_email':        g.user_email,
            'status':            'Unassigned',
            'consent_given':     True,
            'consent_timestamp': datetime.now(timezone.utc).isoformat(),
            'created_at':        datetime.now(timezone.utc).isoformat(),
            'updated_at':        None,
            'updated_by':        None,
            'expert_notes':      None,
            'safety_justification': None,
            'reviewedBy':        None,
            'reviewedAt':        None,
            'resolvedAt':        None,
        }

        # ── Write to PostgreSQL ────────────────────────────────────────────
        attach_snapshot(report, data)
        doc_ref = db.table('scam_reports').insert(report)
        report_id = doc_ref.id

        _notify_experts_new_report(report_id, user_id)

        app.logger.info(
            f'[ScamReport] New {report_type} from {user_id} | '
            f'priority={priority} | report_id={report_id}'
        )

        return jsonify({'success': True, 'report_id': report_id}), 201

    except Exception as e:
        app.logger.error(f'[ScamReport] Submission error: {str(e)}')
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/push-report', methods=['POST'])
def push_report():
    """
    Primary report ingestion endpoint for the Chrome Extension (Flows A & B).
    Accepts the report payload and writes it to the Reports PostgreSQL collection.

    Expected JSON body:
      {
        "user_id":      str,   — Supabase UID (required)
        "text":         str,   — scanned text (max 5000 chars)
        "url":          str,   — source URL
        "risk_score":   float, — 0.0 to 1.0
        "heuristics":   str,   — AI analysis message
        "report_type":  str,   — 'critical_report' or 'expert_review_request'
        "request_type": str,   — 'evidence' or 'expert_review'
        "user_context": str,   — user-provided additional context
        "priority":     str,   — 'High' or 'Normal'
        "user_email":   str    — user's email address
      }

    Returns:
      { "success": true, "report_id": "<postgres_doc_id>" }
    """
    try:
        data = request.get_json(force=True)

        user_id = (data.get('user_id') or '').strip()
        if not user_id or user_id == 'anonymous':
            return jsonify({
                'success': False,
                'error': 'Valid user_id is required. Please log in to the Suriin AI web app first.'
            }), 401

        now = datetime.now(timezone.utc).isoformat()

        requested_status = (data.get('status') or '').strip()
        is_expert_override = False
        expert_uid = g.user_uid
        expert_email = g.user_email
        if requested_status in ('Resolved', 'Under Investigation', 'Under Review', 'Reviewed', 'Investigating'):
            profile = db.table('users').record(expert_uid).get()
            if not profile.exists or profile.to_dict().get('role') != 'expert':
                return jsonify(success=False, error='Expert access required'), 403
            is_expert_override = True

        _raw_priority = str(data.get('threat_severity') or data.get('priority') or 'Normal').strip()
        _threat_severity = 'HIGH' if _raw_priority in ('High', 'HIGH') else 'MEDIUM'

        _raw_evidence = (data.get('evidence') or data.get('text') or '').strip()
        if len(_raw_evidence)>60000:
            return jsonify(success=False,error='Evidence exceeds 60,000 characters. Submit a smaller selection.'),400

        report = {
            'evidence':          _raw_evidence,
            'url':               data.get('url', ''),
            'risk_score':        float(data.get('risk_score') or 0.0),
            'ai_verdict':        str(data.get('ai_verdict') or data.get('report_type') or 'WARNING').upper(),
            'threat_severity':   _threat_severity,
            'ai_confidence':     float(data.get('ai_confidence') or 0.0),
            'matched_company':   data.get('matched_company') or None,
            'trigger_tokens':    list(data.get('trigger_tokens') or []),
            'user_context':      data.get('user_context', ''),
            'source_identifier': str(data.get('source_identifier') or data.get('sourceIdentifier') or '').strip()[:100] or 'Anonymous',
            'user_id':           user_id,
            'user_email':        expert_email if is_expert_override else g.user_email,
            'status':            requested_status if (is_expert_override and requested_status in ['Resolved', 'Under Investigation', 'Under Review', 'Reviewed', 'Investigating']) else 'Unassigned',
            'consent_given':     True,
            'consent_timestamp': now,
            'created_at':        now,
            'updated_at':        None,
            'updated_by':        None,
            'expert_notes':      None,
            'safety_justification': None,
            'reviewedBy':        None,
            'reviewedAt':        None,
            'resolvedAt':        None,
        }

        # One conversation report, with original message evidence kept separately.
        conversation = data.get('conversation')
        if conversation is not None:
            if not isinstance(conversation, dict) or conversation.get('privacy_version') != 2 or not isinstance(conversation.get('evidence_items'), list):
                return jsonify({'success': False, 'error': 'Invalid conversation evidence'}), 400
            if not isinstance(conversation.get('coverage') or {},dict):
                return jsonify(success=False,error='Invalid scan coverage'),400
            evidence_items = conversation['evidence_items']
            if not evidence_items or len(evidence_items) > 60 or any(
                not isinstance(item, dict) or not isinstance(item.get('text'), str)
                or not re.fullmatch(r'm[1-9][0-9]*', str(item.get('message_id', '')))
                or not (re.fullmatch(r'participant_[1-9][0-9]*', str(item.get('sender_id', ''))) if item.get('direction')=='incoming' else item.get('sender_id')=='outgoing')
                or type(item.get('message_number')) is not int or item['message_number']<1
                or type(item.get('participant_number')) is not int or item['participant_number']<0
                or type(item.get('order')) is not int or item['order']<1
                or not isinstance(item.get('support',[]),list)
                or item.get('direction') not in ('incoming','outgoing') or len(item['text']) > 12000
                for item in evidence_items
            ):
                return jsonify({'success': False, 'error': 'Invalid supporting messages'}), 400
            if len({item['message_id'] for item in evidence_items})!=len(evidence_items):
                return jsonify(success=False,error='Duplicate supporting-message references'),400
            report['report_scope'] = 'conversation'
            report['privacy_version'] = 2
            report['is_group'] = bool(conversation.get('is_group'))
            report['summary'] = str(conversation.get('summary') or '')[:5000]
            report['suspected_category'] = str(conversation.get('suspected_category') or 'Unspecified')[:100]
            report['evidence_items'] = [{key: item[key] for key in ('message_id', 'sender_id', 'message_number', 'participant_number', 'order', 'direction', 'text', 'support') if key in item} for item in evidence_items]
            for original, item in zip(evidence_items, report['evidence_items']):
                # Preserve only a valid timestamp and known channel, never DOM identity data.
                sent_at = original.get('sent_at')
                if isinstance(sent_at, str) and len(sent_at) <= 40:
                    try:
                        recorded = datetime.fromisoformat(sent_at.replace('Z', '+00:00'))
                        if recorded.tzinfo: item['sent_at'] = recorded.isoformat()
                    except ValueError:
                        pass
                channel = original.get('delivery_channel')
                if channel in ('Chat message', 'Facebook Messenger', 'Page comment', 'Advertisement'):
                    item['delivery_channel'] = channel
            for item in report['evidence_items']:
                item['support'] = [{'name': str(s.get('name') or '')[:80], 'text': str(s.get('text') or '')[:12000]} for s in (item.get('support') or []) if isinstance(s, dict)]
            report['scan_coverage'] = {key: value for key, value in (conversation.get('coverage') or {}).items() if key in ('loaded', 'eligible', 'submitted', 'analyzed', 'outgoing', 'unknown', 'omitted', 'failed', 'text_omitted', 'context_used', 'history_used', 'context_count') and isinstance(value, (int, bool))}

        if report['status'] in ('Resolved', 'Reviewed') and is_expert_override:
            remediation_plan = (data.get('remediationPlan') or data.get('remediation_plan') or '').strip()
            remediation_template = (data.get('remediationTemplate') or data.get('remediation_template') or '').strip()
            expert_verdict = (data.get('expert_verdict') or data.get('expertVerdict') or 'Confirmed Threat').strip()
            expert_notes = (data.get('expert_notes') or data.get('expertNotes') or '').strip()

            safety_justification = (data.get('safety_justification') or data.get('safetyJustification') or '').strip()
            if expert_verdict not in ('Confirmed Threat','Verified Safe'):
                return jsonify(success=False,error='Choose Confirmed Threat or Verified Safe'),400
            if expert_verdict=='Verified Safe' and not safety_justification:
                return jsonify(success=False,error='Safety justification is required'),400
            if expert_verdict=='Confirmed Threat' and not remediation_plan:
                return jsonify(success=False,error='Recommended actions are required'),400
            reason = (data.get('verdict_reason') or '').strip()
            if expert_verdict == 'Confirmed Threat' and not reason:
                return jsonify(success=False, error='Expert explanation is required'), 400
            report['verdict_reason'] = safety_justification if expert_verdict == 'Verified Safe' else reason
            report['safety_justification'] = safety_justification if expert_verdict=='Verified Safe' else None
            report['safety_justification_template'] = data.get('safety_justification_template') if expert_verdict=='Verified Safe' else None
            report['expert_category'] = data.get('expert_category') or data.get('expertCategory')
            report['assigned_to'] = expert_uid
            report['expert_verdict'] = expert_verdict
            report['expert_notes'] = expert_notes
            report['remediation_template'] = remediation_template
            report['remediation_plan'] = remediation_plan if expert_verdict=='Confirmed Threat' else None
            report['reviewedBy'] = expert_uid
            report['reviewedByEmail'] = expert_email
            report['reviewedAt'] = now
            report['resolvedAt'] = now
            report['updated_at'] = now
            report['updated_by'] = expert_uid

        if report['status'] in ('Under Investigation', 'Under Review', 'Investigating') and is_expert_override:
            expert_notes = (data.get('expert_notes') or data.get('investigationNotes') or data.get('expertNotes') or '').strip()
            report['expert_notes'] = expert_notes
            report['assigned_to'] = expert_uid
            report['assigned_email'] = expert_email
            report['claimed_at'] = now
            report['claimedAt'] = now
            report['updated_at'] = now
            report['updated_by'] = expert_uid

        attach_snapshot(report, data)
        if data.get('conversation') and not is_expert_override:
            keys = data.get('report_keys')
            if (not isinstance(keys, list) or not 1 <= len(keys) <= 500 or
                    any(not isinstance(k, str) or len(k) != 64 or
                        any(ch not in '0123456789abcdef' for ch in k) for k in keys)):
                return jsonify(success=False, error='Reload the extension and rescan this chat before reporting.'), 400
            if user_id != g.user_uid:
                return jsonify(success=False, error='Report account does not match sign-in.'), 403
            saved = operation({'operation': 'submit_chat_report_once', 'table': 'scam_reports',
                               'keys': keys, 'data': report})
            report_id = saved['id']
            if not saved['created']:
                return jsonify(success=True, report_id=report_id, already_reported=True), 200
        else:
            report_id = db.table('scam_reports').insert(report).id

        if report['status'] in ('Unassigned', 'Pending'):
            _notify_experts_new_report(report_id, user_id, report.get('ai_verdict', 'WARNING'))

        app.logger.info(
            f'[PushReport] ai_verdict={report["ai_verdict"]} from {user_id} | '
            f'severity={_threat_severity} | report_id={report_id}'
        )

        return jsonify({'success': True, 'report_id': report_id, 'status': report['status']}), 200

    except Exception as e:
        app.logger.error(f'[PushReport] Submission error: {str(e)}')
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/push-reports', methods=['POST'])
def push_reports():
    """
    Bulk report ingestion endpoint for the Chrome Extension (Scan Current Chat flow).
    Accepts a structured payload with shared context and an array of per-message items;
    each item is stored as its own PostgreSQL Reports document.

    Expected JSON body:
      {
        "shared": {
          "user_id":           str,   — Supabase UID (required)
          "url":               str,
          "report_type":       str,
          "request_type":      str,
          "user_context":      str,
          "source_identifier": str,
          "priority":          str,
          "user_email":        str,
          "heuristics":        str
        },
        "items": [
          {
            "text":             str,
            "risk_score":       float,
            "ai_status":        str,   — e.g. 'SUSPICIOUS' or 'SAFE'
            "watchlist_matched": bool
          },
          ...
        ]
      }

    Returns:
      { "success": true, "report_ids": ["<id1>", "<id2>", ...] }
    """
    try:
        data = request.get_json(force=True)
        shared = data.get('shared') or {}
        items  = data.get('items') or []

        user_id = (shared.get('user_id') or '').strip()
        if not user_id or user_id == 'anonymous':
            return jsonify({
                'success': False,
                'error': 'Valid user_id is required. Please log in to the Suriin AI web app first.'
            }), 401

        if not items:
            return jsonify({'success': False, 'error': 'items array is empty'}), 400

        now = datetime.now(timezone.utc).isoformat()

        auth_header = request.headers.get('Authorization', '')
        id_token_verified = False
        if auth_header.startswith('Bearer '):
            try:
                id_token = auth_header.split('Bearer ')[1]
                verify_access_token(id_token)
                id_token_verified = True
            except Exception:
                pass

        report_ids = []
        first_report_id = None

        _bulk_raw_priority = str(shared.get('threat_severity') or shared.get('priority') or 'Normal').strip()
        _bulk_threat_severity = 'HIGH' if _bulk_raw_priority in ('High', 'HIGH') else 'MEDIUM'

        # Server-side dedup: keep only the first occurrence of each unique evidence text
        _seen_texts = set()
        _deduped_items = []
        for _item in items:
            _key = ' '.join(str(_item.get('text') or '').split()).lower()
            if _key and _key not in _seen_texts:
                _seen_texts.add(_key)
                _deduped_items.append(_item)
        items = _deduped_items

        for idx, item in enumerate(items):
            item_text = (item.get('text') or '').strip()
            risk_score = float(item.get('risk_score') or 0.0)
            ai_status  = str(item.get('ai_status') or '').upper()

            report = {
                'evidence':          item_text,
                'url':               shared.get('url', ''),
                'risk_score':        risk_score,
                'ai_verdict':        ai_status or str(shared.get('ai_verdict') or 'WARNING').upper(),
                'threat_severity':   _bulk_threat_severity,
                'ai_confidence':     float(item.get('ai_confidence') or 0.0),
                'matched_company':   item.get('matched_company') or None,
                'trigger_tokens':    list(item.get('trigger_tokens') or []),
                'user_context':      shared.get('user_context', ''),
                'source_identifier': str(shared.get('source_identifier') or '').strip()[:100] or 'Anonymous',
                'user_id':           user_id,
                'user_email':        shared.get('user_email', ''),
                'status':            'Unassigned',
                'consent_given':     True,
                'consent_timestamp': now,
                'created_at':        now,
                'updated_at':        None,
                'updated_by':        None,
                'expert_notes':      None,
                'safety_justification': None,
                'reviewedBy':        None,
                'reviewedAt':        None,
                'resolvedAt':        None,
            }

            attach_snapshot(report, item)
            doc_ref = db.table('scam_reports').insert(report)
            report_id = doc_ref.id
            report_ids.append(report_id)
            if idx == 0:
                first_report_id = report_id

        if first_report_id:
            _notify_experts_new_report(first_report_id, user_id, str(shared.get('ai_verdict') or 'WARNING').upper())

        app.logger.info(
            f'[PushReports] {len(report_ids)} reports from {user_id} | '
            f'severity={_bulk_threat_severity} | ids={report_ids}'
        )

        return jsonify({'success': True, 'report_ids': report_ids}), 200

    except Exception as e:
        app.logger.error(f'[PushReports] Bulk submission error: {str(e)}')
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/user-notifications', methods=['GET'])
@app.route('/api/staff-notifications', methods=['GET'])
@app.route('/api/notifications', methods=['GET'])
def user_notifications():
    try:
        role = notification_role()
        if request.path == '/api/staff-notifications' and role not in ('expert', 'admin'):
            return jsonify(success=False, error='Staff access required'), 403
        # Identity and role come from the verified session, never query parameters.
        rows = notification_inbox(db, g.user_uid, role)
        return jsonify(success=True, notifications=rows,
                       unread_count=sum(not row.get('isRead', False) for row in rows))
    except Exception:
        app.logger.exception('Notification inbox unavailable')
        return jsonify(success=False, error='Notifications unavailable. Please retry.'), 503


@app.route('/api/admin/sec-watchlist-debug', methods=['GET'])
def debug_sec_watchlist():
    """
    Debug endpoint to check PostgreSQL collection status
    Requires admin authentication.
    """
    try:
        # Verify Supabase ID token
        auth_header = request.headers.get('Authorization', '')
        if not auth_header.startswith('Bearer '):
            return jsonify({'success': False, 'error': 'Missing or invalid Authorization header'}), 401

        id_token = auth_header.split(' ', 1)[1]
        decoded_token = verify_access_token(id_token)
        uid = decoded_token['uid']

        # Verify user is admin
        user_doc = db.table('users').record(uid).get()
        if not user_doc.exists or user_doc.to_dict().get('role') != 'admin':
            return jsonify({'success': False, 'error': 'Admin access required'}), 403

        # Debug collection info
        watchlist_ref = db.table('blacklist')
        
        # Get collection stats
        all_docs = watchlist_ref.limit(5).rows()
        doc_count = watchlist_ref.count()
        
        # Sample documents
        sample_docs = []
        for i, doc in enumerate(all_docs[:5]):
            data = doc.to_dict()
            sample_docs.append({
                'id': doc.id,
                'company_name': data.get('company_name', 'Missing'),
                'sec_category': data.get('sec_category', 'Missing'),
                'date_added': data.get('date_added', 'Missing'),
                'has_company_name': 'company_name' in data,
                'has_sec_category': 'sec_category' in data,
                'has_date_added': 'date_added' in data
            })
        
        # Check field availability
        company_name_count = sum(1 for doc in all_docs if 'company_name' in doc.to_dict())
        sec_category_count = sum(1 for doc in all_docs if 'sec_category' in doc.to_dict())
        date_added_count = sum(1 for doc in all_docs if 'date_added' in doc.to_dict())
        
        return jsonify({
            'success': True,
            'debug_info': {
                'total_documents': doc_count,
                'field_availability': {
                    'company_name': f'{company_name_count}/{doc_count}',
                    'sec_category': f'{sec_category_count}/{doc_count}',
                    'date_added': f'{date_added_count}/{doc_count}'
                },
                'sample_documents': sample_docs,
                'collection_accessible': True
            }
        }), 200

    except Exception as e:
        app.logger.error(f'[SEC Watchlist Debug] Error: {str(e)}')
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/admin/sec-watchlist', methods=['GET'])
def get_sec_watchlist():
    """
    Returns SEC watchlist entries for admin intelligence page with cursor-based pagination.
    Requires admin authentication.
    
    Query Parameters:
    - limit: Number of documents to return (default: 25, max: 100)
    - cursor: Document ID to start after (for pagination)
    - full: Set to 'true' to get all documents (legacy mode, not recommended)
    """
    try:
        # Verify Supabase ID token
        auth_header = request.headers.get('Authorization', '')
        if not auth_header.startswith('Bearer '):
            app.logger.warning('[SEC Watchlist API] Missing or invalid Authorization header')
            return jsonify({'success': False, 'error': 'Missing or invalid Authorization header'}), 401

        id_token = auth_header.split(' ', 1)[1]
        decoded_token = verify_access_token(id_token)
        uid = decoded_token['uid']
        app.logger.info(f'[SEC Watchlist API] Admin user {uid} requesting SEC watchlist')

        # Verify user is admin
        user_doc = db.table('users').record(uid).get()
        if not user_doc.exists or user_doc.to_dict().get('role') != 'admin':
            app.logger.warning(f'[SEC Watchlist API] Non-admin user {uid} attempted access')
            return jsonify({'success': False, 'error': 'Admin access required'}), 403

        # Parse query parameters
        limit = min(20, max(1, int(request.args.get('limit', 20))))  # Max 100 documents per request
        cursor = request.args.get('cursor', None)
        full_mode = False
        
        app.logger.info(f'[SEC Watchlist API] Request params: limit={limit}, cursor={cursor}, full_mode={full_mode}')

        # Fetch SEC watchlist from PostgreSQL with pagination
        watchlist_ref = db.table('blacklist')
        
        # Build query with pagination - simplified using document ID ordering
        if full_mode:
            # Legacy mode: get all documents (not recommended for large datasets)
            app.logger.warning('[SEC Watchlist API] Using legacy full mode - not recommended for large datasets')
            query = watchlist_ref.sort('__name__', direction='DESCENDING')
        else:
            # Optimized mode: use limit and cursor with document ID ordering
            query = watchlist_ref.sort('__name__', direction='DESCENDING').limit(limit)
            if cursor:
                # Get the document to start after
                cursor_doc = watchlist_ref.record(cursor).get()
                if cursor_doc.exists:
                    query = query.after(cursor_doc)
                    app.logger.info(f'[SEC Watchlist API] Starting after cursor: {cursor}')
                else:
                    app.logger.warning(f'[SEC Watchlist API] Cursor document not found: {cursor}')

        # Execute query
        docs = list(query.all_rows())
        app.logger.info(f'[SEC Watchlist API] Retrieved {len(docs)} documents from PostgreSQL')
        app.logger.info(f'[SEC Watchlist API] Query details: limit={limit}, cursor={cursor}, full_mode={full_mode}')
        app.logger.info(f'[SEC Watchlist API] Using simplified query with document ID ordering')
        
        # Enhanced logging for query verification
        if len(docs) > 0:
            app.logger.info(f'[SEC Watchlist API] SUCCESS: Query returned {len(docs)} documents')
            app.logger.info(f'[SEC Watchlist API] First document ID: {docs[0].id}')
            if len(docs) >= 1:
                sample_data = docs[0].to_dict()
                app.logger.info(f'[SEC Watchlist API] Sample document fields: {list(sample_data.keys())}')
        else:
            app.logger.warning(f'[SEC Watchlist API] WARNING: Query returned 0 documents despite collection having data')

        watchlist = []
        last_doc = None
        
        # Debug: Check if docs is empty
        if len(docs) == 0:
            app.logger.warning('[SEC Watchlist API] No documents retrieved from PostgreSQL!')
            app.logger.warning(f'[SEC Watchlist API] Query: {query}')
            # Try to get collection info
            try:
                all_docs = list(watchlist_ref.all_rows())
                app.logger.info(f'[SEC Watchlist API] Total documents in collection: {len(all_docs)}')
                if len(all_docs) > 0:
                    app.logger.info(f'[SEC Watchlist API] Sample document: {all_docs[0].to_dict()}')
            except Exception as debug_error:
                app.logger.error(f'[SEC Watchlist API] Debug query failed: {debug_error}')
        else:
            app.logger.info(f'[SEC Watchlist API] First document ID: {docs[0].id}')
        
        for doc in docs:
            last_doc = doc
            data = doc.to_dict()
            
            # Log sample data for debugging
            if len(watchlist) < 3:
                app.logger.debug(f'[SEC Watchlist API] Sample doc {doc.id}: {data}')
                app.logger.debug(f'[SEC Watchlist API] Available fields: {list(data.keys())}')
                app.logger.debug(f'[SEC Watchlist API] Category field: {data.get("category", "MISSING")}')
                app.logger.debug(f'[SEC Watchlist API] Date field: {data.get("date_cached", "MISSING")}')
                app.logger.debug(f'[SEC Watchlist API] Company field: {data.get("company_name", "MISSING")}')
            
            watchlist.append({
                'company_name': data.get('company_name', 'Unknown'),
                'category': data.get('category', 'Uncategorized'),
                'date_scraped': data.get('date_cached', ''),
                'source_url': data.get('source_url', '')
            })

        # Build pagination metadata
        has_more = len(docs) == limit and last_doc is not None
        next_cursor = last_doc.id if has_more else None
        
        # Get total count for first page (cached for subsequent requests)
        total_count = None
        if not cursor and not full_mode:
            try:
                # Count documents efficiently (this is still a read operation, but only once per session)
                total_count = watchlist_ref.count()
                app.logger.info(f'[SEC Watchlist API] Total documents in collection: {total_count}')
            except Exception as count_error:
                app.logger.warning(f'[SEC Watchlist API] Could not get total count: {str(count_error)}')

        pagination_info = {
            'hasMore': has_more,
            'nextCursor': next_cursor,
            'totalCount': total_count,
            'pageSize': len(watchlist),
            'isFullMode': full_mode
        }

        app.logger.info(f'[SEC Watchlist API] Returning {len(watchlist)} documents, hasMore={has_more}')

        return jsonify({
            'success': True,
            'watchlist': watchlist,
            'pagination': pagination_info
        }), 200

    except InvalidTokenError as e:
        app.logger.error(f'[SEC Watchlist API] Invalid token: {str(e)}')
        return jsonify({'success': False, 'error': 'Invalid authentication token'}), 401
    except Exception as e:
        app.logger.error(f'[SEC Watchlist API] Error: {str(e)}')
        app.logger.error(f'[SEC Watchlist API] Error traceback: {traceback.format_exc()}')
        return jsonify({'success': False, 'error': str(e)}), 500


@app.route('/api/admin/sec-whitelist', methods=['GET'])
def get_sec_whitelist():
    """Return one cursor-paginated, 20-document SEC whitelist page for admins."""
    try:
        auth_header = request.headers.get('Authorization', '')
        if not auth_header.startswith('Bearer '):
            return jsonify({'success': False, 'error': 'Missing or invalid Authorization header'}), 401

        decoded_token = verify_access_token(auth_header.split(' ', 1)[1])
        user_doc = db.table('users').record(decoded_token['uid']).get()
        if not user_doc.exists or user_doc.to_dict().get('role') != 'admin':
            return jsonify({'success': False, 'error': 'Admin access required'}), 403

        # This endpoint deliberately never permits an unbounded read.
        # The page size is fixed, rather than client-configurable, for quota safety.
        limit = 20
        cursor = request.args.get('cursor')
        whitelist_ref = db.table('whitelist')
        query = whitelist_ref.sort('entity_name').limit(20)
        if cursor:
            cursor_doc = whitelist_ref.record(cursor).get()
            if not cursor_doc.exists:
                return jsonify({'success': False, 'error': 'Invalid pagination cursor'}), 400
            query = query.after(cursor_doc)

        docs = list(query.all_rows())
        whitelist = []
        for doc in docs:
            data = doc.to_dict()
            whitelist.append({
                'entity_name': data.get('entity_name', 'Unknown'),
                'sec_registration_number': data.get('sec_registration_number', ''),
                'official_domain': data.get('official_domain', ''),
                'official_url': data.get('official_url', ''),
                'registry_url': data.get('registry_url', ''),
                'verification_date': data.get('verification_date', ''),
            })

        return jsonify({
            'success': True,
            'whitelist': whitelist,
            'pagination': {
                'pageSize': limit,
                'hasMore': len(docs) == limit,
                'nextCursor': docs[-1].id if len(docs) == limit else None,
            },
        }), 200
    except Exception as e:
        app.logger.error(f'[SEC Whitelist API] Error: {str(e)}')
        return jsonify({'success': False, 'error': 'Unable to load SEC whitelist'}), 500


@app.route('/api/admin/sync-sec-watchlist', methods=['POST'])
def sync_sec_watchlist():
    """Compatibility alias for the real SEC/DTI collector."""
    return start_scrapers()


# ═══════════════════════════════════════════════════════════════════════════════
#  NOTIFICATION HELPERS
# ═══════════════════════════════════════════════════════════════════════════════

def _trigger_resolution_notifications(report_id, expert_uid, expert_notes=''):
    """
    Called when an expert resolves a report. Creates a PostgreSQL Notification
    document and sends an email to the reporting user.
    """
    try:
        # Get the report to find the user
        report_doc = db.table('scam_reports').record(report_id).get()
        if not report_doc.exists:
            app.logger.warning(f'[Notify] Report {report_id} not found for notification.')
            return

        report_data = report_doc.to_dict()
        user_id = report_data.get('user_id', '')
        user_email = report_data.get('user_email', '')

        # If no email on the report, look up the Users collection
        if not user_email and user_id and user_id != 'anonymous':
            user_doc = db.table('users').record(user_id).get()
            if user_doc.exists:
                user_email = user_doc.to_dict().get('email', '')

        # ── Create Notification document ──────────────────────────────────
        if user_id and user_id != 'anonymous':
            notification = {
                'user_id':    user_id,
                'type':       'report_resolved',
                'reportId':   report_id,
                'message':    'Our experts have reviewed your submission. '
                              'Log in to your dashboard to view the final verdict.',
                'isRead':     False,
                'created_at': datetime.now(timezone.utc).isoformat(),
                'sentBy':     expert_uid,
            }
            revision = report_data.get('reviewedAt') or report_data.get('resolvedAt') or ''
            created = db.table('user_notifications').record(notification_event_id('report-resolved', report_id, revision)).create_once(notification)
            app.logger.info(f'[User Notifications] Created notification for user {user_id}')

        # ── Send email ───────────────────────────────────────────────────
        if user_id and user_id != 'anonymous' and created:
            notify_user_of_expert_review(report_id, user_id)

    except Exception as e:
        # Don't let notification failures break the status update
        g.audit_notice_failed = True
        app.logger.error('[Notify] Error sending notifications')


from email_notifications import new_report_emails, review_email


def notify_expert_of_new_report(report_id):
    if app.config.get('MAIL_SUPPRESS_SEND', True):
        return {'sent': 0, 'failed': 0, 'suppressed': True}
    return new_report_emails(db, mail, report_id, app.config['PUBLIC_APP_URL'], app.logger)


def notify_user_of_expert_review(report_id, user_id):
    if app.config.get('MAIL_SUPPRESS_SEND', True):
        return {'sent': 0, 'failed': 0, 'suppressed': True}
    return review_email(db, mail, report_id, user_id, app.config['PUBLIC_APP_URL'], app.logger)

# ═══════════════════════════════════════════════════════════════════════════════
#  USER DATA EXPORT (GDPR/RA 10173 Compliance)
# ═══════════════════════════════════════════════════════════════════════════════

from flask import make_response

# Helper functions for date formatting
def format_date_readable(iso_string):
    """Format ISO timestamp to human-readable: May 28, 2026, 08:50 AM"""
    if not iso_string or iso_string == 'Unknown':
        return 'Unknown'
    try:
        # Handle various ISO formats
        dt_str = str(iso_string).replace('Z', '+00:00')
        dt = datetime.fromisoformat(dt_str)
        return dt.strftime('%b %d, %Y, %I:%M %p')
    except Exception:
        return str(iso_string)

def truncate_url(url, max_len=50):
    """Truncate URL to max length with ellipsis"""
    if not url:
        return 'Unknown'
    url_str = str(url)
    if len(url_str) > max_len:
        return url_str[:max_len] + '...'
    return url_str

def extract_platform(url):
    """Extract platform name from URL (e.g., facebook.com -> Facebook)"""
    if not url:
        return 'Unknown'
    try:
        from urllib.parse import urlparse
        hostname = urlparse(str(url)).hostname.lower()
        if 'facebook' in hostname:
            return 'Facebook'
        if 'twitter' in hostname or 'x.com' in hostname:
            return 'Twitter/X'
        if 'instagram' in hostname:
            return 'Instagram'
        if 'telegram' in hostname:
            return 'Telegram'
        if 'discord' in hostname:
            return 'Discord'
        if 'whatsapp' in hostname:
            return 'WhatsApp'
        if 'youtube' in hostname:
            return 'YouTube'
        if 'tiktok' in hostname:
            return 'TikTok'
        if 'linkedin' in hostname:
            return 'LinkedIn'
        # Remove www. prefix and return root domain
        return hostname.replace('www.', '').split('.')[0].capitalize()
    except Exception:
        return str(url)[:30]

def is_report_resolved_or_reviewed(status):
    """Check if report status indicates expert review is complete"""
    if not status:
        return False
    status_lower = str(status).lower()
    return status_lower in ['resolved', 'reviewed']

@app.route('/api/user/export-data', methods=['GET', 'POST'])
def export_user_data():
    """
    Generate a PDF report of user's personal data and reporting history.
    Compliant with Philippine Data Privacy Act of 2012 (RA 10173).
    """
    # Authenticate user
    auth_header = request.headers.get('Authorization', '')
    if not auth_header.startswith('Bearer '):
        return jsonify({'error': 'Unauthorized - Missing token'}), 401

    token = auth_header.split('Bearer ')[1]
    try:
        decoded = verify_access_token(token)
        user_id = decoded['uid']
        user_email = decoded.get('email', 'Unknown')
    except Exception as e:
        app.logger.error(f"[Export Data] Token verification failed: {e}")
        return jsonify({'error': 'Invalid token'}), 401

    try:
        # Fetch user profile
        user_doc = db.table('users').record(user_id).get()
        user_data = user_doc.to_dict() if user_doc.exists else {}

        # Fetch all reports submitted by user
        reports_query = db.table('scam_reports').filter('user_id', '==', user_id)
        reports = []
        for doc in reports_query.all_rows():
            report_data = doc.to_dict()
            report_data['id'] = doc.id
            reports.append(report_data)

        # Sort reports by created_at (newest first)
        reports.sort(key=lambda x: x.get('created_at', ''), reverse=True)

        from lib.case_pdf import personal_data_pdf
        response = make_response(personal_data_pdf({'id':user_id,'email':user_email}, reports))
        response.headers['Cache-Control'] = 'no-store'
        response.headers['Content-Type'] = 'application/pdf'
        response.headers['Content-Disposition'] = 'inline; filename=SuriinAI_UserData_Export.pdf'
        return response

    except Exception as e:
        app.logger.error(f"[Export Data] Error generating export: {e}")
        return jsonify({'error': 'Failed to generate data export'}), 500

# ═══════════════════════════════════════════════════════════════════════════════
#  USER ACCOUNT DELETION (RA 10173 Compliant)
# ═══════════════════════════════════════════════════════════════════════════════

@app.route('/api/user/delete-account', methods=['POST'])
def delete_user_account():
    """
    Securely delete user account and anonymize their reports per RA 10173.
    
    Steps:
    1. Verify Supabase Auth token
    2. Anonymize all Reports where user_id matches (set to 'deleted_user', email to 'anonymous')
    3. Delete user profile from PostgreSQL 'Users' collection
    4. Delete user from Supabase Auth
    5. Return success response
    
    Preserves: scanned_text/evidence, status, platform, expert_verdict for incident review
    """
    # Authenticate user
    auth_header = request.headers.get('Authorization', '')
    if not auth_header.startswith('Bearer '):
        return jsonify({'error': 'Unauthorized - Missing token'}), 401

    token = auth_header.split('Bearer ')[1]
    try:
        decoded = verify_access_token(token)
        user_id = decoded['uid']
        user_email = decoded.get('email', '')
    except Exception as e:
        app.logger.error(f"[Delete Account] Token verification failed: {e}")
        return jsonify({'error': 'Invalid token'}), 401

    try:
        app.logger.info(f"[Delete Account] Starting deletion process for user: {user_id}")
        
        # Step 1: Anonymize all reports submitted by this user
        # Query Reports collection for documents with matching user_id
        reports_query = db.table('scam_reports').filter('user_id', '==', user_id).all_rows()
        anonymized_count = 0
        
        for report_doc in reports_query:
            try:
                report_ref = db.table('scam_reports').record(report_doc.id)
                # Anonymize personal data while preserving threat intelligence
                report_ref.update({
                    'user_id': None,
                    'user_email': 'anonymous',
                    # Preserve: evidence/scanned_text, status, platform (url), expert_verdict
                    # Preserve: risk_score, heuristics, ai_verdict for incident review
                    'anonymized_at': datetime.now(timezone.utc).isoformat(),
                    'anonymization_reason': 'user_account_deletion'
                })
                anonymized_count += 1
                app.logger.info(f"[Delete Account] Anonymized report {report_doc.id}")
            except Exception as report_error:
                app.logger.error(f"[Delete Account] Failed to anonymize report {report_doc.id}: {report_error}")
                # Continue with other reports, don't stop the process
        
        app.logger.info(f"[Delete Account] Anonymized {anonymized_count} reports")
        
        # Auth deletion cascades profile removal only after Auth confirms success.

        # Step 3: Delete user from Supabase Auth
        try:
            delete_auth_user(user_id)
            app.logger.info(f"[Delete Account] Deleted user from Supabase Auth: {user_id}")
        except Exception as auth_error:
            app.logger.error(f"[Delete Account] Failed to delete Supabase Auth user: {auth_error}")
            return jsonify({
                'error': 'Account partially deleted. Please contact support to complete deletion.',
                'anonymized_reports': anonymized_count
            }), 500
        
        # Success response
        return jsonify({
            'success': True,
            'message': 'Account deleted and data anonymized successfully',
            'anonymized_reports': anonymized_count
        }), 200
        
    except Exception as e:
        app.logger.error(f"[Delete Account] Unexpected error: {e}")
        return jsonify({'error': 'Failed to delete account. Please try again or contact support.'}), 500

# ═══════════════════════════════════════════════════════════════════════════════
#  USER EVIDENCE PDF (ReportLab Backend)
# ═══════════════════════════════════════════════════════════════════════════════

@app.route('/api/report/evidence-pdf')
def generate_evidence_pdf():
    """
    Generate a professional forensic evidence report PDF using ReportLab.
    Returns PDF as inline response for preview.
    Query param: report_id (required)
    """
    # Authenticate user
    auth_header = request.headers.get('Authorization', '')
    if not auth_header.startswith('Bearer '):
        return jsonify({'error': 'Unauthorized - Missing token'}), 401

    token = auth_header.split('Bearer ')[1]
    try:
        decoded = verify_access_token(token)
        user_id = decoded['uid']
    except Exception as e:
        app.logger.error(f"[Evidence PDF] Token verification failed: {e}")
        return jsonify({'error': 'Invalid token'}), 401

    # Get report ID from query params
    report_id = request.args.get('report_id')
    if not report_id:
        return jsonify({'error': 'Missing report_id parameter'}), 400

    try:
        # Fetch report
        report_doc = db.table('scam_reports').record(report_id).get()
        if not report_doc.exists:
            return jsonify({'error': 'Report not found'}), 404

        report = report_doc.to_dict()
        report['id'] = report_id

        profile = get_db().table('users').record(user_id).get()
        role = (profile.to_dict() or {}).get('role') if profile.exists else None
        if report.get('user_id') != user_id and role not in ('expert', 'admin'):
            return jsonify({'error': 'Access denied - not your report'}), 403

        # Only allow PDF for Resolved/Reviewed status
        status = report.get('status', 'Pending')
        status_lower = str(status).lower()
        if role not in ('expert','admin') and status_lower not in ['resolved', 'reviewed', 'dismissed', 'confirmed']:
            return jsonify({'error': 'PDF available after the review is closed'}), 403

        from lib.case_pdf import case_pdf
        response = make_response(case_pdf(report))
        response.headers['Content-Type'] = 'application/pdf'
        safe_ref = re.sub(r'[^a-zA-Z0-9_-]', '', report_id)[-6:].upper()
        response.headers['Content-Disposition'] = f'inline; filename="Suriin_Report_{safe_ref}.pdf"'
        response.headers['Cache-Control'] = 'no-store'
        return response

    except Exception as e:
        app.logger.exception('Evidence PDF generation failed')
        return jsonify({'error': 'Failed to generate evidence PDF'}), 500


@app.route('/api/admin/executive-report-test', methods=['GET'])
def test_executive_report_data():
    """Test endpoint to check data fetching without PDF generation"""
    try:
        # Get period parameter
        period = request.args.get('period', 'daily')
        if period not in ['daily', 'weekly', 'monthly']:
            period = 'daily'

        # Calculate cutoff date
        now = datetime.utcnow()
        if period == 'daily':
            cutoff = now - timedelta(days=1)
        elif period == 'weekly':
            cutoff = now - timedelta(days=7)
        else:  # monthly
            cutoff = now - timedelta(days=30)

        cutoff_ms = int(cutoff.timestamp() * 1000)

        # Fetch data
        reports_ref = db.table('scam_reports')
        all_reports = [r.to_dict() | {'id': r.id} for r in reports_ref.all_rows()]
        
        users_ref = db.table('users')
        all_users = [u.to_dict() | {'id': u.id} for u in users_ref.all_rows()]
        expert_users = [u for u in all_users if u.get('role') in ['expert', 'Expert']]

        return jsonify({
            'success': True,
            'data': {
                'reports_count': len(all_reports),
                'users_count': len(all_users),
                'experts_count': len(expert_users),
                'period': period,
                'cutoff_ms': cutoff_ms
            }
        })
    except Exception as e:
        app.logger.error(f"[TestExecutiveReport] Error: {e}")
        return jsonify({'error': str(e)}), 500


@app.route('/api/admin/executive-report', methods=['GET'])
def generate_executive_report():
    """
    Generates a comprehensive Executive Security Report PDF.
    
    Query param:
      - period: 'daily' | 'weekly' | 'monthly'
    
    Returns PDF as blob for preview.
    """
    # Authenticate admin
    auth_header = request.headers.get('Authorization', '')
    if not auth_header.startswith('Bearer '):
        return jsonify({'error': 'Unauthorized - Missing token'}), 401

    token = auth_header.split('Bearer ')[1]
    try:
        decoded = verify_access_token(token)
        user_id = decoded['uid']
        # Verify admin role
        user_doc = db.table('users').record(user_id).get()
        if not user_doc.exists:
            return jsonify({'error': 'User not found'}), 404
        user_data = user_doc.to_dict()
        if user_data.get('role') not in ['admin', 'Admin']:
            return jsonify({'error': 'Unauthorized - Admin access required'}), 403
    except Exception as e:
        app.logger.error(f"[ExecutiveReport] Token verification failed: {e}")
        return jsonify({'error': 'Invalid token'}), 401

    period=request.args.get('period','daily')
    if period not in ('daily','weekly','monthly'):
        return jsonify(error='Choose daily, weekly, or monthly'),400
    try:
        from lib.admin_pdf import executive_pdf
        reports=[row.to_dict() | {'id':row.id} for row in get_db().table('scam_reports').all_rows()]
        response=make_response(executive_pdf(reports,period))
        response.headers['Content-Type']='application/pdf'
        response.headers['Content-Disposition']=f'inline; filename="Suriin_Admin_{period}.pdf"'
        response.headers['Cache-Control']='no-store'
        return response
    except Exception:
        app.logger.exception('Admin PDF generation failed')
        return jsonify(error='Could not generate admin report'),500


# ── Cache Metrics API ─────────────────────────────────────────────────────────────

@app.route('/api/admin/cache-metrics', methods=['GET'])
def get_cache_metrics_endpoint():
    """Return cache performance metrics for monitoring optimization effectiveness."""
    try:
        metrics = get_cache_metrics()
        return jsonify({
            'success': True,
            'metrics': metrics,
            'timestamp': datetime.now(timezone.utc).isoformat()
        })
    except Exception as e:
        app.logger.error(f"[CacheMetrics] Error retrieving metrics: {e}")
        return jsonify({'error': f'Failed to retrieve metrics: {str(e)}'}), 500

@app.route('/api/admin/cache-metrics/reset', methods=['POST'])
def reset_cache_metrics_endpoint():
    """Reset cache performance metrics."""
    try:
        reset_cache_metrics()
        return jsonify({
            'success': True,
            'message': 'Cache metrics reset successfully',
            'timestamp': datetime.now(timezone.utc).isoformat()
        })
    except Exception as e:
        app.logger.error(f"[CacheMetrics] Error resetting metrics: {e}")
        return jsonify({'error': f'Failed to reset metrics: {str(e)}'}), 500


# ═══════════════════════════════════════════════════════════════════════════════
#  ENTRY POINT
# ═══════════════════════════════════════════════════════════════════════════════

if __name__ == '__main__':
    from bridge_runtime import ensure_bridge_running
    ensure_bridge_running()
    port = int(os.getenv('PORT', 5000))
    app.run(debug=os.getenv('FLASK_DEBUG', 'false').lower() in ('true', '1'),
            host=os.getenv('FLASK_HOST', '127.0.0.1'), port=port)
elif os.getenv('FLASK_RUN_FROM_CLI') == 'true':
    # `flask --app ... run` imports this module rather than executing __main__.
    # Start the same private dependency used by start-suriin.cmd.
    from bridge_runtime import ensure_bridge_running
    ensure_bridge_running()
