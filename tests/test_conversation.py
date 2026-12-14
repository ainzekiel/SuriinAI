import os
import ast
from pathlib import Path
from datetime import datetime, timezone
import unittest
from unittest.mock import patch
from test_risk_pipeline import Store
from lib.scanners.conversation import scan_conversation, prepare, PIPELINE_VERSION


class Tokenizer:
    def encode(self, text, add_special_tokens=True):
        return text.split() + (['<s>', '</s>'] if add_special_tokens else [])
    def decode(self, tokens, **kwargs): return ' '.join(tokens)
    def num_special_tokens_to_add(self, **kwargs): return 2


class Model:
    tokenizer = Tokenizer()
    metadata = {'max_length': 16}
    def predict(self, text):
        self.seen = text
        return {'scam_probability': .01, 'is_scam': False, 'scam_type': 'non_scam',
                'scam_category': 'Non scam', 'techniques': [], 'evidence': [], 'indicators': [], 'explanation': 'Model analysis'}


def payload(text='Thanks'):
    return dict(request_id='req', conversation_id='a', target_message_id='2', target_revision='r',
                context_version='ctx', pipeline_version=PIPELINE_VERSION,
                target=dict(message_id='2', revision='r', sender_id='bob', direction='incoming', text=text, order=2),
                context=[dict(message_id='1', sender_id='self', direction='outgoing', text='Invest with Bad Corp https://bad.xyz', order=1)])


class ConversationTests(unittest.TestCase):
    def test_sender_context_excludes_other_speakers(self):
        data = payload('Send your OTP')
        data['inference_mode'] = 'sender_context'
        data['context'] = [
            dict(message_id='0', sender_id='self', direction='outgoing', text='My private reply', order=0),
            dict(message_id='1', sender_id='bob', direction='incoming', text='Your account will expire', order=1),
        ]
        model = Model()
        result = scan_conversation(data, Store(), model)
        self.assertEqual(model.seen, 'Send your OTP')
        self.assertFalse(result['context_used'])
        self.assertEqual(result['analysis_scope'], 'target_message')

    def test_self_url_and_entity_cannot_contribute(self):
        model = Model()
        result = scan_conversation(payload(), Store(), model, lambda _: self.fail('Historical URL scored'))
        self.assertEqual(result['breakdown']['layer_2_url_score'], 0)
        self.assertEqual(result['registry_matches'], [])
        self.assertFalse(result['context_used'])
        self.assertEqual(model.seen, 'Thanks')
        self.assertEqual(result['inference_mode'], 'target_only')

    def test_incoming_link_has_source(self):
        result = scan_conversation(payload('See https://bad.xyz'), Store(), Model())
        self.assertEqual(result['final_risk_score'], 100)
        self.assertEqual(result['url_findings'][0]['source_sender_id'], 'bob')
        self.assertFalse(result['context_used'])

    def test_experimental_requires_explicit_server_opt_in(self):
        data = payload(); data['inference_mode'] = 'experimental_context'
        with patch.dict(os.environ, {'SURIIN_EXPERIMENTAL_CONTEXT': '0'}):
            self.assertEqual(scan_conversation(data, Store(), Model())['inference_mode'], 'target_only')
        with patch.dict(os.environ, {'SURIIN_EXPERIMENTAL_CONTEXT': '1'}):
            result = scan_conversation(data, Store(), Model())
        self.assertFalse(result['context_used'])
        self.assertEqual(result['breakdown']['layer_2_url_score'], 0)
        self.assertEqual(result['conversational_capability'], 'not_validated')

    def test_capable_model_attributes_payment_and_does_not_flag_later_thanks(self):
        class TargetModel(Model):
            metadata = {'max_length': 100, 'supports_target_context': True}
            def predict_target(self, target, context):
                finding = target['text'] == 'Pay a fee'
                return {**self.predict(target['text']), 'target_message_id':target['message_id'],
                        'is_scam':finding, 'scam_probability':.9 if finding else .01,
                        'supporting_message_ids':['1'] if finding else [],
                        'indicators':[{'source_message_id':'1', 'text':'You won a prize', 'name':'advance_fee'}] if finding else []}
        data=payload('Pay a fee'); data['inference_mode']='supported_context'
        data['context']=[dict(message_id='1', sender_id='bob',direction='incoming',text='You won a prize',order=1)]
        result=scan_conversation(data,Store(),TargetModel())
        self.assertTrue(result['context_used'])
        self.assertTrue(result['model_warning'])
        self.assertEqual(result['supporting_message_ids'],['2','1'])
        self.assertEqual(result['indicators'][0]['source_message_id'],'1')
        data['target']['text']='Thanks'
        result=scan_conversation(data,Store(),TargetModel())
        self.assertFalse(result['model_warning'])
        self.assertEqual(result['supporting_message_ids'],['2'])

    def test_budget_keeps_target_and_nearest_complete_turns(self):
        data = payload('this is the target')
        data['context'][0]['text'] = 'word ' * 40
        formatted, info = prepare(Model(), data['target'], data['context'], True)
        self.assertIn('this is the target', formatted)
        self.assertEqual(info['included_context_count'], 0)
        self.assertLessEqual(len(Model.tokenizer.encode(formatted)), 16)
        data['target']['text'] = 'word ' * 40
        formatted, info = prepare(Model(), data['target'], data['context'], True)
        self.assertEqual(info['target_coverage'], 'partial')
        self.assertLessEqual(len(Model.tokenizer.encode(formatted)), 16)

    def test_future_context_and_wrong_target_rejected(self):
        data = payload(); data['context'][0]['order'] = 3
        with self.assertRaises(ValueError): scan_conversation(data, Store(), Model())

    def test_isolated_flask_routes_and_manual_url_compatibility(self):
        # Execute the actual route definitions, excluding unrelated scraper startup imports.
        from flask import Flask, request, jsonify
        app = Flask(__name__)
        source = Path('web-application/app.py').read_text(encoding='utf-8')
        tree = ast.parse(source)
        functions = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in ('scan_text', 'scan_conversation_target')]
        scope = dict(app=app, request=request, jsonify=jsonify, get_db=Store, platform_settings=lambda: {},
                     nlp_engine=Model(), predict_scam_analysis=Model().predict,
                     sanitize_scan_text=lambda text: text, datetime=datetime, timezone=timezone,
                     BridgeUnavailableError=ConnectionError)
        exec(compile(ast.Module(body=functions, type_ignores=[]), '<actual scan routes>', 'exec'), scope)
        client = app.test_client()
        response = client.post('/api/scan-conversation', json=payload())
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json['context_used'])
        self.assertEqual(client.post('/api/scan-conversation', json={}).status_code, 400)
        manual = client.post('/api/scan-text', json={'text': 'https://bad.xyz'})
        self.assertEqual(manual.status_code, 200)
        self.assertEqual(manual.json['final_risk_score'], 100)
        data = payload(); data['target']['direction'] = 'outgoing'
        with self.assertRaises(ValueError): scan_conversation(data, Store(), Model())

if __name__ == '__main__': unittest.main()
