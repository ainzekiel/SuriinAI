"""Exercise submission, actual expert save payload, notifications and PDF download offline."""
import io
import json
import subprocess
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
import pdfplumber
import test_flask_supabase as routes
from test_notifications import Store, Query
from email_notifications import new_report_emails, review_email


class WorkflowQuery(Query):
    def insert(self, data):
        key = 'case-' + str(len(self.rows) + 1)
        self.rows[key] = dict(data)
        return SimpleNamespace(id=key)


class WorkflowStore(Store):
    def table(self, name):
        return WorkflowQuery(self.tables.setdefault(name, {}))


class ReportWorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        routes.RouteTests.setUpClass()
        cls.module = routes.RouteTests.module
        cls.payloads = {}
        for verdict in ('Verified Safe', 'Confirmed Threat'):
            result = subprocess.run(['node', 'tests/review-payload-fixture.mjs', verdict],
                                    cwd=Path(__file__).resolve().parents[1], capture_output=True, text=True, check=True)
            cls.payloads[verdict] = json.loads(result.stdout)

    def test_submission_review_preferences_and_download(self):
        audit = patch('supabase_store.operation')
        audit.start()
        self.addCleanup(audit.stop)
        for verdict, payload in self.payloads.items():
            for expert_enabled in (True, False):
                for user_enabled in (True, False):
                    with self.subTest(verdict=verdict, expert=expert_enabled, user=user_enabled):
                        self.run_workflow(verdict, payload, expert_enabled, user_enabled)

    def run_workflow(self, verdict, payload, expert_enabled, user_enabled):
        module = self.module
        store = WorkflowStore()
        store.tables['staff_notifications'] = {}
        store.tables['user_notifications'] = {}
        # A stale enabled admin flag must not re-enable training collection.
        store.tables['system_config'] = {'global_settings': {'autoThreatTelemetry': True}}
        for uid, profile in store.tables['users'].items():
            profile.update(email=uid+'@example.test')
        store.tables['users']['e1'].update({
            'preferences': {'email_new_assignments': not expert_enabled},
            'preferences.email_new_assignments': expert_enabled})
        store.tables['users']['e2']['preferences.email_new_assignments'] = False
        store.tables['users']['u'].update({
            'preferences': {'email_expert_reviews': not user_enabled},
            'preferences.email_expert_reviews': user_enabled})
        mail = Mock()
        identity = {'uid':'u','email':'u@example.test'}
        base = 'https://fixture.example'
        with patch.object(module, 'db', store), patch.object(module, 'get_db', return_value=store),              patch.object(module, 'verify_access_token', side_effect=lambda token:dict(identity)),              patch.object(module, 'platform_settings', return_value={}),              patch.object(module, 'notify_expert_of_new_report', side_effect=lambda rid:new_report_emails(store,mail,rid,base,module.app.logger)),              patch.object(module, 'notify_user_of_expert_review', side_effect=lambda rid,uid:review_email(store,mail,rid,uid,base,module.app.logger)),              patch('smtplib.SMTP', side_effect=AssertionError('SMTP prohibited')),              patch('smtplib.SMTP_SSL', side_effect=AssertionError('SMTP prohibited')):
            client = module.app.test_client()
            headers = {'Authorization':'Bearer fixture'}
            response = client.post('/api/submit-scam-report', headers=headers, json={
                'text':'Send your verification code.', 'risk_score':.92, 'url':'https://facebook.com/',
                'scan_snapshot': {'version':1,'final_risk_score':92,'risk_level':'HIGH',
                                  'explanation':'The message requests a private verification code.'}})
            self.assertEqual(response.status_code,201,response.json)
            rid = response.json['report_id']
            self.assertEqual(len(store.tables['staff_notifications']),1)
            self.assertEqual(mail.send.call_count,int(expert_enabled))
            if expert_enabled:
                self.assertEqual(mail.send.call_args.args[0].recipients,['e1@example.test'])
            mail.reset_mock()
            self.assertEqual(client.get('/api/report/evidence-pdf?report_id='+rid,headers=headers).status_code,403)
            identity.update(uid='e1',email='e1@example.test')
            report = store.tables['scam_reports'][rid]
            report.update(assigned_to='e1',status='Under Investigation')
            notice = {'report_id':rid,'status':'Resolved','expert_verdict':verdict}
            self.assertEqual(client.post('/api/update-report-status',headers=headers,json=notice).status_code,409)
            report.update(payload)
            response = client.post('/api/update-report-status',headers=headers,json=notice)
            self.assertEqual(response.status_code,200,response.json)
            self.assertFalse(store.tables.get('training_corpus'))
            self.assertEqual(len(store.tables['user_notifications']),1)
            self.assertEqual(mail.send.call_count,int(user_enabled))
            if user_enabled:
                message=mail.send.call_args.args[0]
                self.assertEqual(message.recipients,['u@example.test'])
                self.assertIn(verdict,message.body)
                self.assertIn(payload['verdict_reason'],message.body)
                self.assertNotIn('PRIVATE STAFF NOTE',message.body)
            client.post('/api/update-report-status',headers=headers,json=notice)
            self.assertEqual(len(store.tables['user_notifications']),1)
            self.assertEqual(mail.send.call_count,int(user_enabled))
            identity.update(uid='u',email='u@example.test')
            download=client.get('/api/report/evidence-pdf?report_id='+rid,headers=headers)
            self.assertEqual(download.status_code,200)
            self.assertEqual(download.mimetype,'application/pdf')
            with pdfplumber.open(io.BytesIO(download.data)) as pdf:
                text=' '.join(page.extract_text() for page in pdf.pages)
            self.assertIn(verdict,text)
            self.assertIn(payload['verdict_reason'],text)
            self.assertIn('92/100',text)
            self.assertIn('Send your verification code.',text)
            self.assertNotIn('PRIVATE STAFF NOTE',text)
            if verdict=='Confirmed Threat':
                self.assertIn(payload['remediation_plan'],text)
            else:
                self.assertNotIn('Block the sender',text)

if __name__=='__main__':
    unittest.main()
