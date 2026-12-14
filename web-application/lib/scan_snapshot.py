"""Bounded, versioned submitted scan assessments. No DOM or platform identity fields."""
import math
import re

KEYS = set("final_risk_score risk_level display_status status explanation reason scam_type scam_category model_warning model_warning_scope nlp_skipped url_skipped input_type layer_1_override registry_matches breakdown layer_1_list layer_2_url_score layer_3_nlp_score matched type source source_url checked_at updated_at entity_name matched_domain match_kind context techniques technique label name score confidence evidence indicators text start end source_message_id source_sender_id nlp_analysis scam_probability model_score is_calibrated is_scam scam_threshold threshold_source category_confidence category_probabilities model_version pipeline_version scanned_at checks business links message findings eligible_count url domain url_findings url_assessments flags detail analysis_scope target_message_id supporting_message_ids context_used included_context_count target_coverage truncation_status inference_mode conversational_capability message_ids assessments".split())

def validate_snapshot(value):
    if value is None:
        return None
    if not isinstance(value, dict) or value.get('version') != 1:
        raise ValueError('Unsupported scan snapshot')
    score = value.get('final_risk_score')
    if isinstance(score, bool) or not isinstance(score, (int, float)) or not math.isfinite(score) or not 0 <= score <= 100:
        raise ValueError('Invalid overall risk score')
    if value.get('risk_level') not in ('SAFE', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'):
        raise ValueError('Invalid recorded risk band')
    def shape(a):
        if not isinstance(a, dict): raise ValueError('Invalid assessment')
        for key in ('registry_matches','url_assessments','techniques','evidence','indicators','assessments'):
            if key in a and (not isinstance(a[key],list) or any(not isinstance(x,dict) for x in a[key])):
                raise ValueError('Invalid assessment findings')
        for key in ('nlp_analysis','checks','breakdown'):
            if a.get(key) is not None and not isinstance(a[key],dict): raise ValueError('Invalid assessment details')
        for check in (a.get('checks') or {}).values():
            if not isinstance(check,dict) or check.get('status') not in ('completed','no_links','not_checked','unavailable','failed','error'):
                raise ValueError('Invalid check outcome')
        for child in a.get('assessments',[]): shape(child)
    shape(value)
    budget = [0]
    def clean(v, depth=0, key=''):
        if depth > 10:
            raise ValueError('Scan snapshot is too deeply nested')
        if isinstance(v, dict):
            return {k: clean(x, depth+1, k) for k,x in v.items() if k in KEYS or (key == 'category_probabilities' and re.fullmatch(r'[a-z_]{1,80}', k))}
        if isinstance(v, list):
            if len(v)>100: raise ValueError('Too many scan findings')
            return [clean(x, depth+1, key) for x in v]
        if isinstance(v, str):
            budget[0] += len(v)
            if len(v)>12000 or budget[0]>300000: raise ValueError('Scan snapshot is too large')
            if key in ('source_message_id','target_message_id','supporting_message_ids','message_ids') and not re.fullmatch(r'm[0-9]+',v): return None
            if key == 'source_sender_id' and not re.fullmatch(r'participant_[0-9]+',v): return None
            v=re.sub(r'[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}', '[email]', v)
            v=re.sub(r'https?://(?:www\.)?(?:facebook\.com|messenger\.com|m\.me)/[^\s<>]+','[platform link]',v,flags=re.I)
            return v
        if v is None or isinstance(v,bool): return v
        if isinstance(v,(int,float)) and math.isfinite(v): return v
        raise ValueError('Invalid scan snapshot value')
    result=clean(value)
    result.update(version=1, provenance='submitted_scan')
    return result

def attach_snapshot(report, data):
    snapshot=validate_snapshot(data.get('scan_snapshot'))
    if snapshot:
        report['scan_snapshot']=snapshot
        report['risk_score']=snapshot['final_risk_score']/100
        report['risk_score_kind']='risk_score_fraction'
        report['risk_level']=snapshot['risk_level']
        report['suspected_category']=snapshot.get('scam_category') or snapshot.get('scam_type') or 'Not recorded'
