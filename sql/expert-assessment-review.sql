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
