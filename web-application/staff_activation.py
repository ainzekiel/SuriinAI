"""Complete a verified staff invitation using the server's Supabase credentials."""
import hashlib
import json
import os
from datetime import datetime, timezone
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


class ActivationError(Exception):
    def __init__(self, message, status):
        super().__init__(message)
        self.status = status


def finish_staff_activation(ticket, password):
    provider = os.getenv('SUPABASE_URL', '').rstrip('/')
    key = os.getenv('SUPABASE_SERVICE_ROLE_KEY')
    if not provider or not key:
        raise ActivationError('Staff activation is missing its server-side Supabase configuration.', 503)

    def call(method, path, *, filters=None, payload=None):
        url = provider + path
        if filters:
            url += '?' + urlencode(filters)
        headers = {'apikey': key, 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json',
                   'Prefer': 'return=representation'}
        body = None if payload is None else json.dumps(payload).encode()
        try:
            with urlopen(Request(url, data=body, headers=headers, method=method), timeout=15) as response:
                raw = response.read()
                return json.loads(raw) if raw else None
        except HTTPError as exc:
            try:
                detail = json.loads(exc.read())
            except ValueError:
                detail = {}
            code = detail.get('error_code') or detail.get('code')
            if code == 'weak_password':
                raise ActivationError('Supabase rejected this password under its password policy. Choose a longer, uncommon password.', 422) from None
            if code in ('email_exists', 'user_already_exists'):
                raise ActivationError('An account already uses this email. Sign in or ask your administrator to check the existing account.', 409) from None
            raise ActivationError(f'Staff activation could not complete the {method} request to {path.split("?")[0]} (HTTP {exc.code}). Ask the administrator to check the Supabase logs.', 503) from None
        except (TimeoutError, URLError):
            raise ActivationError('Supabase could not be reached during activation. Please retry.', 503) from None

    now = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    digest = hashlib.sha256(ticket.encode()).hexdigest()
    invites = '/rest/v1/expert_invitations'
    filters = {'profile->>ticket_hash': 'eq.' + digest, 'profile->>ticket_until': 'gt.' + now,
               'profile->>verified': 'eq.true', 'profile->>must_change_password': 'eq.true',
               'expires_at': 'gt.' + now}
    rows = call('GET', invites, filters={**filters, 'select': 'email,profile,credential_hash'})
    if len(rows) != 1:
        raise ActivationError('Your password-change session expired or was replaced. Sign in again with the latest temporary password.', 410)
    row = rows[0]
    if hashlib.sha256(password.encode()).hexdigest() == row['credential_hash']:
        raise ActivationError('Choose a password different from your temporary password.', 422)
    profile = row['profile']
    if profile.get('role') not in ('expert', 'admin'):
        raise ActivationError('This invitation is missing a valid staff role. Ask your administrator for a new invitation.', 409)
    email = row['email']
    name = ' '.join([profile.get('firstName', ''), profile.get('lastName', '')]).strip()
    # Bind retries to the exact invitation. Only the service role can set app_metadata.
    marker = hashlib.sha256(('staff:' + row['credential_hash']).encode()).hexdigest()
    users = '/rest/v1/users'
    claim = call('PATCH', invites, filters={**filters, 'select': 'email'}, payload={
        'profile': {**profile, 'ticket_hash': None, 'ticket_until': None}})
    if not claim:
        raise ActivationError('Your password-change session was replaced. Sign in again.', 410)
    existing = call('GET', users, filters={'email': 'eq.' + email, 'select': 'id,role'})
    if existing:
        uid = existing[0]['id']
        identity = call('GET', '/auth/v1/admin/users/' + uid)
        if identity.get('app_metadata', {}).get('staff_invitation') != marker:
            raise ActivationError('An account already uses this email. Ask your administrator to review it.', 409)
        if existing[0]['role'] in ('admin', 'expert'):
            raise ActivationError('This account is already active. Sign in with your permanent password.', 409)
        call('PUT', '/auth/v1/admin/users/' + uid, payload={'password': password})
    else:
        identity = call('POST', '/auth/v1/admin/users', payload={
            'email': email, 'email_confirm': True, 'password': password,
            'app_metadata': {'staff_invitation': marker}, 'user_metadata': {'displayName': name}})
        uid = identity['id']
    updated = call('PATCH', users, filters={'id': 'eq.' + uid, 'select': 'id'}, payload={
        'role': profile['role'], 'name': name, 'data': {
            'firstName': profile.get('firstName', ''), 'lastName': profile.get('lastName', ''),
            'phone': profile.get('phone', ''), 'must_change_password': False, 'createdAt': now}})
    if not updated:
        raise ActivationError('The account profile is missing. Ask the administrator to check the Supabase user-profile trigger.', 503)
    call('DELETE', invites, filters={'credential_hash': 'eq.' + row['credential_hash']})
    return email
