"""Generate repeatable demo SQL. Does not connect to or delete from a database."""
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'web-application'))
from lib.scan_snapshot import validate_snapshot

SEED = 'expert-review-v2-demo'

def scenarios():
    specs = [
        ('prize', 92, 'Prize scam', ['You won a prize.', 'Pay a PHP 2,000 processing fee today to release it.'], 'Asks for payment before releasing a prize.', 'advance_fee', 'processing fee', 'urgency'),
        ('phishing', 96, 'Credential phishing', ['Your account will be locked.', 'Send your verification code at https://account-verify.example/login now.'], 'Asks for a verification code through an unrelated domain.', 'credential_request', 'verification code', 'fear_threat'),
        ('investment', 88, 'Investment scam', ['Demo Investment offers guaranteed daily returns.', 'Deposit PHP 5,000 today to join.'], 'Promises guaranteed returns and requests an investment deposit.', 'guaranteed_return', 'guaranteed daily returns', 'authority_claim'),
        ('registration', 76, 'Impersonation', ['Demo Registered Shop is registered with DTI.', 'Send your verification code so we can confirm your order.'], 'A registration match does not justify a request for a private code.', 'credential_request', 'verification code', 'authority_claim'),
        ('benign', 8, 'General analysis', ['Your order is ready for pickup.', 'Check the opening hours at https://shop.example/hours. No payment or code is needed.'], 'Routine pickup information; no strong warning signs recorded.', None, None, None),
        ('unavailable', 55, 'Job scam', ['Pay a recruitment fee to reserve your interview.'], 'Requests payment before an interview; link checks were unavailable.', 'advance_fee', 'recruitment fee', None),
    ]
    rows = []
    for key, score, category, messages, explanation, finding, quote, tactic in specs:
        band = next(b for ceiling,b in [(20,'SAFE'),(45,'LOW'),(70,'MEDIUM'),(89,'HIGH'),(100,'CRITICAL')] if score <= ceiling)
        if key == 'unavailable': messages[0] += ' Apply at https://recruitment.example/apply.'
        link = {'phishing':'https://account-verify.example/login','benign':'https://shop.example/hours','unavailable':'https://recruitment.example/apply'}.get(key)
        evidence = [{'message_id':f'm{i+1}','sender_id':'participant_1','message_number':i+1,'participant_number':1,'order':i+1,'direction':'incoming','text':text,'support':[]} for i,text in enumerate(messages)]
        indicators = []
        if finding:
            item = next(m for m in evidence if quote in m['text'])
            indicators = [{'name':finding,'text':quote,'source_message_id':item['message_id'],'source_sender_id':'participant_1'}]
            item['support'] = [{'name':finding,'text':quote}]
        registry = []
        if key in ('investment','registration','benign'):
            registry = [{'source':'SEC' if key=='investment' else 'DTI','type':'BLACKLIST' if key=='investment' else 'WHITELIST','entity_name':'Demo Investment' if key=='investment' else 'Demo Registered Shop','match_kind':'entity','context':'Synthetic advisory match' if key=='investment' else 'Synthetic registration match'}]
        snapshot = validate_snapshot({'version':1,'final_risk_score':score,'risk_level':band,'scam_category':category,'explanation':explanation,'model_warning':score>=75,'model_version':'demo-fixture-not-model-inference','pipeline_version':'demo-v2','registry_matches':registry,'checks':{'business':{'status':'completed'},'links':{'status':'unavailable' if key=='unavailable' else 'completed' if link else 'no_links','eligible_count':int(bool(link))},'message':{'status':'completed'}},'url_assessments':[] if not link or key=='unavailable' else [{'url':link,'domain':link.split('/')[2],'score':30 if key=='phishing' else 0,'flags':['Synthetic lookalike-domain warning; not a live URL verdict.'] if key=='phishing' else []}],'techniques':[{'name':tactic,'label':tactic.replace('_',' ').capitalize(),'confidence':.85}] if tactic else [],'indicators':indicators,'evidence':indicators,'nlp_analysis':{'scam_probability':score/100,'scam_threshold':.75,'is_scam':score>=75,'is_calibrated':False,'scam_category':category,'explanation':explanation,'model_version':'demo-fixture-not-model-inference'},'message_ids':[m['message_id'] for m in evidence]})
        snapshot['provenance']='synthetic_demo'
        rows.append({'key':key,'snapshot':snapshot,'evidence_items':evidence,'explanation':explanation})
    return rows

