"""Deterministic matrix tests without remote database, model weights or HTTP."""
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))
from lib.scanners.pipeline import RiskPipeline, extract_links, risk_level
from lib.scanners.url_scanner import score_url


class Row:
    def __init__(self, data): self.data = data
    def to_dict(self): return self.data


class Query:
    def __init__(self, records): self.records = records
    def filter(self, key, op, value): return Query([r for r in self.records if r.get(key) == value])
    def limit(self, n): return Query(self.records[:n])
    def sort(self, key): return self
    def rows(self): return [Row(r) for r in self.records]
    def all_rows(self): return self.rows()


class Store:
    def table(self, name):
        return Query([{'entity_name': 'Bad Corp', 'domain': 'bad.xyz', 'source': 'SEC'}] if name == 'blacklist' else
                     [{'entity_name': 'GCash', 'domain': 'gcash.ph', 'source': 'BSP'}])


class PipelineTests(unittest.TestCase):
    def scan(self, text, probability):
        analysis = {'scam_probability': probability, 'is_scam': probability >= .4, 'scam_threshold': .4,
                    'scam_type': 'other_scam', 'scam_category': 'Other scam', 'techniques': [],
                    'evidence': [], 'explanation': 'Model analysis'}
        return RiskPipeline(Store(), lambda _: analysis, lambda _: (20, ['URL signal'])).scan(text)

    def test_prize_disclosure_warns_even_with_low_model_score(self):
        for text in ('Send your verification code immediately to claim your prize.',
                     'Reply with your OTP to collect your winnings.',
                     'To receive your reward, share your one-time password with me.',
                     'You won a prize! Forward me the verification code.',
                     'Ipadala ang iyong OTP para makuha ang iyong premyo.'):
            with self.subTest(text=text):
                scan = self.scan(text, .08)
                self.assertEqual(scan['display_status'], 'warning')
                self.assertEqual(scan['risk_level'], 'HIGH')
                self.assertFalse(scan['model_warning'])
                self.assertEqual(scan['breakdown']['layer_3_nlp_score'], 8)
                self.assertIn('verification code', scan['explanation'])

    def test_legitimate_messages_do_not_trigger_prize_disclosure(self):
        for text in ('Your verification code is 184630. Enter it in the app to finish signing in.',
                     'Never share your verification code to claim a prize.',
                     'Enter your verification code in the official app to view your rewards balance.',
                     'Use promo code WINNER to claim your prize.',
                     'Your one-time password is 123456. Do not share it with anyone.',
                     'Beware of messages asking you to send your OTP to collect your winnings.'):
            with self.subTest(text=text):
                self.assertEqual(self.scan(text, .08)['final_risk_score'], 8)

    def test_platform_threshold_changes_message_warning_not_score_or_registry(self):
        analysis={'scam_probability':.6,'is_scam':True,'scam_type':'other_scam','scam_category':'Other',
                  'techniques':[],'evidence':[],'explanation':'Model analysis'}
        high=RiskPipeline(Store(),lambda _:analysis,ai_threshold=75).scan('Please send money')
        low=RiskPipeline(Store(),lambda _:analysis,ai_threshold=50).scan('Please send money')
        self.assertFalse(high['model_warning'])
        self.assertTrue(low['model_warning'])
        self.assertEqual(high['final_risk_score'],low['final_risk_score'])
        self.assertEqual(high['nlp_analysis']['scam_threshold'],.75)
        self.assertEqual(RiskPipeline(Store(),lambda _:analysis,ai_threshold=100).scan('bad.xyz')['final_risk_score'],100)

    def test_short_domains_override_and_skip_other_layers(self):
        nlp, url = Mock(side_effect=AssertionError('NLP invoked')), Mock(side_effect=AssertionError('URL invoked'))
        pipeline = RiskPipeline(Store(), nlp, url)
        for text, score, status in [('bad.xyz', 100, 'BLACKLISTED')]:
            result = pipeline.scan(text)
            self.assertEqual((result['final_risk_score'], result['status']), (score, status))
            self.assertTrue(result['layer_1_override'])
        nlp.assert_not_called()
        url.assert_not_called()

    def test_any_blacklisted_link_takes_precedence(self):
        result = self.scan('Visit https://gcash.ph then https://bad.xyz', .1)
        self.assertEqual(result['final_risk_score'], 100)
        self.assertEqual(result['breakdown']['layer_1_list']['matched_domain'], 'bad.xyz')

    def test_whitelisted_link_does_not_suppress_scam_copy(self):
        result = self.scan('Send your OTP now at https://gcash.ph', 1)
        self.assertEqual(result['final_risk_score'], 100)
        self.assertFalse(result['layer_1_override'])
        self.assertEqual(result['breakdown']['layer_3_nlp_score'], 100)

    def test_entity_mentions_require_context_and_model_warning(self):
        discussion = self.scan('I read about Bad Corp yesterday', .449)
        solicitation = self.scan('Invest with Bad Corp today', .45)
        self.assertEqual((discussion['final_risk_score'], discussion['risk_level'], discussion['status']), (45, 'LOW', 'INFORMATIONAL_WARNING'))
        self.assertEqual(solicitation['final_risk_score'], 100)
        self.assertEqual(solicitation['status'], 'BLACK_LISTED_ENTITY_SCAM')
        self.assertEqual(self.scan('Discussion of Bad Corp', .01)['final_risk_score'], 1)
        warning = self.scan('Avoid Bad Corp; do not invest with them.', .9)
        self.assertFalse(warning['layer_1_override'])
        self.assertEqual(warning['status'], 'INFORMATIONAL_WARNING')
        low_model = self.scan('Invest with Bad Corp today', .03)
        self.assertFalse(low_model['layer_1_override'])

    def test_entity_checks_also_run_with_urls(self):
        result = self.scan('Invest with Bad Corp today at https://ordinary.example', .8)
        self.assertEqual(result['status'], 'BLACK_LISTED_ENTITY_SCAM')
        self.assertEqual(result['final_risk_score'], 100)
        result = self.scan('Avoid Bad Corp. See https://ordinary.example for the warning.', .1)
        self.assertEqual(result['status'], 'INFORMATIONAL_WARNING')
        self.assertEqual(result['final_risk_score'], 30)
        self.assertEqual(result['risk_level'], 'LOW')

    def test_brand_name_is_not_sender_authentication(self):
        self.assertEqual(self.scan('GCash says send your OTP now', .60)['status'], 'BRAND_IMPERSONATION_RISK')
        benign = self.scan('GCash news', .2)
        self.assertEqual(benign['status'], 'ANALYZED')
        self.assertIn('sender identity', benign['flags'][0].lower())
        self.assertEqual(self.scan('Bad Corporation discussion', .8)['status'], 'ANALYZED')
        result = self.scan('GCash says send your OTP at https://gcash.ph', .6)
        self.assertEqual(result['status'], 'BRAND_IMPERSONATION_RISK')
        self.assertEqual(result['risk_level'], risk_level(result['final_risk_score']))

    def test_no_url_dilution_and_backend_bands_always_agree(self):
        for probability in (0, .03, .4, .45, .6, .8, 1):
            plain = self.scan('A message', probability)
            linked = self.scan('A message https://ordinary.example', probability)
            self.assertGreaterEqual(linked['final_risk_score'], plain['final_risk_score'])
            self.assertEqual(linked['risk_level'], risk_level(linked['final_risk_score']))
        self.assertEqual(self.scan('A message https://ordinary.example', .8)['final_risk_score'], 100)

    def test_warning_independent_of_overall_band(self):
        result = self.scan('A message', .41)
        self.assertEqual(result['risk_level'], 'LOW')
        self.assertTrue(result['model_warning'])
        self.assertEqual(result['display_status'], 'warning')
        self.assertIn('verify before acting', result['model_warning_message'])

    def test_trusted_hostname_checks_do_not_guarantee_sender(self):
        nlp = Mock(side_effect=AssertionError('NLP invoked'))
        pipeline = RiskPipeline(Store(), nlp)
        result = pipeline.scan('https://gcash.ph')
        self.assertEqual(result['status'], 'TRUSTED_DOMAIN_MATCH')
        self.assertEqual(result['final_risk_score'], 0)
        self.assertIn('hostname only', result['reason'])
        self.assertEqual(pipeline.scan('http://gcash.ph')['final_risk_score'], 10)
        nlp.assert_not_called()
        for text in ['https://gcash.ph.evil.com', 'https://gcash.ph@evil.xyz', 'https://ordinary.example/gcash.ph']:
            self.assertNotEqual(self.scan(text, .2)['status'], 'TRUSTED_DOMAIN_MATCH')

    def test_risk_thresholds(self):
        self.assertEqual([risk_level(s) for s in [0,20,21,45,46,70,71,89,90,100]],
                         ['SAFE','SAFE','LOW','LOW','MEDIUM','MEDIUM','HIGH','HIGH','CRITICAL','CRITICAL'])

    def test_extraction_excludes_email_and_normalizes_links(self):
        self.assertEqual(extract_links('Email help@gcash.ph'), [])
        self.assertEqual(extract_links('See https://www.GCASH.ph/path?q=1.'), [('https://www.GCASH.ph/path?q=1', 'gcash.ph')])
        self.assertEqual(self.scan('https://8.8.8.8', .5)['input_type'], 'PURE_URL')
        self.assertEqual(self.scan('8.8.8.8', .5)['input_type'], 'PURE_URL')
        self.assertEqual(self.scan('gcash.ph?ref=1', .5)['status'], 'TRUSTED_DOMAIN_MATCH')

    def test_url_score_is_bounded_and_http_signal(self):
        score, flags = score_url('http://gcaash.xyz', lambda _: 404)
        self.assertEqual(score, 40)
        self.assertTrue(any('404' in flag for flag in flags))
        self.assertEqual(score_url('https://normal.example', lambda _: 200)[0], 0)

    def test_invalid_probability_rejected(self):
        for probability in [float('nan'), -1, 1.1]:
            with self.assertRaises(ValueError): self.scan('normal message', probability)


if __name__ == '__main__': unittest.main()
