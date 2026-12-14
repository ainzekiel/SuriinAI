"""List overrides apply to actionable links; entity mentions require NLP context."""
import math
from datetime import datetime, timezone
import re
from urllib.parse import urlsplit
from .url_scanner import score_url
from .contextual_signals import contextual_finding
from .grounded_reasoning import explain

LINK = re.compile(r'(?<![\w@])(?:https?://[^\s<>"\x27]+|(?:(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:[/?#][^\s<>"\x27]*)?)(?![\w@])', re.I)


def extract_links(text):
    links = []
    for match in LINK.finditer(text):
        url = match.group().rstrip('.,;:!?)}')
        # Preserve an IPv6 closing bracket, but remove a prose wrapper bracket.
        if url.endswith(']') and '[' not in url:
            url = url[:-1]
        domain = ''
        try:
            parsed = urlsplit(url if '://' in url else 'https://' + url)
            parsed.port
            if parsed.hostname:
                domain = parsed.hostname.rstrip('.').encode('idna').decode('ascii').lower().removeprefix('www.')
        except (ValueError, UnicodeError):
            pass
        # Retain invalid candidates so they are reported as unavailable, not clear.
        links.append((url, domain))
    return list(dict.fromkeys(links))


def risk_level(score):
    return next(level for ceiling, level in ((20, 'SAFE'), (45, 'LOW'), (70, 'MEDIUM'), (89, 'HIGH'), (100, 'CRITICAL')) if score <= ceiling)


