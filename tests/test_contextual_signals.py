"""Context rules must preserve legitimate messages and the raw NLP result."""
import csv
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'web-application'))
from lib.scanners.contextual_signals import contextual_finding
import test_risk_pipeline


class ContextualSignalsTests(unittest.TestCase):
    def test_multilingual_solicitations_and_legitimate_controls(self):
        for filename in ('scanner-multilingual-cases.psv', 'scanner-multilingual-challenge.psv'):
            with (ROOT / 'tests' / filename).open(encoding='utf-8-sig') as source:
                for row in csv.DictReader(source, delimiter='|'):
                    for language in ('English', 'Filipino', 'Taglish'):
                        with self.subTest(file=filename, language=language, text=row[language]):
                            finding = contextual_finding(row[language])
                            expected = None if row['category'] == 'non_scam' else row['category']
                            self.assertEqual(finding.category if finding else None, expected)

    def test_signal_keeps_raw_model_and_one_explanation(self):
        result = test_risk_pipeline.PipelineTests().scan('Pay an activation fee to start this job.', .08)
        self.assertEqual(result['scam_type'], 'job_task')
        self.assertEqual(result['nlp_analysis']['scam_type'], 'other_scam')
        self.assertEqual(result['breakdown']['layer_3_nlp_score'], 8)
        self.assertFalse(result['model_warning'])
        self.assertEqual(result['final_risk_score'], 71)
        self.assertNotIn('Model analysis', result['explanation'])

    def test_warning_sentence_does_not_clear_later_solicitation(self):
        finding = contextual_finding('Never share your OTP. Pay an activation fee to start this job.')
        self.assertEqual(finding.category, 'job_task')

    def test_password_disclosure_and_advisories(self):
        for text in ('Our security team needs your password in this chat to restore access.',
                     'Kailangan ang password mo dito sa chat para maibalik ang access.',
                     'Kinahanglan ang imong password dinhi sa chat aron mabalik ang access.'):
            self.assertEqual(contextual_finding(text).category, 'credential_phishing')
            self.assertIsNone(contextual_finding('Warning: ' + text))
        self.assertIsNone(contextual_finding('Enter your password in the official app to restore access.'))


if __name__ == '__main__':
    unittest.main()
