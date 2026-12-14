"""Role-scoped inboxes and per-recipient broadcast acknowledgements.

Read receipts use existing owner-protected user_notifications rows; no schema
change is needed and no shared staff broadcast is mutated by a reader.
"""
from datetime import datetime, timezone
from hashlib import sha256

RECEIPT_TYPE = 'staff_read_receipt'


def receipt_id(uid, notification_id):
    return 'staff-read-' + sha256(f'{uid}:{notification_id}'.encode()).hexdigest()


def event_id(kind, report_id, revision=''):
    return kind + '-' + sha256(f'{report_id}:{revision}'.encode()).hexdigest()


def inbox(store, uid, role):
    personal = [dict(row.to_dict(), id=row.id) for row in store.table('user_notifications').filter('user_id', '==', uid).all_rows()]
    if role in ('expert', 'admin'):
        receipts = {row['id'] for row in personal if row.get('type') == RECEIPT_TYPE and row.get('isRead', True)}
        query = store.table('staff_notifications')
        # Admins oversee the expert queue as well as admin-targeted events.
        if role == 'expert':
            query = query.filter('targetRole', '==', 'expert')
        rows = [row for row in personal if row.get('type') == 'account_activity']
        for row in query.all_rows():
            data = dict(row.to_dict(), id=row.id)
            if data.get('targetRole') not in (('expert', 'admin') if role == 'admin' else ('expert',)):
                continue
            data['isRead'] = receipt_id(uid, row.id) in receipts
            rows.append(data)
    else:
        rows = [row for row in personal if row.get('type') != RECEIPT_TYPE]
    rows.sort(key=lambda row: (row.get('created_at') or '', row['id']), reverse=True)
    return rows


def mark_read(store, uid, role, notification_id, read=True):
    staff = role in ('expert', 'admin')
    if staff:
        personal = store.table('user_notifications').record(notification_id)
        notice = personal.get()
        if notice.exists and notice.to_dict().get('type') == 'account_activity' and notice.to_dict().get('user_id') == uid:
            personal.update({'isRead': read})
            return
    record = store.table('staff_notifications' if staff else 'user_notifications').record(notification_id)
    row = record.get()
    if not row.exists:
        raise LookupError('Notification not found')
    data = row.to_dict()
    if staff:
        allowed = ('expert', 'admin') if role == 'admin' else ('expert',)
        if data.get('targetRole') not in allowed:
            raise PermissionError('Forbidden')
        store.table('user_notifications').record(receipt_id(uid, notification_id)).upsert({
            'user_id': uid, 'type': RECEIPT_TYPE, 'message': '', 'isRead': read,
            'notification_id': notification_id, 'created_at': datetime.now(timezone.utc).isoformat()
        })
    else:
        if data.get('user_id') != uid or data.get('type') == RECEIPT_TYPE:
            raise PermissionError('Forbidden')
        record.update({'isRead': read})