class RiskPipeline:
    def __init__(self, db, predict_probability, url_scorer=score_url, ai_threshold=None):
        self.ai_threshold = ai_threshold
        self.db, self.predict_probability, self.url_scorer = db, predict_probability, url_scorer

    def domain_match(self, table, domain):
        rows = self.db.table(table).filter('domain', '==', domain).limit(1).rows()
        return rows[0].to_dict() if rows else None

    def entity_matches(self, table, text):
        matches = []
        # Stable twenty-row pages; exact phrase boundaries avoid fuzzy false positives.
        for row in self.db.table(table).sort('id').all_rows():
            record = row.to_dict()
            if record.get('record_type') == 'consumer_warning' or (record.get('data') or {}).get('record_type') == 'consumer_warning':
                continue
            name = record.get('entity_name', '').strip()
            if name and re.search(r'(?<!\w)' + re.escape(name).replace(r'\ ', r'\s+') + r'(?!\w)', text, re.I):
                matches.append(record)
        return matches

    def entity_context(self, text, name):
        """Conservative local context; a mention or model score alone is not solicitation."""
        contexts = []
        pattern = r'(?<!\w)' + re.escape(name).replace(r'\ ', r'\s+') + r'(?!\w)'
        for match in re.finditer(pattern, text, re.I):
            # Keep warning language in a different sentence from masking a later request.
            left = re.split(r'[.!?]\s+|[\r\n]+', text[:match.start()])[-1][-180:]
            right = re.split(r'[.!?]\s+|[\r\n]+', text[match.end():])[0][:220]
            local = left + name + right
            warning = re.search(r"\b(avoid|beware|warning|reported|read about|news about|huwag|iwasan|babala)\b|\b(?:do not|don't|never)\s+(?:invest|pay|send|join|trust|click|deposit|transfer|enter)\b", local, re.I)
            request = re.search(r"\b(invest(?: with| in)?|send (?:your |us |me )?(?:money|payment|otp|password)|pay(?: a| the| now)|deposit|transfer|enter (?:your )?(?:otp|password)|claim (?:your |the )?prize|join (?:our|us)|verify (?:your )?account)\b", local, re.I)
            contexts.append('warning_or_discussion' if warning else 'solicitation' if request else 'mention')
        return 'solicitation' if 'solicitation' in contexts else 'warning_or_discussion' if 'warning_or_discussion' in contexts else 'mention'

    def scan(self, text, *, prior_code_request=None):
        links = extract_links(text)
        pure = len(links) == 1 and text.strip().rstrip('.,;:!?)]}') == links[0][0]
        kind = 'PURE_URL' if pure else 'TEXT_WITH_URL' if links else 'TEXT_ONLY'
        result = {'pipeline_version': 'contextual-risk-v1', 'scanned_at': datetime.now(timezone.utc).isoformat(), 'input_type': kind, 'final_risk_score': 0, 'risk_level': 'SAFE',
                  'status': 'ANALYZED', 'layer_1_override': False, 'nlp_skipped': False, 'url_skipped': False,
                  'breakdown': {'layer_1_list': {'matched': False, 'type': None, 'source': None,
                    'entity_name': None, 'matched_domain': None}, 'layer_2_url_score': 0, 'layer_3_nlp_score': 0},
                  'registry_matches': [], 'model_warning': False, 'model_warning_message': None,
                  'techniques': [], 'evidence': [], 'indicators': [], 'nlp_analysis': None, 'flags': [],
                  'reason': 'Contextual risk analysis', 'scam_category': 'General Analysis',
                  'url_findings': [{'url':url,'domain':domain} for url,domain in links],
                  'checks': {'business':{'status':'completed'},'links':{'status':'not_checked','eligible_count':len(links)},'message':{'status':'not_checked'}}}

        def add_match(record, table, domain=None, context=None):
            entry = {'matched': True, 'type': table.upper(), 'source': record.get('source'),
                     'entity_name': record.get('entity_name'), 'matched_domain': domain,
                     'source_url':record.get('source_url'), 'updated_at':record.get('updated_at'),
                     'match_kind': 'domain' if domain else 'entity', 'context': context}
            result['registry_matches'].append(entry)
            return entry

        # Collect domain AND entity findings, including for messages containing links.
        for _, domain in links:
            if not domain:
                continue
            for table in ('blacklist', 'whitelist'):
                record = self.domain_match(table, domain)
                if record:
                    add_match(record, table, domain)
        for table in ('blacklist', 'whitelist'):
            for record in self.entity_matches(table, text):
                add_match(record, table, context=self.entity_context(text, record['entity_name']))
        matches = result['registry_matches']
        if matches:
            matches.sort(key=lambda m: (m['type'] != 'BLACKLIST', m['match_kind'] != 'domain'))
            result['breakdown']['layer_1_list'] = matches[0]

        def finish(score):
            result.update(final_risk_score=score, risk_level=risk_level(score))
            advisory = any(m['type'] == 'BLACKLIST' for m in matches)
            result['display_status'] = ('critical' if result['risk_level'] == 'CRITICAL' else
                'warning' if result['risk_level'] in ('MEDIUM', 'HIGH') or result['model_warning'] or advisory else 'safe')
            if result['nlp_analysis']: result['checks']['message']['status']='completed'
            analysis = result['nlp_analysis']
            if analysis and analysis.get('model_version') == 'xlmr_v7_seed42_fp32_testing':
                grounded = explain(text, analysis, bool(prior_code_request and prior_code_request()))
                allowed = set(grounded['supported_signs'])
                unsupported = {'Predicted tactic: ' + t['label'] for t in analysis['techniques']
                               if t['name'] not in allowed}
                result['flags'] = [f for f in result['flags'] if f not in unsupported]
                analysis = dict(analysis, grounded_reasoning=grounded, explanation=grounded['reason'])
                if result['reason'] == result['nlp_analysis']['explanation']:
                    result['reason'] = grounded['reason']
                result['nlp_analysis'] = analysis
            result['explanation'] = result['reason']
            if result['nlp_analysis'] and 'contextual_signal' not in result['breakdown'] and result['reason'] != result['nlp_analysis']['explanation']:
                result['explanation'] += ' ' + result['nlp_analysis']['explanation']
            return result

        malicious_domain = next((m for m in matches if m['type'] == 'BLACKLIST' and m['match_kind'] == 'domain'), None)
        if malicious_domain:
            reason = f"Contains a link to a registry-listed malicious domain ({malicious_domain['matched_domain']})."
            result.update(status='BLACKLISTED', layer_1_override=True, nlp_skipped=True, url_skipped=True,
                          reason=reason, scam_category='Official Advisory Match', flags=[reason])
            return finish(100)

        assessments = [self.url_scorer(url) for url, _ in links]
        result['checks']['links']['status'] = 'completed' if links else 'no_links'
        result['url_assessments'] = [{'url':url,'domain':domain,'score':score,'flags':flags} for (url,domain),(score,flags) in zip(links,assessments)]
        malformed = any(not domain for _, domain in links)
        pattern_found = any(score > 0 for score, _ in assessments)
        if links:
            result['checks']['links'].update(
                status='unavailable' if malformed else 'completed',
                label=('Suspicious URL patterns found' if pattern_found else
                       'Link check unavailable' if malformed else
                       'No suspicious URL patterns found—safety not guaranteed.'),
                detail=('One or more links could not be parsed. ' if malformed else '') +
                       'Local URL rules only; destinations were not visited. Patterns are not proof of a scam.')
        url_score = min(40, max(0, max((score for score, _ in assessments), default=0)))
        result['flags'] = list(dict.fromkeys(flag for _, flags in assessments for flag in flags))
        result['breakdown']['layer_2_url_score'] = url_score
        trusted_domain = next((m for m in matches if m['type'] == 'WHITELIST' and m['match_kind'] == 'domain'), None)
        if pure and trusted_domain:
            result.update(status='TRUSTED_DOMAIN_MATCH', nlp_skipped=True,
                reason='Trusted-domain match. This checks the hostname only; it does not verify the page or sender.',
                scam_category='Trusted-domain match')
            return finish(url_score)

        analysis = self.predict_probability(text)
        probability = float(analysis['scam_probability'] if isinstance(analysis, dict) else analysis)
        if not math.isfinite(probability) or not 0 <= probability <= 1:
            raise ValueError('NLP score must be between zero and one')
        threshold = self.ai_threshold
        if threshold is not None:
            if isinstance(threshold, bool) or not isinstance(threshold, (int, float)) or not 0 <= threshold <= 100:
                raise ValueError('Invalid platform AI threshold')
            if isinstance(analysis, dict):
                analysis = {**analysis, 'is_scam': probability >= threshold / 100,
                            'scam_threshold': threshold / 100, 'threshold_source': 'platform'}
                explanation = analysis.get('explanation','')
                analysis['explanation'] = re.sub(r'^NLP model score:.*?(?= Category prediction:|$)', f"NLP model score: {probability*100:.0f}/100; {'meets' if analysis['is_scam'] else 'below'} the platform warning threshold ({threshold:g}/100).", explanation)
        if isinstance(analysis, dict):
            # The deployed engine reads this flag from its saved quantized threshold.
            result.update(nlp_analysis=analysis, model_warning=bool(analysis['is_scam']),
                          scam_type=analysis['scam_type'], scam_category=analysis['scam_category'],
                          techniques=analysis['techniques'], evidence=analysis['evidence'],
                          indicators=analysis.get('indicators', []), reason=analysis['explanation'])
            result['flags'].extend('Predicted tactic: ' + tactic['label'] for tactic in analysis['techniques'])
        if result['model_warning']:
            result['model_warning_message'] = 'Suspicious text detected—verify before acting.'
        nlp_score = round(probability * 100)
        result['breakdown']['layer_3_nlp_score'] = nlp_score
        score = min(100, nlp_score + url_score)

        black_entities = [m for m in matches if m['type'] == 'BLACKLIST' and m['match_kind'] == 'entity']
        black_entity = next((m for m in black_entities if m['context'] == 'solicitation'), black_entities[0] if black_entities else None)
        white_entity = next((m for m in matches if m['type'] == 'WHITELIST' and m['match_kind'] == 'entity'), None)
        if black_entity:
            name = black_entity['entity_name']
            if black_entity['context'] == 'solicitation' and result['model_warning']:
                score = 100
                result.update(status='BLACK_LISTED_ENTITY_SCAM', layer_1_override=True,
                    reason=f'Solicitation involving registry-listed entity ({name}), with an NLP warning.')
            else:
                result.update(status='INFORMATIONAL_WARNING',
                    reason=f'Registry-listed entity mentioned ({name}). A mention alone does not establish a scam attempt.')
            result['flags'].append(result['reason'])
        elif white_entity and white_entity['context'] == 'solicitation' and result['model_warning']:
            result.update(status='BRAND_IMPERSONATION_RISK',
                reason=f"Possible impersonation involving {white_entity['entity_name']}. The entity name does not authenticate the sender.")
            result['flags'].append(result['reason'])
        elif white_entity:
            result['flags'].append('Registry entity-name match; sender identity is unverified.')
        if trusted_domain:
            result['flags'].append('Trusted-domain match; this does not authenticate the sender or clear the message.')
        finding = contextual_finding(text)
        if finding:
            result['flags'].append(finding.reason)
            result['checks']['message']['findings'] = [finding.reason]
            result['breakdown']['contextual_signal'] = finding.category
            if not result['layer_1_override']:
                result.update(reason=finding.reason, scam_type=finding.category,
                              scam_category=finding.category.replace('_', ' ').capitalize())
            # Independent of the raw model probability and its configured threshold.
            score = max(score, 71)
        return finish(score)
