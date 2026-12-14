begin;
-- Serialize a decision and its notifications against the same report revision.
create or replace function private.case_review_action(
 p_id text, p_action text, p_reason text, p_category text, p_version text
) returns void language plpgsql security definer set search_path='' as $$
declare
 r public.scam_reports; staff_role text := private.current_role(); actor uuid := auth.uid();
 d jsonb; snapshot jsonb; stamp timestamptz := now(); closed boolean;
 event_id text := gen_random_uuid()::text; notice text; audience text;
 review_keys text[] := array['expert_verdict','expertVerdict','verdict_reason','expert_category','remediation_plan','remediationPlan','safety_justification','safetyJustification','reviewedBy','reviewedByEmail','reviewedAt','resolvedAt','resolved_at','resolved_by_uid','reviewed_by','dismissedAt','dismissalNotes','closure_category'];
begin
 if actor is null or coalesce(staff_role,'') not in ('expert','admin') then raise exception 'Staff access required'; end if;
 p_reason:=btrim(p_reason);
 if p_reason is null or length(p_reason) not between (case when p_action='dismiss' then 1 else 12 end) and 1200 then raise exception 'Enter a specific reason (12â€“1200 characters).'; end if;
 select * into r from public.scam_reports where id=p_id for update;
 if not found then raise exception 'Case not found'; end if;
 d:=r.data; closed:=lower(r.status) in ('resolved','reviewed','confirmed','dismissed');
 if p_version is distinct from coalesce(d->>'review_revision','') then raise exception 'Case changed. Refresh and review its current decision.'; end if;
 if p_action in ('release_request','release_approve','release_decline') then
  if closed or r.assigned_to is null then raise exception 'An active assignment is required'; end if;
  if p_action='release_request' then
   if staff_role<>'expert' or actor is distinct from r.assigned_to or d?'release_request' then raise exception 'Only the assigned expert may request release once'; end if;
   d:=d||jsonb_build_object('release_request',event_id);
   notice:='Release requested · Supervisor decision needed'; audience:='admin';
  else
   if staff_role<>'admin' or not d?'release_request' then raise exception 'A pending request and supervisor access are required'; end if;
   d:=d-'release_request';
   if p_action='release_approve' then
    r.assigned_to:=null;r.status:='Unassigned';
    d:=(d-array['assigned_email','assigned_name','claimed_at','claimedAt'])||jsonb_build_object('assigned_to',null,'queue_entered_at',stamp);
    notice:='Release approved · Case is available for assignment';
   else notice:='Release declined · Assignment retained';
   end if;
   audience:='expert';
  end if;
 elsif p_action='dismiss' then
  if staff_role<>'expert' or actor is distinct from r.assigned_to or closed then raise exception 'Only the assigned expert can close an active case'; end if;
  if p_category is null or p_category not in ('Duplicate report','Insufficient evidence','Outside scope','Other') then raise exception 'Choose a closure reason'; end if;
  if p_reason ~ '\[[^]]+\]' then raise exception 'Replace the template placeholders with case details'; end if;
  if d?'release_request' then raise exception 'A supervisor must decide the pending release request first'; end if;
  r.status:='Dismissed';
  d:=(d-review_keys)||jsonb_build_object('closure_category',p_category,'verdict_reason',p_reason,'reviewedBy',actor,'reviewedAt',stamp,'resolvedAt',stamp);
  notice:='Closed without a verdict Â· '||p_category; audience:='user';
 elsif p_action='request' then
  if not closed or staff_role<>'expert' or actor::text not in (coalesce(d->>'reviewedBy',''),coalesce(d->>'resolved_by_uid',''),coalesce(d->>'reviewed_by',''),coalesce(r.assigned_to::text,'')) then raise exception 'Only the case reviewer can request reopening'; end if;
  if d?'reopen_request' then raise exception 'Supervisor review is already pending'; end if;
  d:=d||jsonb_build_object('reopen_request',event_id);
  notice:='Reopening requested Â· Supervisor decision needed'; audience:='admin';
 elsif p_action in ('reopen','decline') then
  if not closed or staff_role<>'admin' then raise exception 'Supervisor access and a closed case are required'; end if;
  if p_action='decline' then
   if not d?'reopen_request' then raise exception 'No pending request'; end if;
   notice:='Reopening declined Â· Current decision retained'; audience:='expert';
  else
   select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into snapshot from jsonb_each(d) where key=any(review_keys);
   snapshot:=snapshot||jsonb_build_object('status',r.status,'reopened_at',stamp);
   d:=(d-review_keys-array['claimedAt','claimed_at','assigned_email','assigned_name'])||jsonb_build_object(
     'decision_history',coalesce(d->'decision_history','[]'::jsonb)||jsonb_build_array(snapshot-array['reviewedByEmail','reviewedBy','reviewed_by','resolved_by_uid']),
     'assigned_to',null,'queue_entered_at',stamp);
   r.status:='Unassigned';r.assigned_to:=null;
   notice:='Investigation reopened Â· Awaiting a new review'; audience:='user';
  end if;
  d:=d-'reopen_request';
 else raise exception 'Unknown review action';
 end if;
 update public.scam_reports set status=r.status,assigned_to=r.assigned_to,data=d||jsonb_build_object('status',r.status,'review_revision',event_id) where id=p_id;
 insert into public.audit_logs(id,actor_id,actor_email,actor_role,action,target_id,target_type,timestamp,details,data)
 values(event_id,actor,auth.jwt()->>'email',staff_role,'CASE_'||upper(p_action),p_id,'report',stamp,to_jsonb(p_reason),
 jsonb_build_object('metadata',jsonb_build_object('reason',p_reason,'category',p_category,'prior_decision',snapshot,'request_id',coalesce(r.data->>'reopen_request',r.data->>'release_request'))));
 notice:=notice||' Â· Case '||p_id;
 if audience='user' and r.user_id is not null then
  insert into public.user_notifications(id,user_id,type,message,created_at,data) values(event_id,r.user_id,'case_review',notice,stamp,jsonb_build_object('reportId',p_id));
 end if;
 if audience in ('admin','expert') or p_action='reopen' then
  insert into public.staff_notifications(id,target_role,type,message,created_at,data) values(event_id,case when audience='admin' then 'admin' else 'expert' end,'case_review',notice,stamp,jsonb_build_object('reportId',p_id));
 end if;
