"""Route tests use a mocked remote repository; ML weights and hosted Auth are excluded."""
import importlib.util
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'web-application'))
from supabase_store import Query, Row, BridgeUnavailableError, InvalidTokenError


class RepositoryTests(unittest.TestCase):
    def test_cursor_traversal_reads_twenty_rows_per_page(self):
        calls = []
        def remote(spec):
            calls.append(spec)
            start = int(spec.get('cursor', {}).get('id', '-1')) + 1
            return [{'id': str(i)} for i in range(start, min(25, start + 20))]
        with patch('supabase_store.operation', remote):
            rows = list(Query('scam_reports').all_rows())
        self.assertEqual(len(rows), 25)
        self.assertEqual([call['limit'] for call in calls], [20, 20])
        self.assertEqual(calls[1]['cursor']['id'], '19')
        self.assertEqual(Query('scam_reports').limit(100).spec['limit'], 20)


class RouteTests(unittest.TestCase):
    def test_expert_invitation_requires_delivery_and_password_replacement(self):
        import hashlib
        import re
        from datetime import datetime, timezone

        self.query.record.return_value.get.return_value = Row({'id': 'owner', 'role': 'admin'})
        recipient = 'expert@example.test'
        with patch.dict(self.module.app.config, MAIL_SUPPRESS_SEND=False, SMTP_CONFIGURATION_ERRORS=[],
                        PUBLIC_APP_URL='https://example.test'), patch.object(self.module, 'operation') as remote, \
                patch.object(self.module.mail, 'send') as send:
            response = self.client.post('/api/admin/provision-expert', headers={'Authorization': 'Bearer test'},
                                        json={'email': recipient, 'firstName': 'Test', 'lastName': 'Expert'})
            self.assertEqual(response.status_code, 201)
            message = send.call_args.args[0]
            self.assertEqual(message.recipients, [recipient])
            temporary = re.search(r'temporary password: ([\w-]+)', message.body).group(1)
            invitation = remote.call_args.args[0]['data']
            self.assertEqual(invitation['credential_hash'], hashlib.sha256(temporary.encode()).hexdigest())
            self.assertGreater(datetime.fromisoformat(invitation['expires_at']), datetime.now(timezone.utc))
            self.assertNotIn(temporary, str(invitation))
            self.assertNotIn(temporary, response.get_data(as_text=True))
            form = {'email': recipient, 'temporary': temporary, 'password': temporary, 'confirm': temporary}
            endpoint = '/auth/activate-expert'
            self.assertEqual(self.client.post(endpoint, data=form).status_code, 422)
            form.update(password='Different1!password', confirm='Different1!password')
            self.assertEqual(self.client.post(endpoint, data=form).status_code, 410)
            ticket = 't' * 43
            self.client.set_cookie('staff_setup', ticket, path=endpoint)
            with patch('staff_activation.finish_staff_activation', return_value=recipient) as finish:
                activated = self.client.post(endpoint, data=form)
                self.assertEqual(activated.status_code, 200)
                self.assertEqual(activated.get_json(), {'success': True, 'email': recipient})
                finish.assert_called_once_with(ticket, form['password'])
                self.assertEqual(self.client.post(endpoint, data=form).status_code, 410)
                finish.assert_called_once()

    def test_public_legal_pages_and_signup_consent(self):
        for path in ('/terms', '/privacy', '/login'):
            response = self.module.app.test_client().get(path)
            self.assertEqual(response.status_code, 200)
            self.assertIn(b'Terms and Conditions', response.data)
        signup = self.module.app.test_client().get('/login').get_data(as_text=True)
        self.assertNotIn('Review privacy summary', signup)
        self.assertNotIn('opens in a new tab', signup)
        for field in ('signup-privacy-consent', 'signup-terms-consent'):
            self.assertRegex(signup, rf'<input[^>]*id="{field}"[^>]*required')
        self.assertIn('data-terms-dialog', signup)

    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('suriin_test_app', ROOT / 'web-application/app.py')
        cls.module = importlib.util.module_from_spec(spec)
        sys.modules[spec.name] = cls.module
        # Skip heavyweight ML initialization; detection is outside this database refactor.
        original_torch = sys.modules.get('onnxruntime')
        sys.modules['onnxruntime'] = None
        try:
            spec.loader.exec_module(cls.module)
        finally:
            if original_torch is None:
                sys.modules.pop('onnxruntime', None)
            else:
                sys.modules['onnxruntime'] = original_torch
        cls.module.app.config.update(TESTING=True)

    def setUp(self):
        # Route tests must not send audit events to the private bridge.
        patch('supabase_store.operation').start()
        self.client = self.module.app.test_client()
        self.identity = patch.object(self.module, 'verify_access_token', return_value={'uid': 'owner', 'email': 'owner@example.com'}).start()
        self.store = MagicMock()
        self.query = self.store.table.return_value
        self.query.record.return_value.get.return_value = Row({'id': 'owner', 'role': 'user'})
        patch.object(self.module, 'get_db', return_value=self.store).start()
        patch.object(self.module, 'db', self.store).start()
        self.addCleanup(patch.stopall)
        patch.object(self.module, 'platform_settings', return_value={}).start()
        self.headers = {'Authorization': 'Bearer test-access-token'}

    def test_maintenance_blocks_scans_but_allows_admin(self):
        with patch.object(self.module, 'platform_settings', return_value={'maintenanceMode': True}):
            self.assertEqual(self.client.post('/api/scan-text', json={'text':'hello'}).status_code, 503)
            self.query.record.return_value.get.return_value = Row({'role':'admin'})
            self.assertEqual(self.client.post('/api/scan-text', headers=self.headers, json={}).status_code, 400)
            self.assertTrue(self.client.get('/api/platform-config').json['maintenanceMode'])

    def test_management_summary_requires_admin(self):
        self.assertEqual(self.client.get('/api/management-summary').status_code, 401)
        self.assertEqual(self.client.get('/api/management-summary', headers=self.headers).status_code, 403)

    def test_released_expert_cannot_use_notification_endpoint_to_write_verdict(self):
        self.query.record.return_value.get.side_effect = [
            Row({'id': 'owner', 'role': 'expert'}),
            Row({'id': 'case-1', 'assigned_to': None, 'status': 'Unassigned'})]
        response = self.client.post('/api/update-report-status', headers=self.headers,
            json={'report_id': 'case-1', 'status': 'Resolved', 'expert_verdict': 'Verified Safe'})
        self.assertEqual(response.status_code, 409)
        self.query.record.return_value.update.assert_not_called()

    def test_notification_endpoint_does_not_save_an_unsaved_review(self):
        self.query.record.return_value.get.side_effect = [
            Row({'id': 'owner', 'role': 'expert'}),
            Row({'id': 'case-1', 'assigned_to': 'owner', 'status': 'Under Investigation'})]
        response = self.client.post('/api/update-report-status', headers=self.headers,
            json={'report_id': 'case-1', 'status': 'Resolved', 'expert_verdict': 'Verified Safe'})
        self.assertEqual(response.status_code, 409)
        self.query.record.return_value.update.assert_not_called()

    def test_management_summary_empty_and_failed_are_distinct(self):
        self.query.record.return_value.get.return_value = Row({'id': 'owner', 'role': 'admin'})
        self.query.all_rows.return_value = []
        response = self.client.get('/api/management-summary', headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(set(response.json['metrics'].values()), {0})
        self.query.all_rows.side_effect = RuntimeError('Repository unavailable')
        response = self.client.get('/api/management-summary', headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.assertNotIn('metrics', response.json)

    def test_conversation_report_keeps_separate_original_evidence(self):
        self.query.insert.return_value.id = 'conversation-report'
        evidence = [{'message_id': 'm1', 'sender_id': 'participant_1', 'participant_number': 1, 'message_number': 1, 'direction': 'incoming',
                     'order': 1, 'text': 'Send your OTP', 'support': [{'name': 'credential_request', 'text': 'your OTP'}]},
                    {'message_id': 'm2', 'sender_id': 'participant_1', 'participant_number': 1, 'message_number': 1, 'direction': 'incoming',
                     'order': 2, 'text': 'Send your OTP', 'support': []}]
        conversation = {'privacy_version': 2, 'summary': 'Possible credential request',
                        'suspected_category': 'credential_phishing', 'evidence_items': evidence,
                        'coverage': {'analyzed': 2, 'omitted': 0}}
        with patch.object(self.module, '_notify_experts_new_report'), patch.object(self.module, 'operation', return_value={'created':True, 'id':'conversation-report'}) as submit:
            response = self.client.post('/api/push-report', headers=self.headers,
                json={'user_id': 'owner', 'report_keys':['a'*64], 'evidence': conversation['summary'], 'conversation': conversation, 'scan_snapshot': {'version':1,'final_risk_score':92,'risk_level':'CRITICAL','scam_category':'Prize scam','checks':{'links':{'status':'no_links'}}}})
        self.assertEqual(response.status_code, 200)
        submit.assert_called_once()
        stored = submit.call_args.args[0]['data']
        self.assertEqual(stored['report_scope'], 'conversation')
        self.assertEqual(stored['evidence_items'], evidence)
        self.assertEqual(stored['summary'], conversation['summary'])
        self.assertEqual(stored['scan_coverage'], conversation['coverage'])
        self.assertEqual(stored['risk_score'], .92)
        self.assertEqual(stored['scan_snapshot']['checks']['links']['status'], 'no_links')
        self.assertEqual(stored['scan_snapshot']['scam_category'], 'Prize scam')

    def test_conversation_report_rejects_legacy_named_evidence(self):
        response = self.client.post('/api/push-report', headers=self.headers,
            json={'user_id': 'owner', 'conversation': {'privacy_version': 2, 'evidence_items': [
                {'message_id': 'mid.123456789012345', 'sender_id': 'sender:Alice',
                 'direction': 'incoming', 'text': 'Original message'}]}})
        self.assertEqual(response.status_code, 400)
        self.query.insert.assert_not_called()

    def test_unauthenticated_private_routes_are_denied(self):
        self.assertEqual(self.client.post('/api/submit-report', json={'text': 'Evidence'}).status_code, 401)
        self.assertEqual(self.client.get('/api/user-notifications?uid=owner').status_code, 401)

    def test_contextual_scan_is_public_and_validates_input(self):
        from test_risk_pipeline import Store
        with patch.object(self.module, 'get_db', return_value=Store()), patch.object(self.module, 'predict_scam_analysis', side_effect=AssertionError('Model invoked')):
            for path in ('/api/v1/scan', '/scan', '/api/scan-text'):
                response = self.client.post(path, json={'text': 'bad.xyz'})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json['status'], 'BLACKLISTED')
                self.assertEqual(response.json['final_risk_score'], 100)
                self.assertTrue(response.json['layer_1_override'])
            self.assertEqual(self.client.post('/api/v1/scan', json={'text': []}).status_code, 400)
            for path in ('/api/scan-text', '/api/scan'):
                for body in ([], {'text': 123}, {'text': 'x' * 50001}):
                    self.assertEqual(self.client.post(path, json=body).status_code, 400)


    def test_contextual_scan_model_unavailable_is_not_safe(self):
        from test_risk_pipeline import Store
        with patch.object(self.module, 'get_db', return_value=Store()), patch.object(self.module, 'predict_scam_analysis', side_effect=RuntimeError('Unavailable')):
            self.assertEqual(self.client.post('/api/v1/scan', json={'text': 'unknown.example'}).status_code, 503)

    def test_service_outage_is_not_reported_as_an_invalid_session(self):
        self.identity.side_effect = BridgeUnavailableError('Bridge unavailable')
        response = self.client.get('/api/v1/admin/whitelist', headers=self.headers)
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json['code'], 'SERVICE_UNAVAILABLE')
        self.identity.side_effect = InvalidTokenError('Expired')
        self.assertEqual(self.client.get('/api/v1/admin/whitelist', headers=self.headers).status_code, 401)

    def test_multitask_fields_reach_extension_api(self):
        from test_risk_pipeline import Store
        analysis = {'scam_probability': .9, 'is_scam': True, 'scam_type': 'credential_phishing',
                    'scam_category': 'Credential phishing', 'techniques': [{'name': 'urgency', 'label': 'Urgency'}],
                    'evidence': [{'text': 'Send your OTP now', 'technique': 'urgency'}],
                    'indicators': [{'name': 'credential_request', 'label': 'Request for private sign-in details',
                                    'text': 'Send your OTP', 'start': 0, 'end': 13, 'source': 'text_rule'}],
                    'explanation': 'Possible credential phishing. Predicted tactic: urgency.'}
        with patch.object(self.module, 'get_db', return_value=Store()), patch.object(self.module, 'predict_scam_analysis', return_value=analysis):
            for path in ('/scan', '/api/v1/scan', '/api/scan-text'):
                response = self.client.post(path, json={'text': 'Send your OTP now'})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json['nlp_analysis'], analysis)
                self.assertEqual(response.json['scam_type'], 'credential_phishing')
                self.assertEqual(response.json['evidence'], analysis['evidence'])
                self.assertEqual(response.json['indicators'], analysis['indicators'])
                self.assertEqual(response.json['ai_scan']['indicators'], analysis['indicators'])
                if path == '/api/scan-text':
                    self.assertEqual(response.json['ai_scan']['trigger_tokens'], ['Send your OTP now'])

    def test_api_separates_model_warning_from_overall_risk(self):
        from test_risk_pipeline import Store, risk_level
        analysis = {'scam_probability': .41, 'is_scam': True, 'scam_threshold': .4,
                    'scam_type': 'other_scam', 'scam_category': 'Other scam',
                    'techniques': [], 'evidence': [], 'explanation': 'NLP model score: 41/100.'}
        with patch.object(self.module, 'get_db', return_value=Store()), patch.object(self.module, 'predict_scam_analysis', return_value=analysis):
            for path in ('/scan', '/api/v1/scan', '/api/scan-text'):
                payload = self.client.post(path, json={'text': 'A message'}).json
                self.assertEqual(payload['final_risk_score'], 41)
                self.assertEqual(payload['risk_level'], risk_level(41))
                self.assertEqual(payload['overall_status'], 'LOW')
                self.assertEqual(payload['display_status'], 'warning')
                self.assertEqual(payload['ai_scan']['status'], 'SUSPICIOUS')
                self.assertEqual(payload['ai_scan']['model_score'], .41)
                self.assertEqual(payload['ai_scan']['scam_threshold'], .4)
                self.assertIn('verify before acting', payload['message'])
                self.assertEqual(payload['confidence_kind'], 'risk_score_fraction')
            linked = self.client.post('/api/scan-text', json={'text': 'A message https://ordinary.example'}).json
            self.assertEqual(linked['final_risk_score'], 41)
            self.assertEqual(linked['ai_scan']['ai_confidence'], .41)

    def test_domain_match_is_not_an_nlp_warning(self):
        from test_risk_pipeline import Store
        with patch.object(self.module, 'get_db', return_value=Store()), patch.object(self.module, 'predict_scam_analysis', side_effect=AssertionError('Model invoked')):
            payload = self.client.post('/api/scan-text', json={'text': 'http://gcash.ph'}).json
            self.assertEqual(payload['status'], 'TRUSTED_DOMAIN_MATCH')
            self.assertEqual(payload['final_risk_score'], 10)
            self.assertEqual(payload['ai_scan']['status'], 'NOT_EVALUATED')
            self.assertIsNone(payload['ai_scan']['model_score'])
            self.assertIn('hostname only', payload['message'])
            payload = self.client.post('/api/scan-text', json={'text': 'bad.xyz'}).json
            self.assertEqual(payload['risk_level'], 'CRITICAL')
            self.assertFalse(payload['model_warning'])
            self.assertEqual(payload['ai_scan']['status'], 'NOT_EVALUATED')

    def test_report_identity_cannot_be_spoofed(self):
        response = self.client.post('/api/submit-report', json={'text': 'Evidence', 'user_id': 'other'}, headers=self.headers)
        self.assertEqual(response.status_code, 403)
        self.query.insert.assert_not_called()

    def test_report_submission_uses_verified_user(self):
        self.query.insert.return_value.id = 'new-report'
        with patch.object(self.module, '_notify_experts_new_report'):
            response = self.client.post('/api/submit-report', json={'text': 'Evidence', 'risk_score': 0.8}, headers=self.headers)
        self.assertEqual(response.status_code, 201)
        payload = self.query.insert.call_args.args[0]
        self.assertEqual(payload['user_id'], 'owner')
        self.store.table.assert_called_with('scam_reports')

    def test_extension_expert_safe_report_preserves_justification_and_reviewer(self):
        self.query.record.return_value.get.return_value=Row({'id':'owner','role':'expert','email':'expert@example.test'})
        self.query.insert.return_value.id='extension-safe'
        response=self.client.post('/api/push-report',headers=self.headers,json={
            'user_id':'owner','text':'Evidence','status':'Reviewed','expert_verdict':'Verified Safe',
            'safety_justification':'Verified independently against the original order.',
            'remediation_plan':'Unselected threat draft'})
        self.assertEqual(response.status_code,200)
        report=self.query.insert.call_args.args[0]
        self.assertEqual(report['safety_justification'],'Verified independently against the original order.')
        self.assertEqual(report['reviewedBy'],'owner')
        self.assertEqual(report['assigned_to'],'owner')
        self.assertIsNone(report['remediation_plan'])
        from lib.case_pdf import case_flowables
        content=' '.join(getattr(p,'text','') for p in case_flowables(report))
        self.assertIn('Verified independently against the original order.',content)

    def test_conflicting_nested_owner_cannot_hide_a_spoofed_report(self):
        response = self.client.post('/api/push-report', headers=self.headers,
            json={'user_id':'other','shared':{'user_id':'owner'},'text':'Test'})
        self.assertEqual(response.status_code, 403)
        self.query.insert.assert_not_called()

    def test_extension_threat_explanation_requires_expert_and_reaches_pdf(self):
        payload = {'user_id':'owner','status':'Reviewed','text':'Evidence','expert_verdict':'Confirmed Threat',
                   'remediation_plan':'Contact the provider','verdict_reason':'The sender requested a private code.'}
        self.assertEqual(self.client.post('/api/push-report', headers=self.headers,json=payload).status_code,403)
        self.query.record.return_value.get.return_value=Row({'id':'owner','role':'expert'})
        self.query.insert.return_value.id='extension-threat'
        self.assertEqual(self.client.post('/api/push-report', headers=self.headers,json=payload).status_code,200)
        report=self.query.insert.call_args.args[0]
        from lib.case_pdf import case_flowables
        content=' '.join(getattr(item,'text','') for item in case_flowables(report))
        for field in ('expert_verdict','remediation_plan','verdict_reason'):
            self.assertIn(payload[field],content)

    def test_extension_verdict_requires_matching_guidance(self):
        self.query.record.return_value.get.return_value=Row({'id':'owner','role':'expert'})
        for verdict in ('Verified Safe','Confirmed Threat','Invented verdict'):
            response=self.client.post('/api/push-report',headers=self.headers,json={
                'user_id':'owner','text':'Evidence','status':'Reviewed','expert_verdict':verdict})
            self.assertEqual(response.status_code,400)
        self.query.insert.assert_not_called()

    def test_extension_report_keeps_long_repeated_evidence_and_original_risk(self):
        text='Repeated original line.\n'*400
        self.query.insert.return_value.id='long-report'
        with patch.object(self.module,'_notify_experts_new_report'):
            response=self.client.post('/api/push-report',headers=self.headers,json={
                'user_id':'owner','text':text,'risk_score':.01,
                'scan_snapshot':{'version':1,'final_risk_score':96,'risk_level':'CRITICAL'}})
        self.assertEqual(response.status_code,200)
        report=self.query.insert.call_args.args[0]
        self.assertEqual(report['evidence'],text.strip())
        self.assertEqual(report['risk_score'],.96)

    def test_conversation_preserves_outgoing_context_and_rejects_duplicate_references(self):
        self.query.insert.return_value.id='conversation-report'
        messages=[{'message_id':'m1','sender_id':'outgoing','message_number':1,'participant_number':0,'order':1,'direction':'outgoing','text':'Is this a prize?'},
                  {'message_id':'m2','sender_id':'participant_1','message_number':2,'participant_number':1,'order':2,'direction':'incoming','text':'Pay the release fee.'}]
        payload={'user_id':'owner','text':'Summary','report_keys':['a'*64],'conversation':{'privacy_version':2,'evidence_items':messages,'coverage':{'history_used':True,'context_count':1}}}
        with patch.object(self.module,'_notify_experts_new_report'), patch.object(self.module,'operation',return_value={'created':True,'id':'conversation-report'}) as submit:
            self.assertEqual(self.client.post('/api/push-report',headers=self.headers,json=payload).status_code,200)
        saved=submit.call_args.args[0]['data']
        self.assertEqual(saved['evidence_items'][0]['direction'],'outgoing')
        self.assertEqual(saved['scan_coverage']['context_count'],1)
        messages[1]['message_id']='m1'
        self.assertEqual(self.client.post('/api/push-report',headers=self.headers,json=payload).status_code,400)

    def test_invalid_report_shape_returns_client_error(self):
        for data in ([],[1],{'shared':['invalid']}):
            self.assertEqual(self.client.post('/api/push-report',headers=self.headers,json=data).status_code,400)

    def test_notification_write_checks_ownership(self):
        self.query.record.return_value.get.side_effect = [Row({'id': 'owner', 'role': 'user'}), Row({'id': 'n1', 'user_id': 'other'})]
        response = self.client.post('/api/notifications/mark-read', json={'notification_id': 'n1'}, headers=self.headers)
        self.assertEqual(response.status_code, 403)
        self.query.record.return_value.update.assert_not_called()

    def test_admin_routes_reject_ordinary_users(self):
        self.assertEqual(self.client.get('/api/admin/sec-whitelist', headers=self.headers).status_code, 403)
        self.assertEqual(self.client.get('/api/v1/admin/blacklist', headers=self.headers).status_code, 403)
        self.assertEqual(self.client.post('/api/v1/admin/scrapers/run', headers=self.headers).status_code, 403)

    def test_evidence_pdf_still_renders(self):
        self.query.record.return_value.get.return_value = Row({'id': 'r1', 'user_id': 'owner',
            'url': 'https://example.com', 'risk_score': 0.8, 'status': 'Resolved',
            'created_at': '2026-01-01T00:00:00Z', 'evidence': 'Sample evidence', 'expert_verdict': 'Confirmed Threat'})
        response = self.client.get('/api/report/evidence-pdf?report_id=r1', headers=self.headers)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data.startswith(b'%PDF'))

    def test_case_pdf_access_is_owner_or_staff(self):
        for role, owner, status, expected in [('user','other','Resolved',403),('user','owner','Unassigned',403),('user','owner','Dismissed',200),('expert','other','Under Investigation',200),('admin','other','Resolved',200)]:
            self.query.record.return_value.get.side_effect = [Row({'id':'r1','user_id':owner,'status':status,'evidence_items':[{'text':'<tag> & literal evidence','order':1}]}),Row({'id':'owner','role':role})]
            response=self.client.get('/api/report/evidence-pdf?report_id=r1',headers=self.headers)
            self.assertEqual(response.status_code,expected)
            if expected==200:
                self.assertTrue(response.data.startswith(b'%PDF'))
                self.assertEqual(response.headers['Cache-Control'],'no-store')

    def test_personal_export_includes_owned_modern_reports(self):
        self.query.filter.return_value.all_rows.return_value = [Row({'id':'case-1','status':'Resolved','evidence_items':[{'text':'Literal <text> & evidence'}]})]
        response=self.client.get('/api/user/export-data',headers=self.headers)
        self.assertEqual(response.status_code,200)
        self.assertTrue(response.data.startswith(b'%PDF'))
        self.assertEqual(response.headers['Cache-Control'],'no-store')
        self.query.filter.assert_called_with('user_id','==','owner')

    def test_admin_export_requires_role_and_handles_modern_data(self):
        self.assertEqual(self.client.get('/api/admin/executive-report',headers=self.headers).status_code,403)
        self.query.record.return_value.get.return_value=Row({'id':'owner','role':'admin'})
        self.query.all_rows.return_value=[Row({'id':'r1','status':'Resolved','created_at':'2026-01-01T00:00:00Z'})]
        response=self.client.get('/api/admin/executive-report?period=weekly',headers=self.headers)
        self.assertEqual(response.status_code,200)
        self.assertTrue(response.data.startswith(b'%PDF'))
        self.assertEqual(response.headers['Cache-Control'],'no-store')
        self.assertEqual(self.client.get('/api/admin/executive-report?period=unknown',headers=self.headers).status_code,400)

    def test_templates_expose_only_public_configuration(self):
        with patch.dict(os.environ, {'NEXT_PUBLIC_SUPABASE_URL': 'https://example.supabase.co',
            'NEXT_PUBLIC_SUPABASE_ANON_KEY': 'TEST_PUBLIC_KEY', 'SUPABASE_SERVICE_ROLE_KEY': 'TEST_PRIVATE_SECRET',
            'SUPABASE_BRIDGE_SECRET': 'TEST_BRIDGE_SECRET'}):
            response = self.client.get('/login')
        html = response.get_data(as_text=True)
        self.assertIn('TEST_PUBLIC_KEY', html)
        self.assertIn('supabase-runtime.js', html)
        self.assertNotIn('TEST_PRIVATE_SECRET', html)
        self.assertNotIn('TEST_BRIDGE_SECRET', html)
        self.assertNotIn('firebasejs', html)
        self.assertEqual(self.client.get('/auth/recovery').status_code, 200)
        icon = self.client.get('/favicon.ico')
        try:
            self.assertEqual(icon.status_code, 200)
        finally:
            icon.close()
        intelligence = self.client.get('/admin-intelligence').get_data(as_text=True)
        for expected in ['whitelist-source', 'blacklist-source', 'scrape-now', 'intelligence-lists.js']:
            self.assertIn(expected, intelligence)


if __name__ == '__main__':
    unittest.main()
