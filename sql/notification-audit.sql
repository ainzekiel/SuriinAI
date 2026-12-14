-- Apply once to the Suriin database. Link new report notifications to audit history.
-- Record creation of the inbox entry only. Delivery and read state are separate.
create or replace function private.audit_report_notification()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  rid text := coalesce(new.data->>'report_id',new.data->>'reportId');
begin
  if rid is null or not exists(select 1 from public.scam_reports where id=rid) then
    return new;
  end if;
  insert into public.audit_logs(id,actor_role,action,target_id,target_type,timestamp,details,data)
  values(gen_random_uuid()::text,'system','REPORT_NOTIFICATION_CREATED',rid,'report',now(),
    to_jsonb(case when tg_table_name='staff_notifications'
      then 'Expert inbox notification created for a submitted report.'
      else 'User inbox notification created for a reviewed report.' end),
    jsonb_build_object('metadata',jsonb_build_object('notificationId',new.id,
      'notificationType',new.type,'module','Notifications','status','created')));
  return new;
end $$;
revoke all on function private.audit_report_notification() from public,anon,authenticated;
drop trigger if exists audit_new_report_notice on public.staff_notifications;
create trigger audit_new_report_notice after insert on public.staff_notifications
for each row when (new.type='new_report' and new.target_role='expert')
execute function private.audit_report_notification();
drop trigger if exists audit_review_notice on public.user_notifications;
create trigger audit_review_notice after insert on public.user_notifications
for each row when (new.type = 'report_resolved')
execute function private.audit_report_notification();