end $$;
revoke all on function private.case_review_action(text,text,text,text,text) from public,anon;
grant execute on function private.case_review_action(text,text,text,text,text) to authenticated;
create or replace function public.case_review_action(p_id text,p_action text,p_reason text,p_category text,p_version text)
returns void language sql security invoker set search_path='' as $$
 select private.case_review_action(p_id,p_action,p_reason,p_category,p_version);
$$;
revoke all on function public.case_review_action(text,text,text,text,text) from public,anon;
grant execute on function public.case_review_action(text,text,text,text,text) to authenticated;
create or replace function private.require_dismiss_action() returns trigger language plpgsql set search_path='' as $$
begin
 if current_user in ('authenticated','anon') and lower(new.status)='dismissed' and new.status is distinct from old.status then
  raise exception 'Use Close without a verdict and provide a reason';
 end if;
 if current_user in ('authenticated','anon') and old.data?'release_request' and new.status is distinct from old.status then
  raise exception 'A supervisor must decide the pending release request first';
 end if;
 if current_user in ('authenticated','anon') and
 (new.data->>'expert_verdict' is distinct from old.data->>'expert_verdict' or new.data->>'expertVerdict' is distinct from old.data->>'expertVerdict') then
  if lower(new.status) not in ('resolved','reviewed','confirmed') or coalesce(new.data->>'expert_verdict',new.data->>'expertVerdict','') not in ('Verified Safe','Confirmed Threat') then
   raise exception 'Submit one review outcome or use the dismissal workflow';
  end if;
 end if;
 if current_user in ('authenticated','anon') and new.data->>'expert_verdict' is not null and new.data->>'expertVerdict' is not null
 and new.data->>'expert_verdict'<>new.data->>'expertVerdict' then raise exception 'Only one final outcome is allowed'; end if;
 return new;
end $$;
drop trigger if exists require_dismiss_action on public.scam_reports;
create trigger require_dismiss_action before update on public.scam_reports for each row execute function private.require_dismiss_action();
-- Clients cannot forge workflow events through the ordinary audit logging API.
drop policy if exists protect_case_review_events on public.audit_logs;
create policy protect_case_review_events on public.audit_logs as restrictive for insert to authenticated
 with check (action not in ('CASE_DISMISS','CASE_REQUEST','CASE_DECLINE','CASE_REOPEN','CASE_RELEASE_REQUEST','CASE_RELEASE_APPROVE','CASE_RELEASE_DECLINE'));
