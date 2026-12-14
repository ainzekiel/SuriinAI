"""Local ONNX multitask classifier. Evidence is lexical support, not attribution."""
import json
import re
import threading
from collections import OrderedDict
from copy import deepcopy
from hashlib import sha256
from pathlib import Path

import numpy as np
from .explanations import extract_indicators


def label(value):
    return value.replace('_', ' ').capitalize()


EVIDENCE_PATTERNS = {
    'urgency': r'\b(now|urgent|immediately|today|hurry|agad|ngayon)\b',
    'fear_threat': r'\b(suspend|suspended|blocked|arrest|penalty|locked|threat)\b',
    'authority_claim': r'\b(bank|official|government|police|support|authorized|bsp|sec)\b',
    'scarcity': r'\b(limited|last chance|few slots|expires|deadline)\b',
    'reward_lure': r'\b(prize|winner|won|bonus|reward|profit|guaranteed|earn|panalo|kita)\b',
    'social_proof': r'\b(everyone|testimonials|members|customers|thousands)\b',
    'emotional_pressure': r'\b(love|trust|family|help me|please help|mahal)\b',
    'secrecy': r'\b(secret|confidential|do not tell|don.t tell|between us|private)\b',
}


class NLPModel:
    def __init__(self, directory):
        import onnxruntime as ort
        from transformers import AutoTokenizer

        directory = Path(directory)
        self.metadata = json.loads((directory / 'task_metadata.json').read_text())
        expected = ['scam'] + ['category:' + c for c in self.metadata['categories']] + [
            'technique:' + t for t in self.metadata['techniques']]
        if self.metadata['logit_order'] != expected or len(self.metadata['thresholds']) != 1 + len(self.metadata['techniques']):
            raise ValueError('Unsupported multitask model metadata')
        self.tokenizer = AutoTokenizer.from_pretrained(str(directory), local_files_only=True)
        self.session = ort.InferenceSession(str(directory / 'model.onnx'), providers=['CPUExecutionProvider'])
        self.lock = threading.Lock()
        self.prediction_cache = OrderedDict()

    def decode(self, logits, text):
        values = np.asarray(logits, dtype=float).reshape(-1)
        if len(values) != len(self.metadata['logit_order']) or not np.isfinite(values).all():
            raise ValueError('Invalid multitask model output')
        categories = self.metadata['categories']
        thresholds = self.metadata['thresholds']
        sigmoid = lambda x: 1 / (1 + np.exp(-np.clip(x, -80, 80)))
        probability = float(sigmoid(values[0]))
        category_logits = values[1:1 + len(categories)]
        scores = np.exp(category_logits - category_logits.max())
        scores /= scores.sum()
        category = int(scores.argmax())
        techniques = [{'name': name, 'label': label(name), 'confidence': float(sigmoid(value))}
                      for name, value, threshold in zip(self.metadata['techniques'], values[1 + len(categories):], thresholds[1:])
                      if float(sigmoid(value)) >= threshold]
        evidence = []
        for technique in techniques:
            pattern = EVIDENCE_PATTERNS.get(technique['name'])
            if not pattern:
                continue
            match = re.search(pattern, text, re.I)
            if match:
                start, end = max(0, match.start() - 70), min(len(text), match.end() + 100)
                evidence.append({'technique': technique['name'], 'text': text[start:end],
                                 'start': start, 'end': end, 'source': 'lexical_support'})
        detected = probability >= thresholds[0]
        explanation = (f"NLP model score: {probability * 100:.0f}/100 "
                       + ("and flags possible scam content." if detected else "(below its detection threshold)."))
        explanation += f" Category prediction: {label(categories[category]).lower()} ({scores[category] * 100:.0f}/100 category score)."
        if techniques:
            explanation += ' Predicted tactics: ' + ', '.join(t['label'].lower() for t in techniques) + '.'
        return {'scam_probability': probability, 'model_score': probability, 'is_calibrated': False, 'is_scam': detected, 'scam_threshold': thresholds[0],
                'scam_type': categories[category], 'scam_category': label(categories[category]),
                'category_confidence': float(scores[category]),
                'category_probabilities': dict(zip(categories, map(float, scores))),
                'techniques': techniques, 'evidence': evidence, 'indicators': extract_indicators(text), 'explanation': explanation,
                'model_version': 'xlmr_int8_linear_v2_retuned_deploy'}

    def predict(self, text):
        # Overlapping windows avoid silently ignoring text after the trained 128-token limit.
        with self.lock:
            key = sha256(text.encode('utf-8')).digest()
            if key in self.prediction_cache:
                self.prediction_cache.move_to_end(key)
                return deepcopy(self.prediction_cache[key])
            encoded = self.tokenizer(text, return_tensors='np', truncation=True,
                                     max_length=self.metadata['max_length'], padding=True,
                                     stride=24, return_overflowing_tokens=True)
            names = {item.name for item in self.session.get_inputs()}
            predictions = []
            for index in range(len(encoded['input_ids'])):
                inputs = {name: np.asarray(encoded[name][index:index + 1], dtype=np.int64) for name in names}
                output = self.session.run(None, inputs)[0]
                offsets = [(s, e) for s, e in encoded.encodings[index].offsets if e > s]
                start, end = min(s for s, _ in offsets), max(e for _, e in offsets)
                prediction = self.decode(output, text[start:end])
                for item in prediction['evidence'] + prediction['indicators']:
                    item['start'] += start
                    item['end'] += start
                predictions.append(prediction)
            result = max(predictions, key=lambda p: p['scam_probability'])
            result['chunks_analyzed'] = len(predictions)
            self.prediction_cache[key] = deepcopy(result)
            while len(self.prediction_cache) > 128:
                self.prediction_cache.popitem(last=False)
            return result
