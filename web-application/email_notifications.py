"""Preference-aware email rendering. Never include private investigator notes."""
from html import escape
import re
from urllib.parse import urlencode, urlsplit
from flask_mail import Message


def opted_in(profile, key):
    stored_key = f'preferences.{key}'
    if stored_key in profile:
        return profile[stored_key] is True
    prefs = profile.get('preferences')
    prefs = prefs if isinstance(prefs, dict) else {}
    if key in prefs:
        return prefs[key] is True  # Explicit canonical opt-out beats legacy opt-in.
    return key == 'email_expert_reviews' and profile.get('notifExpertReview') is True


def recipient(profile, role, preference):
    email = profile.get('email')
    return (profile.get('role', 'user') == role and profile.get('suspended') is not True
            and opted_in(profile, preference) and isinstance(email, str)
            and re.fullmatch(r'[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+', email.strip()) is not None
            and not any(c in email for c in '\r\n'))


def report_link(base_url, path, report_id):
    parsed = urlsplit(base_url)
    if parsed.scheme not in ('http', 'https') or not parsed.netloc or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError('PUBLIC_APP_URL must be a trusted absolute http(s) URL')
    return base_url.rstrip('/') + path + '?' + urlencode({'report_id': report_id})


def message(subject, email, heading, paragraphs, link):
    msg = Message(subject, recipients=[email.strip()])
    msg.body = heading + '\n\n' + '\n\n'.join(paragraphs) + '\n\nView report: ' + link
    content = ''.join('<p style="white-space:pre-wrap">' + escape(str(p)) + '</p>' for p in paragraphs)
    msg.html = ('<div style="font:16px/1.6 Arial,sans-serif;max-width:600px;margin:auto;padding:24px;'
                'background:#fff;color:#211d35"><h1>Suriin AI</h1><h2>' + escape(heading) + '</h2>'
                + content + '<p><a href="' + escape(link, quote=True) + '">View report on your dashboard</a></p></div>')
    return msg


def new_report_emails(store, mail, report_id, base_url, logger):
    report = store.table('scam_reports').record(report_id).get()
    result = {'sent': 0, 'failed': 0}
    if not report.exists or report.to_dict().get('is_demo'):
        return result
    # A queue alert is not an assignment; do not imply an expert owns this case.
    link = report_link(base_url, '/expert-dashboard', report_id)
    for doc in store.table('users').filter('role', '==', 'expert').all_rows():
        profile = doc.to_dict()
        if not recipient(profile, 'expert', 'email_new_assignments'):
            continue
        try:
            mail.send(message('Suriin AI — New Report Requires Review', profile['email'],
                'New report in the review queue',
                [f'Report ID: {report_id}', 'A new report is available for review. Open the queue to inspect the evidence and claim it.'], link))
            result['sent'] += 1
        except Exception:
            result['failed'] += 1
            logger.exception('[Email] New-report delivery failed for recipient %s', doc.id)
    return result


def review_email(store, mail, report_id, user_id, base_url, logger):
    result = {'sent': 0, 'failed': 0}
    report = store.table('scam_reports').record(report_id).get()
    user = store.table('users').record(user_id).get()
    if not report.exists or not user.exists:
        return result
    data, profile = report.to_dict(), user.to_dict()
    if (data.get('is_demo') or data.get('user_id') != user_id
            or data.get('status') not in ('Resolved', 'Reviewed')
            or not recipient(profile, 'user', 'email_expert_reviews')):
        return result
    verdict = str(data.get('expert_verdict') or 'Review completed')
    safe = verdict.casefold() in ('safe', 'verified safe', 'false positive')
    advice = (data.get('safety_justification') or data.get('safetyJustification') or data.get('verdict_reason')) if safe else (data.get('remediation_plan') or data.get('remediationPlan'))
    label = 'Safety justification' if safe else 'Recommended actions'
    link = report_link(base_url, '/user-dashboard', report_id)
    paragraphs = [f'Report ID: {report_id}', f'Final verdict: {verdict}']
    if not safe and data.get('verdict_reason'):
        paragraphs.append('Expert explanation: ' + str(data['verdict_reason']))
    paragraphs.append(f'{label}: {advice or "View the review on your dashboard."}')
    try:
        mail.send(message('Suriin AI — Your Report Has Been Reviewed', profile['email'], 'Report reviewed',
            paragraphs, link))
        result['sent'] = 1
    except Exception:
        result['failed'] = 1
        logger.exception('[Email] Review delivery failed for recipient %s', user_id)
    return result
