"""Decode the actual deployment metadata without loading large model weights."""
import json
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'web-application'))
from lib.scanners.nlp_engine import NLPModel
from test_risk_pipeline import Store
from lib.scanners.pipeline import RiskPipeline


class NLPTests(unittest.TestCase):
    def setUp(self):
        self.engine = NLPModel.__new__(NLPModel)
        self.engine.metadata = json.loads((ROOT / 'web-application/xlmr_int8_linear_v2_retuned_deploy/task_metadata.json').read_text())

    def test_grouped_heads_and_thresholds(self):
        logits = np.full(18, -10.)
        logits[0] = 0  # sigmoid=.5, exceeding the calibrated .4 threshold
        logits[2] = 10  # credential phishing
        logits[10] = 0  # urgency .5 >= .3
        logits[14] = 0  # reward .5 < .75
        text = 'Send your OTP now to verify your account.'
        result = self.engine.decode(logits, text)
        self.assertEqual(result['scam_probability'], .5)
        self.assertTrue(result['is_scam'])
        self.assertEqual(result['scam_type'], 'credential_phishing')
        self.assertEqual([t['name'] for t in result['techniques']], ['urgency'])
        for item in result['evidence'] + result['indicators']:
            self.assertEqual(item['text'], text[item['start']:item['end']])
            self.assertIn(item['source'], ('lexical_support', 'text_rule'))
        scan = RiskPipeline(Store(), lambda _: result).scan(text)
        self.assertEqual(scan['final_risk_score'], 71)  # Independent code-disclosure signal.
        self.assertEqual(scan['breakdown']['layer_3_nlp_score'], 50)
        self.assertEqual(scan['nlp_analysis'], result)
        self.assertEqual(scan['scam_type'], 'credential_phishing')
        self.assertIn('private sign-in code', scan['reason'])

    def test_no_fabricated_evidence(self):
        logits = np.full(18, -10.)
        logits[10] = 10
        result = self.engine.decode(logits, 'A neutral unrelated sentence.')
        self.assertEqual(result['evidence'], [])
        self.assertFalse(result['is_scam'])

    def test_saved_threshold_controls_warning_not_risk_bands(self):
        logits = np.full(18, -10.)
        logits[0] = 0
        self.engine.metadata['thresholds'][0] = .6
        high_threshold = self.engine.decode(logits, 'A message')
        self.assertFalse(high_threshold['is_scam'])
        self.engine.metadata['thresholds'][0] = .3
        low_threshold = self.engine.decode(logits, 'A message')
        self.assertTrue(low_threshold['is_scam'])
        for analysis in [high_threshold, low_threshold]:
            scan = RiskPipeline(Store(), lambda _: analysis).scan('A message')
            self.assertEqual(scan['final_risk_score'], 50)
            self.assertEqual(scan['model_warning'], analysis['is_scam'])

    def test_category_and_tactics_do_not_add_risk_points(self):
        logits = np.zeros(18)
        first = self.engine.decode(logits, 'Send money now')
        logits[2:] = 10
        second = self.engine.decode(logits, 'Send money now')
        for analysis in [first, second]:
            self.assertEqual(RiskPipeline(Store(), lambda _: analysis).scan('Send money now')['final_risk_score'], 50)
        self.assertNotIn('%', second['explanation'])

    def test_invalid_output(self):
        for logits in [np.zeros(2), np.full(18, np.nan)]:
            with self.assertRaises(ValueError):
                self.engine.decode(logits, 'text')


if __name__ == '__main__':
    unittest.main()
