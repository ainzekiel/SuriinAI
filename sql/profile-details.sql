-- Persist signup fields even when email confirmation delays the first session.
create or replace function private.create_profile() returns trigger
language plpgsql security definer set search_path='' as $$ begin
 insert into public.users(id,email,name,data) values(new.id,new.email,
   coalesce(new.raw_user_meta_data->>'displayName',new.raw_user_meta_data->>'full_name',new.raw_user_meta_data->>'name'),
   jsonb_build_object('firstName',new.raw_user_meta_data->>'firstName','lastName',new.raw_user_meta_data->>'lastName',
     'privacyAcceptedAt',new.raw_user_meta_data->>'privacyAcceptedAt','termsAcceptedAt',new.raw_user_meta_data->>'termsAcceptedAt',
     'privacyPolicyVersion',new.raw_user_meta_data->>'privacyPolicyVersion','termsVersion',new.raw_user_meta_data->>'termsVersion',
     'gender',new.raw_user_meta_data->>'gender','address',new.raw_user_meta_data->>'address',
     'phone',new.raw_user_meta_data->>'phone','createdAt',now(),'suspended',false));
 return new;
end $$;