create or replace function private.release_case_assignment(p_report_id text,p_reason text,p_expected_owner uuid,p_expected_claim text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.scam_reports; previous_owner uuid; owner_email text; begin
 if auth.uid() is null or private.current_role() is distinct from 'admin' then raise exception 'Staff access required'; end if;
 if p_reason is null or length(btrim(p_reason))<3 or length(p_reason)>1000 then raise exception 'Enter a reason between 3 and 1000 characters'; end if;
 select * into r from public.scam_reports where id=p_report_id for update;
 if not found then raise exception 'Case not found'; end if;
 if lower(r.status) in ('resolved','reviewed','dismissed','confirmed') then raise exception 'Closed cases cannot be released'; end if;
 if r.assigned_to is null then raise exception 'Case is already unassigned'; end if;
 if r.data?'release_request' then raise exception 'Decide the pending release request'; end if;
 if p_expected_owner is distinct from r.assigned_to or p_expected_claim is distinct from coalesce(r.data->>'claimedAt',r.data->>'claimed_at') then
  raise exception 'Assignment changed. Reload the case before releasing it';
 end if;
 previous_owner:=r.assigned_to;
 select email into owner_email from public.users where id=previous_owner;
 update public.scam_reports set assigned_to=null,status='Unassigned',
 data=(data-array['assigned_to','assigned_email','claimedAt','claimed_at']) || jsonb_build_object('assigned_to',null,'status','Unassigned','queue_entered_at',now(),'updated_at',now())
 where id=p_report_id;
 insert into public.audit_logs(id,actor_id,actor_email,actor_role,action,target_id,target_type,timestamp,details,data)
 values(gen_random_uuid()::text,auth.uid(),auth.jwt()->>'email',private.current_role(),'RELEASE_ASSIGNMENT',p_report_id,'report',now(),to_jsonb(btrim(p_reason)),
 jsonb_build_object('metadata',jsonb_build_object('reason',btrim(p_reason),'previous_owner',previous_owner,'previous_owner_email',owner_email,'previous_status',r.status,'status','Unassigned')));
 return jsonb_build_object('id',p_report_id,'status','Unassigned');
end $$;
create or replace function private.case_history() returns trigger language plpgsql security definer set search_path='' as $$
declare event text; begin
 if auth.uid() is null or new.data->>'review_revision' is distinct from old.data->>'review_revision' then return new; end if;
 if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then event:='ASSIGNMENT_CLAIMED';
 elsif new.assigned_to is not distinct from old.assigned_to and new.status is distinct from old.status then event:='CASE_STATUS_CHANGED';
 else return new; end if;
 insert into public.audit_logs(id,actor_id,actor_email,actor_role,action,target_id,target_type,timestamp,details,data)
 values(gen_random_uuid()::text,auth.uid(),auth.jwt()->>'email',private.current_role(),event,new.id,'report',now(),
 to_jsonb(case when event='ASSIGNMENT_CLAIMED' then 'Expert claimed case' else 'Expert changed case status' end),
 jsonb_build_object('metadata',jsonb_build_object('previous_owner',old.assigned_to,'assigned_to',new.assigned_to,'previous_status',old.status,'status',new.status)));
 return new;
end $$;
-- Return only requests submitted by the signed-in expert and their linked decisions.
drop function if exists public.my_case_requests();
drop function if exists private.my_case_requests();
create function private.my_case_requests()
returns table(case_id text, request_type text, submitted_at timestamptz, decision text, explanation text, decision_reason text)
language sql stable security definer set search_path='' as $$
 select req.target_id, case req.action when 'CASE_REQUEST' then 'Reopening' else 'Release' end,
        req.timestamp, case when decision_event.action is null then 'Pending'
          when decision_event.action in ('CASE_DECLINE','CASE_RELEASE_DECLINE') then 'Rejected' else 'Approved' end,
        req.data->'metadata'->>'reason', decision_event.data->'metadata'->>'reason'
 from public.audit_logs req
 left join public.audit_logs decision_event on decision_event.target_id=req.target_id
   and decision_event.data->'metadata'->>'request_id'=req.id
   and decision_event.action in ('CASE_REOPEN','CASE_DECLINE','CASE_RELEASE_APPROVE','CASE_RELEASE_DECLINE')
 where private.current_role()='expert' and req.actor_id=auth.uid()
   and req.action in ('CASE_REQUEST','CASE_RELEASE_REQUEST')
 order by req.timestamp desc, req.id;
$$;
create or replace function public.my_case_requests()
returns table(case_id text, request_type text, submitted_at timestamptz, decision text, explanation text, decision_reason text)
language sql stable security invoker set search_path='' as $$ select * from private.my_case_requests(); $$;
revoke all on function private.my_case_requests(),public.my_case_requests() from public,anon;
grant execute on function private.my_case_requests(),public.my_case_requests() to authenticated;
commit;
