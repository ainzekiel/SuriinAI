"""Isolated inbox/route tests: no live accounts, email, ML or database writes."""
import ast
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace
from flask import Flask, g, request, jsonify

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'web-application'))
from notification_service import inbox, mark_read, receipt_id, event_id
from datetime import datetime, timezone
from unittest.mock import Mock


class Row:
    def __init__(self, id, data): self.id, self.data, self.exists = id, data, data is not None
    def to_dict(self): return dict(self.data) if self.exists else None


class Query:
    def __init__(self, rows, filters=()): self.rows, self.filters = rows, filters
    def filter(self, key, op, value): return Query(self.rows, (*self.filters, (key, value)))
    def all_rows(self): return [Row(id, row) for id, row in self.rows.items() if all(row.get(k) == v for k, v in self.filters)]
    def record(self, id):
        def create_once(data):
            if id in self.rows: return False
            self.rows[id] = dict(data)
            return True
        return SimpleNamespace(get=lambda: Row(id, self.rows.get(id)),
            upsert=lambda data: self.rows.__setitem__(id, dict(data)),
            create_once=create_once,
            update=lambda data: self.rows[id].update(data))


class Store:
    def __init__(self):
        self.tables = {'users': {u: {'role': r} for u, r in [('u','user'),('e1','expert'),('e2','expert'),('a','admin')]},
            'user_notifications': {'mine': {'user_id':'u','type':'report_resolved','isRead':False}, 'other': {'user_id':'someone','isRead':False}},
            'staff_notifications': {'queue': {'targetRole':'expert','type':'new_report','isRead':True}, 'admin': {'targetRole':'admin','isRead':False}}}
    def table(self, name): return Query(self.tables[name])


class Notifications(unittest.TestCase):
    def setUp(self): self.store = Store()

    def test_user_isolation_and_receipts_hidden(self):
        mark_read(self.store, 'e1', 'expert', 'queue')
        self.assertEqual([r['id'] for r in inbox(self.store, 'u', 'user')], ['mine'])
        self.assertEqual(inbox(self.store, 'e1', 'user'), [])
        with self.assertRaises(PermissionError): mark_read(self.store, 'u', 'user', 'other')

    def test_staff_read_state_is_per_person_and_idempotent(self):
        mark_read(self.store, 'e1', 'expert', 'queue')
        mark_read(self.store, 'e1', 'expert', 'queue')
        self.assertTrue(inbox(self.store, 'e1', 'expert')[0]['isRead'])
        self.assertFalse(inbox(self.store, 'e2', 'expert')[0]['isRead'])
        self.assertEqual(len([k for k in self.store.tables['user_notifications'] if k.startswith('staff-read-')]), 1)
        self.assertNotEqual(receipt_id('e1','queue'), receipt_id('e2','queue'))

    def test_reopen(self):
        for uid, role, item in [('u','user','mine'), ('e1','expert','queue')]:
            mark_read(self.store, uid, role, item)
            mark_read(self.store, uid, role, item, False)
            self.assertFalse(inbox(self.store, uid, role)[0]['isRead'])
        with self.assertRaises(PermissionError):
            mark_read(self.store,'u','user','other',False)

    def test_admin_inbox_and_expert_role_boundaries(self):
        self.assertEqual({r['id'] for r in inbox(self.store, 'a', 'admin')}, {'queue','admin'})
        with self.assertRaises(PermissionError): mark_read(self.store, 'e1', 'expert', 'admin')
        mark_read(self.store, 'a', 'admin', 'queue')
        self.assertFalse(inbox(self.store, 'e1', 'expert')[0]['isRead'])

    def test_resolution_retry_does_not_duplicate_notice_or_reset_read_state(self):
        self.store.tables['scam_reports'] = {'case': {'user_id':'u','user_email':'u@example.test','reviewedAt':'revision-1'}}
        source = ast.parse((ROOT/'web-application/app.py').read_text(encoding='utf-8'))
        fn = next(n for n in source.body if isinstance(n, ast.FunctionDef) and n.name == '_trigger_resolution_notifications')
        email = Mock()
        env = {'db':self.store, 'notification_event_id':event_id, 'datetime':datetime, 'timezone':timezone,
               'app':SimpleNamespace(logger=Mock()), 'notify_user_of_expert_review':email}
        exec(compile(ast.Module(body=[fn],type_ignores=[]),'resolution-notification','exec'),env)
        notify = env['_trigger_resolution_notifications']
        notify('case','e1')
        id = event_id('report-resolved','case','revision-1')
        mark_read(self.store,'u','user',id)
        notify('case','e1')
        self.assertTrue(self.store.tables['user_notifications'][id]['isRead'])
        email.assert_called_once_with('case','u')

    def test_routes_mark_all_includes_older_than_twenty_and_derives_role(self):
        for i in range(25): self.store.tables['user_notifications'][str(i)] = {'user_id':'u','isRead':False}
        app = Flask(__name__)
        @app.before_request
        def identity(): g.user_uid = request.headers.get('X-Test-User', 'u')
        source = ast.parse((ROOT/'web-application/app.py').read_text(encoding='utf-8'))
        names = {'notification_role','mark_notification_read','user_notifications'}
        module = ast.Module(body=[n for n in source.body if isinstance(n, ast.FunctionDef) and n.name in names], type_ignores=[])
        env = {'app':app, 'db':self.store, 'g':g, 'request':request, 'jsonify':jsonify, 'notification_inbox':inbox, 'acknowledge_notification':mark_read}
        exec(compile(module, 'notification-routes', 'exec'), env)
        client = app.test_client()
        self.assertEqual(client.get('/api/staff-notifications?role=admin').status_code,403)
        self.assertEqual(client.get('/api/notifications').json['unread_count'],26)
        self.assertTrue(client.post('/api/notifications/mark-read',json={'all':True}).json['success'])
        self.assertEqual(client.get('/api/notifications').json['unread_count'],0)
        self.assertFalse(self.store.tables['user_notifications']['other']['isRead'])
        self.assertEqual(client.post('/api/notifications/mark-read',json={'notification_id':'missing'}).status_code,404)
        self.assertEqual(client.post('/api/notifications/mark-read',json={}).status_code,400)
        self.assertEqual({r['id'] for r in client.get('/api/staff-notifications?role=admin',headers={'X-Test-User':'e1'}).json['notifications']},{'queue'})


if __name__ == '__main__': unittest.main()
