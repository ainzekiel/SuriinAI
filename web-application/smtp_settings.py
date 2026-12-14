"""Shared configuration and verified TLS transport for application email."""
import ipaddress
import re
import smtplib
import ssl
from urllib.parse import urlsplit

from flask import current_app
from flask_mail import Mail, Connection


def configure_email(env):
    errors = []
    def value(key): return str(env.get(key) or '').strip()
    def boolean(key, default):
        raw = value(key).lower()
        if not raw: return default
        if raw not in ('true', 'false'):
            errors.append(f'{key} must be true or false.')
            return default
        return raw == 'true'
    host, user, password = value('SMTP_HOST'), value('SMTP_USER'), env.get('SMTP_PASSWORD') or ''
    for key, val in [('SMTP_HOST', host), ('SMTP_USER', user), ('SMTP_PASSWORD', password)]:
        if not val or val.startswith('YOUR_') or (val.startswith('<') and val.endswith('>')):
            errors.append(f'{key} is missing or still a placeholder.')
    if host and (any(c.isspace() for c in host) or '://' in host):
        errors.append('SMTP_HOST must be a hostname without a URL scheme or whitespace.')
    try:
        port = int(value('SMTP_PORT') or '587')
        if not 1 <= port <= 65535: raise ValueError()
    except ValueError:
        port = 587; errors.append('SMTP_PORT must be a valid TCP port.')
    use_ssl = boolean('SMTP_USE_SSL', port == 465)
    use_tls = boolean('SMTP_USE_TLS', not use_ssl)
    if use_ssl == use_tls:
        errors.append('Enable exactly one of SMTP_USE_TLS (STARTTLS) or SMTP_USE_SSL (implicit TLS).')
    if port == 465 and not use_ssl: errors.append('Port 465 requires SMTP_USE_SSL=true and SMTP_USE_TLS=false.')
    if port == 587 and not use_tls: errors.append('Port 587 requires SMTP_USE_TLS=true and SMTP_USE_SSL=false.')
    sender = value('SMTP_FROM_EMAIL') or user
    if not re.fullmatch(r'[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+', sender):
        errors.append('SMTP_FROM_EMAIL (or SMTP_USER) must be a sender email address authorized by your provider.')
    name = value('SMTP_FROM_NAME') or 'Suriin AI'
    if '\r' in name or '\n' in name: errors.append('SMTP_FROM_NAME cannot contain newlines.')
    base = value('PUBLIC_APP_URL')
    try:
        parsed = urlsplit(base)
        hostname = parsed.hostname or ''
        local = hostname == 'localhost' or hostname.endswith(('.localhost', '.local'))
        try: local = local or not ipaddress.ip_address(hostname).is_global
        except ValueError: pass
        parsed.port  # Reject malformed port values before building report links.
        if parsed.scheme != 'https' or not hostname or parsed.path not in ('', '/') or 'YOUR_' in base.upper() or '<' in base or parsed.username or parsed.password or parsed.query or parsed.fragment or local:
            raise ValueError()
    except ValueError:
        # Local verification links work when the recipient opens them on the server PC.
        loopback_test = boolean('ALLOW_LOCAL_EMAIL_LINKS', False) and base.rstrip('/') in {
            'http://127.0.0.1:5000', 'http://localhost:5000'
        }
        if not loopback_test:
            errors.append('Set PUBLIC_APP_URL to a public HTTPS address, or enable ALLOW_LOCAL_EMAIL_LINKS for a same-PC test on port 5000.')
    return {
        'MAIL_SERVER':host, 'MAIL_PORT':port, 'MAIL_USERNAME':user, 'MAIL_PASSWORD':password,
        'MAIL_USE_TLS':use_tls, 'MAIL_USE_SSL':use_ssl, 'MAIL_DEFAULT_SENDER':(name,sender),
        'MAIL_DEBUG':False, 'MAIL_SUPPRESS_SEND':boolean('MAIL_SUPPRESS_SEND', True),
        'PUBLIC_APP_URL':base or 'http://127.0.0.1:5000',
        'SMTP_CONFIGURATION_ERRORS':errors,
    }


def open_smtp(config):
    """Connect, verify certificate, authenticate. Never submit an email here."""
    if config['SMTP_CONFIGURATION_ERRORS']:
        raise RuntimeError('Email configuration incomplete: ' + ' '.join(config['SMTP_CONFIGURATION_ERRORS']))
    context = ssl.create_default_context()
    if config['MAIL_USE_SSL']:
        host = smtplib.SMTP_SSL(config['MAIL_SERVER'], config['MAIL_PORT'], timeout=15, context=context)
    else:
        host = smtplib.SMTP(config['MAIL_SERVER'], config['MAIL_PORT'], timeout=15)
    try:
        host.ehlo()
        if config['MAIL_USE_TLS']:
            host.starttls(context=context)
            host.ehlo()
        host.login(config['MAIL_USERNAME'], config['MAIL_PASSWORD'])
        return host
    except Exception:
        host.close()
        raise


class VerifiedConnection(Connection):
    def configure_host(self):
        return open_smtp(current_app.config)


class VerifiedMail(Mail):
    def connect(self):
        app = getattr(self, 'app', None) or current_app
        return VerifiedConnection(app.extensions['mail'])
