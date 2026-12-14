"""Adapter for the Suriin v7 experimental FP32 and INT8 packages."""
import numpy as np
from .nlp_engine import NLPModel


class TargetTooLongError(ValueError):
    """Selected text exceeds the v7 input limit."""


class V7TestingModel(NLPModel):
    target_prefix = 'TARGET_OTHER: '

    def __init__(self, directory):
        super().__init__(directory)
        if self.metadata.get('model_version') not in {'xlmr_v7_seed42_fp32_testing', 'xlmr_v7_seed42_int8_testing'}:
            raise ValueError('Expected the v7 seed 42 testing package')
        if set(i.name for i in self.session.get_inputs()) != {
            'input_ids', 'attention_mask', 'target_input_ids', 'target_attention_mask'
        }:
            raise ValueError('Unexpected v7 input contract')

    def predict(self, text):
        return self.predict_target({'text': text}, [])

    def predict_target(self, target, context):
        text = target['text']
        budget = self.metadata['max_length']
        prior = [('SELF' if r['direction'] == 'outgoing' else 'OTHER') + ': ' + r['text']
                 for r in context[-8:]]
        formatted = self.target_prefix + text
        used = 0
        def tokens(value):
            return self.tokenizer(value, return_tensors='np')
        full = tokens(formatted)
        if full['input_ids'].shape[1] > budget:
            raise TargetTooLongError('Target exceeds the v7 token budget. Select a shorter passage.')
        for line in reversed(prior):
            candidate = line + '\n' + formatted
            encoded = tokens(candidate)
            if encoded['input_ids'].shape[1] > budget:
                break
            formatted, full = candidate, encoded
            used += 1
        target_only = tokens(text)
        feeds = {key: full[key].astype(np.int64) for key in ('input_ids', 'attention_mask')}
        feeds.update({'target_' + key: target_only[key].astype(np.int64)
                      for key in ('input_ids', 'attention_mask')})
        logits = self.session.run(['logits'], feeds)[0]
        result = self.decode(logits, text)
        result.update(model_version=self.metadata['model_version'], chunks_analyzed=1, included_context_count=used,
                      target_message_id=target.get('message_id'), supporting_message_ids=[])
        for item in result['evidence'] + result['indicators']:
            item['source_message_id'] = target.get('message_id')
        return result
