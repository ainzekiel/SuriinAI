begin;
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

commit;
