-- Sign-up never fails on a generated handle or on Apple's full name (migration 20261129230100).
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

-- An id whose first 8 hex digits read as a listed word once digits are swapped back.
select ok(public.contains_profanity('fan_b00b1234'), 'the old rule would have made a flagged handle');
select lives_ok(
  $$ insert into auth.users (id, email) values ('b00b1234-0000-4000-8000-000000000001', 'hex-word@test') $$,
  'sign-up succeeds for an id that spells a listed word');
select ok(not public.contains_profanity((select handle from public.profiles where id = 'b00b1234-0000-4000-8000-000000000001')),
  'and the handle it got is clean');

-- A real surname the filter matches inside a word.
select lives_ok(
  $$ insert into auth.users (id, email, raw_user_meta_data)
     values ('09200000-0000-4000-8000-000000000002', 'surname@test', '{"full_name": "Herbie Hancock"}') $$,
  'sign-up succeeds when Apple''s full name trips the filter');
select is((select display_name from public.profiles where id = '09200000-0000-4000-8000-000000000002'), '',
  'and the name is left blank for the person to type');

-- An ordinary name is kept as it was.
insert into auth.users (id, email, raw_user_meta_data)
values ('09200000-0000-4000-8000-000000000003', 'plain@test', '{"full_name": "Maya Ortiz"}');
select is((select display_name from public.profiles where id = '09200000-0000-4000-8000-000000000003'), 'Maya Ortiz',
  'a name the filter passes is kept');

select * from finish();
rollback;
