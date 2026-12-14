"""Offline URL signals and default pipeline integration."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))
from lib.scanners.url_scanner import (score_url, PROTECTED_TARGETS,
                                      SUSPICIOUS_TLDS, LINK_SHORTENERS)
from lib.scanners.pipeline import RiskPipeline
from test_risk_pipeline import Store


class URLScannerTests(unittest.TestCase):
    def test_official_domains_and_subdomains(self):
        for domains in PROTECTED_TARGETS.values():
            for domain in domains:
                for host in (domain, 'login.' + domain, 'WWW.' + domain.upper() + '.'):
                    with self.subTest(host=host):
                        self.assertEqual(score_url('https://' + host), (0, []))

    def test_all_suspicious_tlds(self):
        for tld in SUSPICIOUS_TLDS:
            with self.subTest(tld=tld):
                self.assertEqual(score_url('https://ordinary' + tld)[0], 10)

    def test_all_shorteners(self):
        for domain in LINK_SHORTENERS:
            with self.subTest(domain=domain):
                self.assertEqual(score_url('https://' + domain + '/abc')[0], 5)
        self.assertEqual(score_url('https://bit.ly.evil.example')[0], 0)

    def test_transport_and_ip_literals(self):
        self.assertEqual(score_url('http://ordinary.example')[0], 10)
        self.assertEqual(score_url('https://8.8.8.8')[0], 20)
        self.assertEqual(score_url('http://[2001:db8::1]')[0], 30)

    def test_brand_impersonation_and_lookalikes(self):
        for url in ('https://gcaash.com', 'https://gcash-login.com',
                    'https://gcash.ph.evil.com', 'https://maya.evil.com',
                    'https://paymaya-login.com'):
            with self.subTest(url=url):
                self.assertEqual(score_url(url)[0], 20)
        self.assertEqual(score_url('https://ordinary.example/gcash?brand=bdo')[0], 0)
        self.assertEqual(score_url('https://insect.example')[0], 0)
        self.assertEqual(score_url('https://sec-login.example')[0], 20)

    def test_cap_and_normalization(self):
        self.assertEqual(score_url('http://gcash-login.xyz')[0], 40)
        self.assertEqual(score_url('GCASH.PH')[0], 0)
        self.assertEqual(score_url('//gcash.ph')[0], 0)
        self.assertEqual(score_url('https://gcash.ph@evil.xyz')[0], 10)

    def test_invalid_inputs_do_not_crash(self):
        for url in ('', None, 'https://[broken', 'https://ordinary.com:bad', 'ftp://gcash.ph'):
            with self.subTest(url=url):
                score, flags = score_url(url)
                self.assertEqual(score, 0)
                self.assertIsInstance(flags, list)

    def test_default_has_no_network_access(self):
        with patch('socket.getaddrinfo', side_effect=AssertionError('DNS invoked')), \
             patch('socket.create_connection', side_effect=AssertionError('HTTP invoked')):
            self.assertEqual(score_url('http://gcash-login.xyz')[0], 40)

    def test_pipeline_uses_default_engine_and_riskiest_link(self):
        result = RiskPipeline(Store(), lambda _: .5).scan(
            'Visit https://ordinary.example and http://gcash-login.xyz')
        self.assertEqual(result['breakdown']['layer_2_url_score'], 40)
        self.assertEqual(result['breakdown']['layer_3_nlp_score'], 50)
        self.assertEqual(result['final_risk_score'], 90)
        self.assertTrue(any('gcash' in flag for flag in result['flags']))

    def test_weak_signals_alone_do_not_create_a_scam_warning(self):
        for url in ('http://ordinary.example', 'https://bit.ly/demo', 'https://ordinary.xyz'):
            with self.subTest(url=url):
                result = RiskPipeline(Store(), lambda _: 0).scan(url)
                self.assertLessEqual(result['final_risk_score'], 10)
                self.assertFalse(result['model_warning'])
                self.assertEqual(result['display_status'], 'safe')
                self.assertEqual(result['checks']['links']['label'], 'Suspicious URL patterns found')
                self.assertTrue(any('alone' in f or 'legitimate sites' in f for f in result['flags']))

    def test_ordinary_links_do_not_dilute_fixed_message_scores(self):
        for probability in (.4, .71, .95):
            pipeline = RiskPipeline(Store(), lambda _: probability)
            original = pipeline.scan('Please send money to claim the prize')
            for suffix in (' https://ordinary.example', ' https://gcash.ph',
                           ' https://ordinary.example https://another.example https://ordinary.example'):
                with self.subTest(probability=probability, suffix=suffix):
                    linked = pipeline.scan('Please send money to claim the prize' + suffix)
                    self.assertEqual(linked['final_risk_score'], original['final_risk_score'])
                    self.assertEqual(linked['breakdown']['layer_3_nlp_score'], round(100 * probability))

    def test_malformed_candidates_remain_visible_without_crashing(self):
        for url in ('https://[broken', 'https://ordinary.example:bad', 'https://ordinary.example:99999', 'https:///'):
            with self.subTest(url=url):
                result = RiskPipeline(Store(), lambda _: .8).scan('Read ' + url)
                self.assertEqual(result['final_risk_score'], 80)
                self.assertEqual(result['checks']['links']['status'], 'unavailable')
                self.assertEqual(result['checks']['links']['label'], 'Link check unavailable')

    def test_multiple_links_keep_worst_findings_and_partial_coverage(self):
        result = RiskPipeline(Store(), lambda _: .1).scan(
            'https://ordinary.example https://[broken http://gcash-login.xyz https://ordinary.example')
        self.assertEqual(len(result['url_assessments']), 3)
        self.assertEqual(result['final_risk_score'], 50)
        self.assertEqual(result['checks']['links']['label'], 'Suspicious URL patterns found')
        self.assertEqual(result['checks']['links']['status'], 'unavailable')
        self.assertIn('could not be parsed', result['checks']['links']['detail'])

    def test_clean_label_and_ipv6_literal_in_pipeline(self):
        with patch('socket.getaddrinfo', side_effect=AssertionError('DNS invoked')), \
             patch('socket.create_connection', side_effect=AssertionError('HTTP invoked')):
            pipeline = RiskPipeline(Store(), lambda _: 0)
            self.assertEqual(pipeline.scan('https://ordinary.example')['checks']['links']['label'],
                             'No suspicious URL patterns found—safety not guaranteed.')
            result = pipeline.scan('https://[2001:db8::1]')
            self.assertEqual(result['breakdown']['layer_2_url_score'], 20)
            self.assertIn('Link uses an IP address instead of a domain.', result['flags'])


if __name__ == '__main__':
    unittest.main()
