import sys
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch
from flask import Flask, g, jsonify

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))
from activity_audit import audit_response
from notification_service import inbox, mark_read
from test_notifications import Store


class AuditTests(TestCase):
    def setUp(self):
        self.app = Flask(__name__)
        self.app.after_request(audit_response)
        self.client = self.app.test_client()

    def test_scan_uses_verified_identity_and_no_content(self):
        @self.app.post('/scan')
        def scan_conversation_target():
            return jsonify(success=False), 400

        with patch('supabase_store.verify_access_token', return_value={'uid': 'actual'}), patch('supabase_store.operation') as write:
            self.client.post('/scan', headers={'Authorization': 'Bearer secret'},
                             json={'actor': 'fake', 'role': 'admin', 'text': 'sensitive'})
            write.assert_called_once_with(dict(operation='audit_request', actor='actual',
                action='CONVERSATION_SCAN', module='scanner', outcome='failed'))

    def test_report_success_owned_by_trigger_denial_owned_by_flask(self):
        @self.app.post('/report/<int:code>')
        def push_report(code):
            g.user_uid = 'actual'
            return jsonify(success=code == 200), code

        with patch('supabase_store.operation') as write:
            self.client.post('/report/200')
            write.assert_not_called()
            self.client.post('/report/403')
            self.assertEqual(write.call_args.args[0]['outcome'], 'denied')

    def test_staff_account_notification_is_personal(self):
        store = Store()
        store.tables['user_notifications']['notice'] = dict(type='account_activity', user_id='e1', isRead=False)
        self.assertIn('notice', [r['id'] for r in inbox(store, 'e1', 'expert')])
        self.assertNotIn('notice', [r['id'] for r in inbox(store, 'a', 'admin')])
        mark_read(store, 'e1', 'expert', 'notice')
        self.assertTrue(store.tables['user_notifications']['notice']['isRead'])
