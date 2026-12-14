"""Request outcomes only. Committed record changes belong to PostgreSQL."""
from flask import current_app, g, request
import supabase_store

EVENTS = {
    'scan_text': ('TEXT_SCAN', 'scanner'),
    'scan_conversation_target': ('CONVERSATION_SCAN', 'scanner'),
    'provision_expert': ('STAFF_INVITATION', 'accounts'),
    'export_user_data': ('DATA_EXPORT', 'privacy'),
    'generate_evidence_pdf': ('EVIDENCE_EXPORT', 'report'),
    'generate_executive_report': ('EXECUTIVE_EXPORT', 'analytics'),
    'reset_cache_metrics_endpoint': ('CACHE_RESET', 'system'),
    'sync_sec_watchlist': ('WATCHLIST_SYNC', 'intelligence'),
    'submit_report': ('REPORT_SUBMISSION', 'report'),
    'submit_scam_report': ('REPORT_SUBMISSION', 'report'),
    'push_report': ('REPORT_SUBMISSION', 'report'),
    'push_reports': ('BULK_SUBMISSION', 'report'),
    'update_report_status': ('REVIEW_NOTIFICATION', 'report'),
    'delete_user_account': ('ACCOUNT_DELETION', 'accounts'),
}
FAILURE_ONLY = {'REPORT_SUBMISSION', 'BULK_SUBMISSION', 'ACCOUNT_DELETION', 'REVIEW_NOTIFICATION'}


def audit_response(response):
    if request.method == 'OPTIONS' or request.endpoint not in EVENTS:
        return response
    action, module = EVENTS[request.endpoint]
    try:
        body = response.get_json(silent=True) if response.is_json else None
        failed = response.status_code >= 400 or (isinstance(body, dict) and body.get('success') is False)
        if getattr(g, 'audit_notice_failed', False):
            failed, action, module = True, 'REPORT_NOTIFICATION', 'notifications'
        if not failed and action in FAILURE_ONLY:
            return response
        actor = getattr(g, 'user_uid', None)
        if module == 'scanner' and not actor:
            header = request.headers.get('Authorization', '')
            if header.startswith('Bearer '):
                try:
                    actor = supabase_store.verify_access_token(header[7:])['uid']
                except supabase_store.InvalidTokenError:
                    pass
        if not actor and module != 'scanner':
            return response
        if action == 'STAFF_INVITATION':
            payload = request.get_json(silent=True) or {}
            if isinstance(payload, dict) and payload.get('role', 'expert') in ('admin', 'expert'):
                action = payload.get('role', 'expert').upper() + '_INVITATION'
        outcome = 'denied' if response.status_code in (401, 403) else 'failed' if failed else 'success'
        supabase_store.operation(dict(operation='audit_request', actor=actor, action=action,
                                      module=module, outcome=outcome))
    except Exception:
        # A second failure must never expose request content or retry a completed mutation.
        current_app.logger.warning('Audit service unavailable for %s', action)
    return response
