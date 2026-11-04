import sys
from pathlib import Path
import unittest
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))
from smtp_settings import configure_email, open_smtp, VerifiedMail
from flask import Flask
from flask_mail import Message


class SMTPSettings(unittest.TestCase):
    def setUp(self):
        self.env = dict(SMTP_HOST='smtp.example.test', SMTP_USER='mail@example.test', SMTP_PASSWORD='fixture-secret',
                        SMTP_PORT='587', PUBLIC_APP_URL='https://app.example.test')

    def test_missing_configuration_prevents_connection(self):
        with patch('smtp_settings.smtplib.SMTP') as smtp:
            with self.assertRaises(RuntimeError): open_smtp(configure_email({}))
            smtp.assert_not_called()

    def test_delivery_requires_explicit_enablement(self):
        self.assertTrue(configure_email(self.env)['MAIL_SUPPRESS_SEND'])
        self.assertTrue(configure_email({**self.env, 'MAIL_SUPPRESS_SEND': 'true'})['MAIL_SUPPRESS_SEND'])
        self.assertFalse(configure_email({**self.env, 'MAIL_SUPPRESS_SEND': 'false'})['MAIL_SUPPRESS_SEND'])

    def test_invalid_suppression_fails_closed_and_public_url_is_an_origin(self):
        config=configure_email({**self.env, 'MAIL_SUPPRESS_SEND':'typo'})
        self.assertTrue(config['MAIL_SUPPRESS_SEND'])
        self.assertTrue(config['SMTP_CONFIGURATION_ERRORS'])
        for url in ['https://app.example.test/dashboard','https://app.example.test:bad']:
            self.assertTrue(configure_email({**self.env,'PUBLIC_APP_URL':url})['SMTP_CONFIGURATION_ERRORS'])

    def test_preview_suppression_never_opens_smtp(self):
        app = Flask(__name__)
        app.config.update(configure_email({**self.env, 'MAIL_SUPPRESS_SEND': 'true'}))
        mail = VerifiedMail(app)
        with app.app_context(), patch('smtp_settings.open_smtp') as connect:
            mail.send(Message('Preview only', recipients=['fixture@example.test'], body='No delivery'))
            connect.assert_not_called()

    def test_starttls_authenticates_without_submitting_any_email(self):
        host = Mock()
        with patch('smtp_settings.smtplib.SMTP', return_value=host) as smtp:
            config=configure_email(self.env)
            self.assertEqual(config['SMTP_CONFIGURATION_ERRORS'],[])
            self.assertIs(open_smtp(config),host)
            smtp.assert_called_once_with('smtp.example.test',587,timeout=15)
            self.assertEqual(host.ehlo.call_count,2)
            self.assertTrue(host.starttls.call_args.kwargs['context'].check_hostname)
            host.login.assert_called_once_with('mail@example.test','fixture-secret')
            host.sendmail.assert_not_called();host.send_message.assert_not_called();host.mail.assert_not_called();host.rcpt.assert_not_called();host.data.assert_not_called()

    def test_implicit_tls_465_uses_verified_context(self):
        self.env['SMTP_PORT']='465';host=Mock()
        with patch('smtp_settings.smtplib.SMTP_SSL',return_value=host) as smtp:
            open_smtp(configure_email(self.env))
            self.assertTrue(smtp.call_args.kwargs['context'].check_hostname)
            host.starttls.assert_not_called()

    def test_insecure_conflicting_invalid_and_local_configurations_rejected(self):
        for changes in [{'SMTP_USE_TLS':'false','SMTP_USE_SSL':'false'},
                        {'SMTP_USE_TLS':'true','SMTP_USE_SSL':'true'}, {'SMTP_PORT':'invalid'},
                        {'SMTP_PORT':'465','SMTP_USE_SSL':'false'}, {'SMTP_FROM_EMAIL':'bad'},
                        {'PUBLIC_APP_URL':'http://127.0.0.1:5000'}, {'SMTP_USE_TLS':'yes'}]:
            self.assertTrue(configure_email({**self.env,**changes})['SMTP_CONFIGURATION_ERRORS'])

    def test_auth_failure_closes_connection(self):
        host=Mock();host.login.side_effect=RuntimeError('rejected')
        with patch('smtp_settings.smtplib.SMTP',return_value=host):
            with self.assertRaises(RuntimeError):open_smtp(configure_email(self.env))
            host.close.assert_called_once()


if __name__=='__main__':unittest.main()
