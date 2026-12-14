"""No SMTP connections: every delivery is captured by a mock mail transport."""
import sys
import ast
from pathlib import Path
import unittest
from unittest.mock import Mock
from flask import Flask
from flask_mail import Mail

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))
from email_notifications import opted_in, new_report_emails, review_email, report_link
from test_notifications import Store
from notification_service import event_id
from datetime import datetime, timezone
from types import SimpleNamespace


class EmailNotifications(unittest.TestCase):
    def setUp(self):
        self.app = Flask(__name__)
        self.app.config.update(MAIL_SUPPRESS_SEND=True, MAIL_DEFAULT_SENDER='test@example.test')
        Mail(self.app)
        self.context = self.app.app_context(); self.context.push(); self.addCleanup(self.context.pop)
        self.store, self.mail, self.log = Store(), Mock(), Mock()
        self.store.tables['scam_reports'] = {'report /?': {'user_id':'u', 'status':'Resolved',
            'expert_verdict':'Confirmed Threat', 'remediation_plan':'Contact your bank.\nKeep evidence.',
            'expert_notes':'PRIVATE INVESTIGATOR NOTES'}}
        for id, data in self.store.tables['users'].items(): data['email'] = id + '@example.test'
        self.base = 'https://suriin.example'

    def test_preference_defaults_legacy_and_explicit_optout(self):
        for data in [{}, {'preferences':None}, {'preferences':{'email_expert_reviews':'true'}},
                     {'notifExpertReview':True,'preferences':{'email_expert_reviews':False}}]:
            self.assertFalse(opted_in(data,'email_expert_reviews'))
        self.assertTrue(opted_in({'notifExpertReview':True},'email_expert_reviews'))
        self.assertTrue(opted_in({'preferences':{'email_expert_reviews':True}},'email_expert_reviews'))

    def test_saved_toggle_overrides_older_profile_values(self):
        for key in ('email_expert_reviews', 'email_new_assignments'):
            for value in (True, False):
                profile = {'preferences':{key:not value}, f'preferences.{key}':value}
                self.assertIs(opted_in(profile, key), value)
            self.assertFalse(opted_in({'preferences':{key:True}, f'preferences.{key}':'true'}, key))

    def test_role_and_preference_matrix(self):
        for role in ('user', 'expert', 'admin'):
            for preference in (True, False, 'true', None):
                with self.subTest(role=role, preference=preference):
                    self.store.tables['users'] = {'u': {'role':role, 'email':'u@example.test',
                        'preferences':{'email_expert_reviews':preference,'email_new_assignments':preference}}}
                    self.mail.reset_mock()
                    new_report_emails(self.store,self.mail,'report /?',self.base,self.log)
                    self.assertEqual(self.mail.send.call_count, int(role == 'expert' and preference is True))
                    self.mail.reset_mock()
                    review_email(self.store,self.mail,'report /?','u',self.base,self.log)
                    self.assertEqual(self.mail.send.call_count, int(role == 'user' and preference is True))

    def test_invalid_recipient_addresses_are_not_submitted(self):
        user=self.store.tables['users']['u']
        user['preferences']={'email_expert_reviews':True}
        for email in ['user@', 'a@example.test,b@example.test', 'a@example.test\nBcc: b@example.test', 'Name <a@example.test>']:
            user['email']=email
            review_email(self.store,self.mail,'report /?','u',self.base,self.log)
        self.mail.send.assert_not_called()

    def test_disabled_delivery_wrappers_do_not_fetch_recipients_or_claim_sent(self):
        source=ast.parse((Path(__file__).resolve().parents[1]/'web-application/app.py').read_text(encoding='utf-8'))
        names={'notify_expert_of_new_report','notify_user_of_expert_review'}
        module=ast.Module(body=[n for n in source.body if isinstance(n,ast.FunctionDef) and n.name in names],type_ignores=[])
        for config in ({}, {'MAIL_SUPPRESS_SEND':True}):
            expert,user=Mock(),Mock()
            env={'app':SimpleNamespace(config=config),'new_report_emails':expert,'review_email':user}
            exec(compile(module,'email-wrappers','exec'),env)
            self.assertEqual(env['notify_expert_of_new_report']('r'),{'sent':0,'failed':0,'suppressed':True})
            self.assertEqual(env['notify_user_of_expert_review']('r','u'),{'sent':0,'failed':0,'suppressed':True})
            expert.assert_not_called(); user.assert_not_called()

    def test_only_opted_in_active_experts_receive_queue_alert(self):
        for profile in self.store.tables['users'].values(): profile['preferences']={'email_new_assignments':True}
        self.store.tables['users']['e2']['suspended']=True
        result=new_report_emails(self.store,self.mail,'report /?',self.base,self.log)
        self.assertEqual(result,{'sent':1,'failed':0})
        msg=self.mail.send.call_args.args[0]
        self.assertEqual(msg.recipients,['e1@example.test'])
        self.assertIn('/expert-dashboard?report_id=report+%2F%3F',msg.body)
        self.assertIn('queue',msg.subject.lower()+' '+msg.body.lower())
        self.assertNotIn('PRIVATE',msg.body+msg.html)

    def test_failed_recipient_does_not_block_other_experts(self):
        for id in ['e1','e2']: self.store.tables['users'][id]['preferences']={'email_new_assignments':True}
        self.mail.send.side_effect=[RuntimeError('SMTP unavailable'),None]
        self.assertEqual(new_report_emails(self.store,self.mail,'report /?',self.base,self.log),{'sent':1,'failed':1})
        self.assertEqual(self.mail.send.call_count,2)

    def test_user_review_legacy_optin_and_safe_html(self):
        self.store.tables['users']['u']['notifExpertReview']=True
        self.store.tables['scam_reports']['report /?']['expert_verdict']='<script>not markup</script>'
        self.assertEqual(review_email(self.store,self.mail,'report /?','u',self.base,self.log)['sent'],1)
        msg=self.mail.send.call_args.args[0]
        self.assertIn('&lt;script&gt;',msg.html)
        self.assertNotIn('<script>',msg.html)
        self.assertNotIn('PRIVATE',msg.body+msg.html)
        self.assertIn('Recommended actions',msg.body)
        self.assertIn('/user-dashboard?report_id=report+%2F%3F',msg.body)

    def test_user_optout_missing_wrong_owner_unfinished_and_staff_are_skipped(self):
        user=self.store.tables['users']['u'];report=self.store.tables['scam_reports']['report /?']
        for changes in [{'preferences':{'email_expert_reviews':False},'notifExpertReview':True},
                        {'preferences':{'email_expert_reviews':True},'suspended':True},
                        {'preferences':{'email_expert_reviews':True},'suspended':False,'role':'admin'}]:
            user.update(changes);review_email(self.store,self.mail,'report /?','u',self.base,self.log)
        user.update(role='user',suspended=False,preferences={'email_expert_reviews':True})
        review_email(self.store,self.mail,'missing','u',self.base,self.log)
        report['user_id']='someone';review_email(self.store,self.mail,'report /?','u',self.base,self.log)
        report.update(user_id='u',status='Under Investigation');review_email(self.store,self.mail,'report /?','u',self.base,self.log)
        self.mail.send.assert_not_called()

    def test_safe_review_uses_justification_not_remediation_or_internal_notes(self):
        self.store.tables['users']['u']['preferences']={'email_expert_reviews':True}
        self.store.tables['scam_reports']['report /?'].update(expert_verdict='Verified Safe',safety_justification='Verified via official sources.')
        review_email(self.store,self.mail,'report /?','u',self.base,self.log)
        msg=self.mail.send.call_args.args[0]
        self.assertIn('Verified via official sources.',msg.body)
        self.assertNotIn('Contact your bank',msg.body)

    def test_demo_reports_never_email_and_untrusted_base_is_rejected(self):
        self.store.tables['users']['u']['preferences']={'email_expert_reviews':True}
        self.store.tables['users']['e1']['preferences']={'email_new_assignments':True}
        self.store.tables['scam_reports']['report /?']['is_demo']=True
        review_email(self.store,self.mail,'report /?','u',self.base,self.log)
        new_report_emails(self.store,self.mail,'report /?',self.base,self.log)
        self.mail.send.assert_not_called()
        for base in ['javascript:alert(1)','https://user:password@example.test','https://example.test?redirect=bad']:
            with self.assertRaises(ValueError):report_link(base,'/user-dashboard','id')

    def test_new_report_trigger_preserves_inapp_notice_and_sends_only_once(self):
        self.store.tables['users']['e1']['preferences']={'email_new_assignments':True}
        source=ast.parse((Path(__file__).resolve().parents[1]/'web-application/app.py').read_text(encoding='utf-8'))
        fn=next(n for n in source.body if isinstance(n,ast.FunctionDef) and n.name=='_notify_experts_new_report')
        env={'db':self.store,'app':SimpleNamespace(logger=self.log),'notification_event_id':event_id,
             'datetime':datetime,'timezone':timezone,
             'notify_expert_of_new_report':lambda id:new_report_emails(self.store,self.mail,id,self.base,self.log)}
        exec(compile(ast.Module(body=[fn],type_ignores=[]),'new-report-trigger','exec'),env)
        env[fn.name]('report /?','u');env[fn.name]('report /?','u')
        self.mail.send.assert_called_once()
        self.assertIn(event_id('new-report','report /?'),self.store.tables['staff_notifications'])

    def test_review_trigger_optout_does_not_disable_inapp_notifications(self):
        self.store.tables['users']['u']['preferences']={'email_expert_reviews':False}
        source=ast.parse((Path(__file__).resolve().parents[1]/'web-application/app.py').read_text(encoding='utf-8'))
        fn=next(n for n in source.body if isinstance(n,ast.FunctionDef) and n.name=='_trigger_resolution_notifications')
        env={'db':self.store,'app':SimpleNamespace(logger=self.log),'notification_event_id':event_id,
             'datetime':datetime,'timezone':timezone,
             'notify_user_of_expert_review':lambda id,uid:review_email(self.store,self.mail,id,uid,self.base,self.log)}
        exec(compile(ast.Module(body=[fn],type_ignores=[]),'review-trigger','exec'),env)
        env[fn.name]('report /?','e1')
        self.mail.send.assert_not_called()
        self.assertIn(event_id('report-resolved','report /?'),self.store.tables['user_notifications'])


if __name__=='__main__':unittest.main()