def build_sql():
    fixtures=json.dumps(scenarios(),ensure_ascii=False).replace("'","''")
    return f"""-- Generated demo cases: fictional messages and simulated scan outcomes, not model evaluation.
-- Re-running adds missing demo cases only; it NEVER resets expert work or deletes cases.
begin;
do $seed$
declare reporter uuid; staff record; item jsonb; phase text; cid text; owner uuid;
        payload jsonb; created timestamptz; claimed timestamptz; closed timestamptz;
begin
 select id into reporter from public.users where role='user' order by id limit 1;
 if reporter is null then raise exception 'Create a regular user before seeding'; end if;
 if not exists(select 1 from public.users where role='expert') then raise exception 'Create an expert before seeding'; end if;
 for item in select value from jsonb_array_elements('{fixtures}'::jsonb) loop
  -- Every expert receives one active investigation and both safe/scam closed examples.
  for staff in select null::uuid as id, null::text as email, null::text as name
               union all select id,email,name from public.users where role='expert' loop
   if staff.id is not null and item->>'key' not in ('prize','benign','phishing') then continue; end if;
   phase := case when staff.id is null then 'Unassigned' when item->>'key'='prize' then 'Under Investigation' else 'Resolved' end;
   owner := staff.id;
   cid := md5('{SEED}:' || (item->>'key') || ':' || coalesce(owner::text,'queue'))::uuid::text;
   created := now()-interval '2 days'; claimed:=created+interval '2 hours'; closed:=created+interval '8 hours';
   payload := jsonb_build_object('seed_batch','{SEED}','is_demo',true,'title','[DEMO] '||(item->'snapshot'->>'scam_category'),
      'privacy_version',2,'report_scope','conversation','is_group',false,
      'summary',item->>'explanation','evidence',item->>'explanation','evidence_items',item->'evidence_items',
      'user_context','DEMO DATA: fictional messages and simulated scan findings for interface review. Not a real complaint or model evaluation.',
      'scan_snapshot',(item->'snapshot')||jsonb_build_object('scanned_at',created),
      'risk_level',item->'snapshot'->>'risk_level','risk_score_kind','risk_score_fraction',
      'suspected_category',item->'snapshot'->>'scam_category','platform','Facebook',
      'ai_verdict',case when (item->'snapshot'->>'model_warning')::boolean then 'WARNING' else 'SAFE' end,
      'scan_coverage',jsonb_build_object('analyzed',jsonb_array_length(item->'evidence_items'),'submitted',jsonb_array_length(item->'evidence_items'),'context_used',false,'history_used',false,'omitted',0,'failed',0),
      'queue_entered_at',created);
   if owner is not null then
    payload:=payload||jsonb_build_object('assigned_email',staff.email,'assigned_name',staff.name,'claimedAt',claimed,
      'expert_notes','Demo investigation: compare the original evidence with the recorded findings. Saved notes remain available after release.');
   end if;
   if phase='Resolved' then
    payload:=payload||jsonb_build_object('reviewedBy',owner,'reviewedByEmail',staff.email,'reviewedAt',closed,'resolvedAt',closed,
      'expert_category',item->'snapshot'->>'scam_category','expert_verdict',case when item->>'key'='benign' then 'Verified Safe' else 'Confirmed Threat' end,
      'safety_justification',case when item->>'key'='benign' then 'Demo review: routine pickup information without a request for money or credentials.' else null end,
      'remediation_plan',case when item->>'key'='phishing' then 'Do not send codes. Contact the service through its official channel.' else null end);
   end if;
   insert into public.scam_reports(id,user_id,assigned_to,url,risk_score,status,created_at,data)
   values(cid,reporter,owner,'https://www.facebook.com',(item->'snapshot'->>'final_risk_score')::double precision/100,phase,created,payload)
   on conflict(id) do nothing;
  end loop;
 end loop;
end $seed$;
commit;
"""

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=Path,default=ROOT/'sql'/'seed-expert-cases.sql')
    args=parser.parse_args()
    args.output.write_text(build_sql(),encoding='utf-8')
    print(f'Generated {args.output}. 6 unassigned cases + 3 per existing expert. No database changes made.')
