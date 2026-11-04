"""Evaluate local scoring on labeled CSV; never contacts the production registry.

URL perturbations reuse each original model output to isolate heuristic weight
effects. They are sensitivity checks, not newly annotated validation examples.
"""
import argparse
import csv
import hashlib
import json
import random
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'web-application'))
from lib.scanners.nlp_engine import NLPModel
from lib.scanners.pipeline import RiskPipeline


class EmptyRegistry:
    def table(self, _): return self
    def filter(self, *_): return self
    def limit(self, _): return self
    def sort(self, _): return self
    def rows(self): return []
    def all_rows(self): return []


def metrics(rows):
    def confusion(key):
        tp = sum(r['label'] and r[key] for r in rows)
        fp = sum(not r['label'] and r[key] for r in rows)
        fn = sum(r['label'] and not r[key] for r in rows)
        tn = sum(not r['label'] and not r[key] for r in rows)
        return {'tp': tp, 'fp': fp, 'fn': fn, 'tn': tn,
                'precision': tp / (tp + fp) if tp + fp else None,
                'recall': tp / (tp + fn) if tp + fn else None,
                'false_positive_rate': fp / (fp + tn) if fp + tn else None}
    return {'model_warning': confusion('model_warning'), 'medium_or_higher': confusion('overall_warning'),
            'extension_alert': confusion('extension_alert')}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--csv', type=Path, default=ROOT / 'web-application/xlmr_int8_linear_v2_retuned_deploy/validation_examples.csv')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    examples = list(csv.DictReader(args.csv.open(encoding='utf-8-sig', newline='')))
    model = NLPModel(ROOT / 'web-application/xlmr_int8_linear_v2_retuned_deploy')
    registry = EmptyRegistry()
    rows = []
    analyses = []
    for index, example in enumerate(examples):
        text = example['text']
        label = int(example['scam_label'])
        if label not in (0, 1): raise ValueError('scam_label must be zero or one')
        analysis = model.predict(text)
        result = RiskPipeline(registry, lambda _: analysis).scan(text)
        rows.append({'id': example.get('id', str(index)), 'label': label,
                     'model_score': analysis['scam_probability'], 'model_warning': result['model_warning'],
                     'risk_score': result['final_risk_score'], 'risk_level': result['risk_level'],
                     'overall_warning': result['risk_level'] in ('MEDIUM', 'HIGH', 'CRITICAL'),
                     'extension_alert': result['display_status'] in ('warning', 'critical')})
        analyses.append(analysis)
        if (index + 1) % 50 == 0:
            print(f'Analyzed {index + 1}/{len(examples)} validation examples', flush=True)

    scenarios = {
        'http': 'http://ordinary.example',
        'shortener': 'https://bit.ly/example',
        'domain_extension': 'https://ordinary.xyz',
        'http_shortener': 'http://bit.ly/example',
        'http_domain_extension': 'http://ordinary.xyz',
        'lookalike': 'https://gcash-login.example',
    }
    sensitivity = {}
    for name, url in scenarios.items():
        perturbed = []
        for example, analysis, original in zip(examples, analyses, rows):
            # Frozen NLP outputs make URL point effects directly comparable.
            result = RiskPipeline(registry, lambda _: analysis).scan(example['text'] + ' ' + url)
            assert result['final_risk_score'] >= original['risk_score']
            perturbed.append({**original, 'risk_score': result['final_risk_score'],
                'overall_warning': result['risk_level'] in ('MEDIUM', 'HIGH', 'CRITICAL'),
                'extension_alert': result['display_status'] in ('warning', 'critical')})
        sensitivity[name] = {'url_points': result['breakdown']['layer_2_url_score'], **metrics(perturbed)}
    # Also rerun inference on actual linked benign text, rather than only freezing p.
    benign_indices = [i for i, row in enumerate(rows) if row['label'] == 0]
    sample_indices = random.Random(42).sample(benign_indices, min(20, len(benign_indices)))
    actual_linked = {}
    for name, url in scenarios.items():
        if name == 'lookalike': continue  # This URL deliberately impersonates a brand.
        linked_rows = []
        for index in sample_indices:
            text = examples[index]['text'] + ' ' + url
            result = RiskPipeline(registry, model.predict).scan(text)
            linked_rows.append({'id': rows[index]['id'], 'label': 0,
                'model_warning': result['model_warning'], 'risk_score': result['final_risk_score'],
                'overall_warning': result['risk_level'] in ('MEDIUM', 'HIGH', 'CRITICAL'),
                'extension_alert': result['display_status'] in ('warning', 'critical')})
        actual_linked[name] = {'examples': len(linked_rows), 'metrics': metrics(linked_rows),
                              'results': linked_rows}
        print(f'Checked actual NLP + URL scoring for {name}: {len(linked_rows)} benign examples', flush=True)
    report = {'dataset': str(args.csv.resolve()), 'dataset_sha256': hashlib.sha256(args.csv.read_bytes()).hexdigest(),
              'examples': len(rows), 'labels': dict(Counter(r['label'] for r in rows)),
              'sources': dict(Counter(e.get('source', 'unspecified') for e in examples)),
              'annotation_status': dict(Counter(e.get('annotation_status', 'unspecified') for e in examples)),
              'registry': 'empty controlled registry; no live database tested',
              'scam_threshold': model.metadata['thresholds'][0],
              'base_metrics': metrics(rows), 'url_weight_sensitivity': sensitivity,
              'actual_linked_benign_checks': actual_linked,
              'limitations': ['Synthetic unreviewed labels are not a real-world performance guarantee.',
                             'URL perturbations hold model outputs fixed to isolate URL weights.',
                             'These examples may be the same validation set used to choose model thresholds; no independent test set was verified.'],
              'results': rows}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({'examples': len(rows), 'base_metrics': metrics(rows),
        'actual_linked_benign_false_alerts': {name: data['metrics']['extension_alert']['fp'] for name, data in actual_linked.items()},
        'output': str(args.output)}, indent=2), flush=True)


if __name__ == '__main__':
    main()
