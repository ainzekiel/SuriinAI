"""Generate additive, repeatable user-dashboard demo SQL; never connects to the database."""
import argparse
import importlib.util
import json
from pathlib import Path
from uuid import UUID

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('expert_seed', ROOT/'scripts/seed-expert-cases.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def fixtures():
    samples = {r['key']: r for r in module.scenarios()}
    rows = []
    for key, source, status, verdict in [
        ('waiting','prize','Unassigned',None),
        ('investigating','phishing','Under Investigation',None),
        ('threat','phishing','Resolved','Confirmed Threat'),
        ('safe','benign','Resolved','Verified Safe'),
        ('dismissed','prize','Dismissed',None),
        ('legacy','unavailable','Unassigned',None),
        ('long-conversation','prize','Unassigned',None),
    ]:
        item = json.loads(json.dumps(samples[source]))
        item.update(key=key,status=status,verdict=verdict)
        # Reportable automated warnings; an expert-safe verdict can overturn one.
        snapshot=item['snapshot']
        snapshot.update(final_risk_score=max(92,snapshot['final_risk_score']),risk_level='CRITICAL',model_warning=True)
        snapshot['nlp_analysis'].update(is_scam=True,scam_probability=snapshot['final_risk_score']/100)
        if key == 'safe':
            explanation='Automated scan flagged payment and verification-code wording. Review the full context before acting.'
            item['explanation']=explanation
            snapshot.update(scam_category='Credential phishing',explanation=explanation)
            snapshot['nlp_analysis'].update(scam_category='Credential phishing',explanation=explanation)
            snapshot['indicators']=[dict(name='credential_request',text='No payment or code is needed.',source_message_id='m2')]
            snapshot['evidence']=snapshot['indicators']
            item['evidence_items'][1]['support']=[dict(name='credential_request',text='No payment or code is needed.')]
        item['risk_score']=snapshot['final_risk_score']/100
        if key == 'legacy': item['snapshot'] = None
        if key == 'long-conversation':
            item['evidence_items'].insert(0,dict(message_id='m0',message_number=1,order=0,direction='outgoing',text='What is this offer about?',support=[]))
            for i, message in enumerate(item['evidence_items']): message['message_number']=i+1
            item['evidence_items'][-1]['text'] += '\n' + 'Demo follow-up: pay before the deadline to release the prize. ' * 70
        rows.append(item)
    return rows

def build_sql(user_id):
    user_id = str(UUID(user_id))
    data = json.dumps(fixtures(),ensure_ascii=False).replace("'","''")
    return f"""-- Synthetic user UI examples. Additive: never resets reviews or deletes reports.
begin;
do $seed$
declare reporter uuid := '{user_id}'; expert uuid; item jsonb; payload jsonb; cid text; created timestamptz;
begin
 if not exists(select 1 from public.users where id=reporter and role='user') then raise exception 'Target must be an existing regular user'; end if;
 select id into expert from public.users where role='expert' order by id limit 1;
 if expert is null then raise exception 'An existing expert is required'; end if;
 for item in select value from jsonb_array_elements('{data}'::jsonb) loop
  cid := md5('user-dashboard-v1-demo:'||reporter::text||':'||(item->>'key'));
  created := now()-interval '2 days';
  payload := jsonb_build_object('is_demo',true,'privacy_version',2,'seed_batch','user-dashboard-v1-demo','seed_scenario',item->>'key',
   'title','[DEMO] '||(item->>'key'),'summary',item->>'explanation','evidence_items',item->'evidence_items',
   'user_context','Fictional report for dashboard testing. No real incident or payment occurred.',
   'scan_snapshot',item->'snapshot','risk_level','CRITICAL','risk_score_kind','risk_score_fraction','platform','Facebook','queue_entered_at',created);
  if item->>'status'='Under Investigation' then
   payload:=payload||jsonb_build_object('claimedAt',created+interval '1 hour','expert_notes','Private demo investigation; never show this to the reporter.');
  end if;
  if item->>'status' in ('Resolved','Dismissed') then
   payload:=payload||jsonb_build_object('reviewedBy',expert,'reviewedAt',created+interval '4 hours','resolvedAt',created+interval '4 hours','expert_verdict',item->>'verdict',
    'safety_justification',case when item->>'key'='safe' then 'Demo review: the pickup notice was independently verified against the official order. No payment or verification code was requested.' end,
    'remediation_plan',case when item->>'key'='threat' then E'1. Do not send verification codes or use the supplied link.\n\n2. If credentials were shared, secure the account through its official app and review active sessions.\n\n3. Preserve the message and report the sender.' end,
    'verdict_reason',case when item->>'key'='dismissed' then 'Demo report closed as a duplicate; no safety conclusion was made.' end);
  end if;
  insert into public.scam_reports(id,user_id,assigned_to,status,url,risk_score,created_at,data)
  values(cid,reporter,case when item->>'status' in ('Under Investigation','Resolved','Dismissed') then expert end,item->>'status','https://www.facebook.com',
    (item->>'risk_score')::double precision,created,payload)
  on conflict(id) do nothing;
 end loop;
end $seed$;
commit;
"""

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--user-id',required=True,type=lambda value:str(UUID(value)))
    parser.add_argument('--output',type=Path,default=ROOT/'sql/seed-user-reports.sql')
    args=parser.parse_args()
    args.output.write_text(build_sql(args.user_id),encoding='utf-8')
    print(f'Generated 7 demo reports in {args.output}; database not changed.')
