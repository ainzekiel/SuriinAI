"""Structured automatic scans. Registry/URL inputs are always authored target text."""
import os
import math
from .pipeline import RiskPipeline, extract_links
from .grounded_reasoning import credential_followup

PIPELINE_VERSION = 'conversation-v1:xlmr_v7_seed42'
KEYS = ('request_id', 'conversation_id', 'target_message_id', 'target_revision', 'context_version')


def validate(data):
    if not isinstance(data, dict) or any(not isinstance(data.get(k), str) or not data[k] or len(data[k]) > 2048 for k in KEYS):
        raise ValueError('Missing or invalid conversation identity')
    if data.get('pipeline_version') != PIPELINE_VERSION:
        raise ValueError('Unsupported conversation pipeline version')
    target = data.get('target')
    if not isinstance(target, dict) or target.get('direction') != 'incoming':
        raise ValueError('Automatic targets must be attributed incoming messages')
    context = data.get('context', [])
    if not isinstance(context, list) or len(context) > 8:
        raise ValueError('At most eight preceding messages are allowed')
    for record in [target] + context:
        if not isinstance(record, dict) or not isinstance(record.get('text'), str) or not record['text'].strip() or len(record['text']) > 50000:
            raise ValueError('Invalid message text')
        if not isinstance(record.get('sender_id'), str) or record['sender_id'] in ('', 'unknown') and record is target:
            raise ValueError('Target sender is required')
        if record.get('direction') not in ('incoming', 'outgoing', 'unknown'):
            raise ValueError('Invalid direction')
    if target.get('message_id') != data['target_message_id'] or target.get('revision') != data['target_revision']:
        raise ValueError('Target identity mismatch')
    if any(r.get('message_id') == data['target_message_id'] for r in context):
        raise ValueError('Context must exclude target')
    orders = [r.get('order') for r in context + [target]]
    if any(not isinstance(n, (int, float)) or not math.isfinite(n) for n in orders) or any(a >= b for a, b in zip(orders, orders[1:])):
        raise ValueError('Context must precede the target in order')
    return target, context


def prepare(model, target, context, experimental=False, sender_context=False):
    tokenizer = model.tokenizer
    budget = model.metadata['max_length']
    prefix = getattr(model, 'target_prefix', '')
    count = lambda text: len(tokenizer.encode(prefix + text, add_special_tokens=True))
    text = target['text']
    info = dict(inference_mode='experimental_context' if experimental else 'target_only',
                context_used=False, included_context_count=0, truncation_status='none',
                conversational_capability='not_validated', target_coverage='complete')
    if count(text) > budget:
        # Deterministic prefix fallback: do not imply full coverage or model validation of window aggregation.
        tokens = tokenizer.encode(text, add_special_tokens=False)
        text = tokenizer.decode(tokens[:budget - tokenizer.num_special_tokens_to_add(pair=False)], skip_special_tokens=True)
        while text and count(text) > budget:
            text = text[:-1]
        info.update(truncation_status='target_prefix_only', target_coverage='partial')
        return text, info
    if sender_context:
        for record in reversed(context):
            if record['direction'] != 'incoming' or record['sender_id'] != target['sender_id']:
                continue
            candidate = record['text'] + ' ' + text
            if count(candidate) > budget:
                info['truncation_status'] = 'context_budget_limited'
                break
            text = candidate
            info['included_context_count'] += 1
        info.update(inference_mode='sender_context',
                    context_used=info['included_context_count'] > 0)
        return text, info
    if not experimental:
        return text, info
    formatted = 'TARGET_OTHER: ' + text
    if count(formatted) > budget:
        info['truncation_status'] = 'context_omitted_for_target'
        return text, info
    speakers = {}
    def turn(record):
        if record['direction'] == 'outgoing':
            speaker = 'SELF'
        elif record['direction'] == 'unknown':
            speaker = 'UNKNOWN'
        else:
            speaker = speakers.setdefault(record['sender_id'], 'OTHER_' + str(len(speakers) + 1))
        return speaker + ': ' + record['text']
    turns = [turn(r) for r in context]
    for preceding in reversed(turns):
        candidate = preceding + '\n' + formatted
        if count(candidate) > budget:
            info['truncation_status'] = 'context_budget_limited'
            break
        formatted = candidate
        info['included_context_count'] += 1
    info['context_used'] = info['included_context_count'] > 0
    return formatted, info


