-- Case oversight: protected ownership, atomic release, and authoritative history.
begin;
drop policy if exists reports_update on public.scam_reports;
create policy reports_update on public.scam_reports for update to authenticated
 using ((private.current_role()='expert' and assigned_to=auth.uid()) or (private.current_role()='user' and user_id=auth.uid()))
 with check ((private.current_role()='expert' and assigned_to=auth.uid()) or (private.current_role()='user' and user_id=auth.uid()));

create or replace function private.guard_report() returns trigger language plpgsql set search_path='' as $$
declare allowed text[]; begin
 if current_user not in ('anon','authenticated') then return new; end if;
 if new.id is distinct from old.id or new.user_id is distinct from old.user_id or new.assigned_to is distinct from old.assigned_to then
  raise exception 'Ownership and assignment changes require the trusted backend';
 end if;
 if new.url is distinct from old.url or new.risk_score is distinct from old.risk_score or new.created_at is distinct from old.created_at then
  raise exception 'Evidence is read-only';
 end if;
 if private.current_role()='expert' then
  if old.assigned_to is distinct from auth.uid() then raise exception 'Assignment changed. This case is no longer assigned to you'; end if;
  if lower(old.status) in ('resolved','reviewed','dismissed','confirmed') then raise exception 'Case already closed'; end if;
  if new.status not in ('Under Investigation','Under Review','Reviewing','Reviewed','Resolved','Dismissed') then raise exception 'Invalid review status'; end if;
  allowed:=array['status','verdict_reason','expert_category','expert_notes','expertNotes','expert_verdict','expertVerdict','remediation_plan','remediationPlan','safety_justification','safetyJustification','reviewedBy','reviewedByEmail','reviewedAt','resolvedAt','resolved_at','updated_at','updated_by'];
 elsif private.current_role()='user' and old.user_id=auth.uid() then
  if new.status is distinct from old.status then raise exception 'Only the assigned expert can review this case'; end if;
  allowed:=array['user_context','status'];
 else raise exception 'Case evidence and verdicts are read-only';
 end if;
 if (new.data-allowed) is distinct from (old.data-allowed) then raise exception 'Evidence and assignment metadata are read-only'; end if;
 return new;
end $$;

-- Authoritative history cannot be inserted by a browser as a fabricated event.
drop policy if exists audit_insert on public.audit_logs;
create policy audit_insert on public.audit_logs for insert to authenticated with check (
 actor_id=auth.uid() and actor_role=private.current_role() and actor_email=auth.jwt()->>'email'
 and timestamp is not null and action is not null and target_id is not null and target_type is not null and details is not null
 and action not in ('ASSIGNMENT_CLAIMED','RELEASE_ASSIGNMENT','CASE_STATUS_CHANGED'));
create or replace function private.case_history() returns trigger language plpgsql security definer set search_path='' as $$
declare event text; begin
 if auth.uid() is null then return new; end if;
 if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null then event:='ASSIGNMENT_CLAIMED';
 elsif new.assigned_to is not distinct from old.assigned_to and new.status is distinct from old.status then event:='CASE_STATUS_CHANGED';
 else return new; end if;
 insert into public.audit_logs(id,actor_id,actor_email,actor_role,action,target_id,target_type,timestamp,details,data)
 values(gen_random_uuid()::text,auth.uid(),auth.jwt()->>'email',private.current_role(),event,new.id,'report',now(),
 to_jsonb(case when event='ASSIGNMENT_CLAIMED' then 'Expert claimed case' else 'Expert changed case status' end),
 jsonb_build_object('metadata',jsonb_build_object('previous_owner',old.assigned_to,'assigned_to',new.assigned_to,'previous_status',old.status,'status',new.status)));
 return new;
end $$;
revoke all on function private.case_history() from public,anon,authenticated;
drop trigger if exists case_history on public.scam_reports;
create trigger case_history after update on public.scam_reports for each row execute function private.case_history();

create or replace function private.release_case_assignment(p_report_id text,p_reason text,p_expected_owner uuid,p_expected_claim text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.scam_reports; previous_owner uuid; owner_email text; begin
 if auth.uid() is null or coalesce(private.current_role(),'') not in ('admin','expert') then raise exception 'Staff access required'; end if;
 if p_reason is null or length(btrim(p_reason))<3 or length(p_reason)>1000 then raise exception 'Enter a reason between 3 and 1000 characters'; end if;
 select * into r from public.scam_reports where id=p_report_id for update;
 if not found then raise exception 'Case not found'; end if;
 if lower(r.status) in ('resolved','reviewed','dismissed','confirmed') then raise exception 'Closed cases cannot be released'; end if;
 if r.assigned_to is null then raise exception 'Case is already unassigned'; end if;
 if private.current_role()='expert' and r.assigned_to is distinct from auth.uid() then raise exception 'Only the assigned expert can release this case'; end if;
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
revoke all on function private.release_case_assignment(text,text,uuid,text) from public,anon;
grant execute on function private.release_case_assignment(text,text,uuid,text) to authenticated;
create or replace function public.release_case_assignment(p_report_id text,p_reason text,p_expected_owner uuid,p_expected_claim text)
returns jsonb language sql security invoker set search_path='' as $$
 select private.release_case_assignment(p_report_id,p_reason,p_expected_owner,p_expected_claim);
$$;
revoke all on function public.release_case_assignment(text,text,uuid,text) from public,anon;
grant execute on function public.release_case_assignment(text,text,uuid,text) to authenticated;

-- A repeated claim is idempotent; only a new assignment starts its clock/history.
create or replace function private.claim_scam_report(p_report_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r public.scam_reports; caller uuid:=auth.uid(); begin
 if caller is null or private.current_role() is distinct from 'expert' then raise exception 'Expert access required'; end if;
 select * into r from public.scam_reports where id=p_report_id for update;
 if not found then raise exception 'Report not found'; end if;
 if r.assigned_to is not null and r.assigned_to<>caller then raise exception 'LOCKED'; end if;
 if lower(r.status) in ('reviewed','resolved','dismissed','confirmed') then raise exception 'Case already closed'; end if;
 if r.assigned_to=caller then return to_jsonb(r); end if;
 update public.scam_reports set assigned_to=caller,status='Under Investigation',
 data=data || jsonb_build_object('assigned_to',caller,'assigned_email',auth.jwt()->>'email','status','Under Investigation','claimedAt',clock_timestamp())
 where id=p_report_id returning * into r;
 return to_jsonb(r);
end $$;
revoke all on function private.claim_scam_report(text) from public,anon;
grant execute on function private.claim_scam_report(text) to authenticated;
create or replace function public.claim_scam_report(p_report_id text)
returns jsonb language sql security invoker set search_path='' as $$select private.claim_scam_report(p_report_id);$$;
revoke all on function public.claim_scam_report(text) from public,anon;
grant execute on function public.claim_scam_report(text) to authenticated;
commit;
