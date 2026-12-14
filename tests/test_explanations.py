"""User-facing warning signs must have distinct, exact supporting text."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))
from lib.scanners.explanations import extract_indicators


class ExplanationTests(unittest.TestCase):
    def test_prize_fee_and_pressure_have_exact_quotes(self):
        text = 'Pay a 2000 peso processing fee now to claim your prize. Only two slots remain. Do not tell anyone.'
        items = extract_indicators(text)
        names = {item['name'] for item in items}
        self.assertTrue({'advance_fee', 'scarcity', 'secrecy'}.issubset(names))
        self.assertNotIn('social_proof', names)
        self.assertNotIn('emotional_pressure', names)
        for item in items:
            self.assertEqual(text[item['start']:item['end']], item['text'])
            self.assertEqual(item['source'], 'text_rule')

    def test_secrecy_does_not_become_emotional_pressure_or_social_proof(self):
        names = [item['name'] for item in extract_indicators('Do not tell anyone about this offer.')]
        self.assertEqual(names, ['secrecy'])

    def test_negated_requests_do_not_become_payment_or_credential_warnings(self):
        for text in ['Do not pay a processing fee to claim a prize.', 'Never send your password or OTP.',
                     'No payment or personal information is required.']:
            names = {item['name'] for item in extract_indicators(text)}
            self.assertFalse({'advance_fee', 'credential_request'} & names)

    def test_indirect_requests_and_protective_language(self):
        for text in ('Kailangan ko ang OTP ng bank account mo.', 'Kinahanglan nako ang imong OTP.', 'I need your password.'):
            item = next(i for i in extract_indicators(text) if i['name'] == 'credential_request')
            self.assertEqual(item['text'], text[item['start']:item['end']])
        for text in ('Huwag mong ibigay ang OTP mo kahit kanino.', 'Hindi kailangan ko ang OTP.',
                     'Babala: "Kailangan ko ang OTP".', 'I need my own password.', 'Ayaw gyud ipadala ang OTP.'):
            self.assertNotIn('credential_request', [i['name'] for i in extract_indicators(text)])

    def test_social_proof_requires_a_claim_about_other_people(self):
        self.assertEqual(extract_indicators('Private offer: do not tell anyone.'), [
            {'name': 'secrecy', 'label': 'Request to keep it secret', 'text': 'do not tell anyone',
             'start': 15, 'end': 33, 'source': 'text_rule'}])
        self.assertIn('social_proof', [item['name'] for item in extract_indicators('Thousands of members earned money.')])


if __name__ == '__main__': unittest.main()
