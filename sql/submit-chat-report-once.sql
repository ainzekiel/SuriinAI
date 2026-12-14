-- Serialize report creation for one reporter. Prior messages may appear as
-- supporting context, but only newly reported targets are claimed by a case.
create or replace function public.submit_chat_report_once(report_row jsonb, target_keys text[])
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  candidate public.scam_reports;
  fresh text[];
  existing_id text;
begin
  candidate := jsonb_populate_record(null::public.scam_reports, report_row);
  perform pg_advisory_xact_lock(hashtextextended(candidate.user_id::text, 0));
  select array_agg(distinct k) into fresh from unnest(target_keys) k
    where not exists (select 1 from public.scam_reports r where r.user_id = candidate.user_id
      and (r.data->'reported_target_keys') ? k);
  if fresh is null then
    select r.id into strict existing_id from public.scam_reports r where r.user_id = candidate.user_id
      and (r.data->'reported_target_keys') ? target_keys[1] limit 1;
    return jsonb_build_object('id',existing_id,'created',false);
  end if;
  candidate.data := candidate.data || jsonb_build_object('reported_target_keys',fresh);
  insert into public.scam_reports select (candidate).*;
  return jsonb_build_object('id',candidate.id,'created',true);
end;
$$;
revoke all on function public.submit_chat_report_once(jsonb,text[]) from public, anon, authenticated;
grant execute on function public.submit_chat_report_once(jsonb,text[]) to service_role;
