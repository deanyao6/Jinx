-- Sign-up never fails on a name the user did not choose (pgTAP 092; found 2026-11-29 when
-- pgTAP 090 failed now and then with JX451 on CI).
--
-- handle_new_user() runs inside the auth.users insert, so anything it raises fails sign-up.
-- Since the name filter (20260924010500) a profiles insert raises JX451 for a handle or display
-- name containing a listed word, and two inputs here were never chosen by the person:
--
--   The handle: 'fan_' plus the first 8 hex digits of the user id, with a random hex suffix on a
--   clash. The filter undoes digit swaps (0 o, 1 i, 5 s, 7 t), so hex can spell a listed word
--   ('b00b', '7175'), and a suffix appended to a flagged base is still flagged. Now a flagged or
--   taken handle is replaced by a wholly random one until it is neither.
--
--   The display name: Apple's full name. The filter matches inside words, so a real surname
--   ("Hancock") was enough to block the account. A flagged one is now left blank; the person can
--   still type a name in onboarding, where the app explains the rule.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  candidate text;
  attempt integer := 0;
  full_name text := left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 40);
begin
  candidate := 'fan_' || substr(replace(new.id::text, '-', ''), 1, 8);
  while (exists (select 1 from public.profiles where handle = candidate)
         or public.contains_profanity(candidate))
        and attempt < 50 loop
    attempt := attempt + 1;
    candidate := 'fan_' || encode(gen_random_bytes(5), 'hex');
  end loop;
  if public.contains_profanity(full_name) then
    full_name := '';
  end if;
  insert into public.profiles (id, handle, display_name)
  values (new.id, candidate, full_name)
  on conflict (id) do nothing;
  insert into public.inbound_addresses (user_id, token)
  values (new.id, encode(gen_random_bytes(9), 'hex'))
  on conflict (user_id) do nothing;
  insert into public.notification_prefs (user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
