-- Provision missing application profiles for confirmed Suriin self-registrations.
begin;

create or replace function public.ensure_registration_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users (id, email, name, role, data)
  values (new.id, new.email, new.raw_user_meta_data->>'displayName', 'user',
          (select jsonb_object_agg(key, value) from jsonb_each(new.raw_user_meta_data)
           where key in ('firstName','lastName','displayName','phone','gender','address',
                         'privacyAcceptedAt','privacyPolicyVersion','termsAcceptedAt','termsVersion')))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.ensure_registration_profile() from public, anon, authenticated;

drop trigger if exists suriin_verified_registration on auth.users;
create trigger suriin_verified_registration
after update of email_confirmed_at on auth.users
for each row when (
  old.email_confirmed_at is null and new.email_confirmed_at is not null
  and new.raw_user_meta_data ?& array['firstName','lastName','privacyAcceptedAt','termsAcceptedAt']
) execute function public.ensure_registration_profile();

insert into public.users (id, email, name, role, data)
select u.id, u.email, u.raw_user_meta_data->>'displayName', 'user',
       (select jsonb_object_agg(key, value) from jsonb_each(u.raw_user_meta_data)
        where key in ('firstName','lastName','displayName','phone','gender','address',
                      'privacyAcceptedAt','privacyPolicyVersion','termsAcceptedAt','termsVersion'))
from auth.users u
where u.email_confirmed_at is not null
  and u.raw_user_meta_data ?& array['firstName','lastName','privacyAcceptedAt','termsAcceptedAt']
on conflict (id) do nothing;

commit;