def scan_conversation(data, db, model, url_scorer=None, ai_threshold=None):
    target, context = validate(data)
    if model is None:
        raise RuntimeError('Model unavailable')
    # Concatenation classifiers cannot attribute a verdict to a new target.
    # Context is enabled only for an explicit target-aware model adapter.
    capable = model.metadata.get('supports_target_context') is True and callable(getattr(model, 'predict_target', None))
    formatted, info = prepare(model, target, [])
    included = []
    if capable and data.get('inference_mode') != 'target_only' and info['target_coverage'] == 'complete':
        used = len(model.tokenizer.encode(formatted, add_special_tokens=True))
        for record in reversed(context):
            if record['direction'] != 'incoming' or record['sender_id'] != target['sender_id']:
                continue
            size = len(model.tokenizer.encode(record['text'], add_special_tokens=True))
            if used + size > model.metadata['max_length']:
                info['truncation_status'] = 'context_budget_limited'
                break
            included.insert(0, record)
            used += size
    supporting = []
    def predict(_):
        if not included:
            return model.predict(formatted)
        analysis = model.predict_target(target={**target, 'text': formatted}, context=included)
        if analysis.get('target_message_id') != target['message_id']:
            raise ValueError('Context model did not identify the assessed target')
        allowed = {r['message_id']: r for r in included + [target]}
        for key in ('evidence', 'indicators'):
            analysis[key] = [item for item in analysis.get(key, [])
                             if item.get('source_message_id') in allowed
                             and item.get('text') and item['text'] in allowed[item['source_message_id']]['text']]
        supported_ids = {item['source_message_id'] for key in ('evidence', 'indicators') for item in analysis[key]}
        supporting.extend(mid for mid in analysis.get('supporting_message_ids', []) if mid in supported_ids)
        used = analysis.get('included_context_count', len(included))
        if used < len(included):
            info['truncation_status'] = 'context_budget_limited'
        info.update(context_used=bool(used), included_context_count=used,
                    inference_mode='supported_context' if used else 'target_only', conversational_capability='target_aware')
        return analysis
    kwargs = {'url_scorer': url_scorer} if url_scorer else {}
    def prior_code_request():
        # Only link immediately adjacent turns that the model actually consumed.
        # An intervening reply can change what "send it" refers to.
        if not info['context_used'] or not included or included[-1] is not context[-1]:
            return False
        previous = included[-1]
        if not credential_followup(target['text'], previous['text']):
            return False
        supporting.append(previous['message_id'])
        return True

    result = RiskPipeline(db, predict, ai_threshold=ai_threshold, **kwargs).scan(
        target['text'], prior_code_request=prior_code_request)
    if result['nlp_skipped']:
        info.update(context_used=False, included_context_count=0, truncation_status='nlp_not_run', target_coverage='nlp_not_run')
    source = dict(source_message_id=data['target_message_id'], source_sender_id=target['sender_id'])
    for key in ('evidence', 'indicators', 'registry_matches'):
        result[key] = [{**item, **source} if not info['context_used'] or key == 'registry_matches'
                       else {**item, 'source_sender_id': target['sender_id']} for item in result[key]]
    if result['nlp_analysis']:
        result['nlp_analysis'].update(evidence=result['evidence'], indicators=result['indicators'])
    result['url_findings'] = [dict(url=url, domain=domain, **source) for url, domain in extract_links(target['text'])]
    result.update(info, **{k: data[k] for k in KEYS}, pipeline_version=PIPELINE_VERSION, success=True)
    result['analysis_scope'] = 'target_message'
    result['supporting_message_ids'] = list(dict.fromkeys([target['message_id']] + supporting))
    return result
