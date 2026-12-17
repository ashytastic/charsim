-- Access tests for encounters. Leaves no trace:
--   npx supabase db query --remote --yes -f supabase/tests/encounters.sql
-- Success: the error message reads "ENCOUNTER TESTS PASSED: n checks".
do $$
declare
  d uuid := gen_random_uuid(); p uuid := gen_random_uuid(); x uuid := gen_random_uuid();
  c1 uuid; c2 uuid; e uuid; n int; passed int := 0;
begin
  update public.profiles set is_admin = false where is_admin;
  insert into auth.users (id, email) values (gen_random_uuid(), 'en-admin@example.test'), (d, 'en-dm@example.test'), (p, 'en-p@example.test'), (x, 'en-x@example.test');
  insert into public.campaigns (name) values ('EN campaign') returning id into c1;
  insert into public.campaigns (name) values ('EN other') returning id into c2;
  insert into public.campaign_members (campaign_id, user_id, role) values (c1, d, 'dm'), (c1, p, 'player'), (c2, x, 'dm');

  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.encounters (campaign_id, name, data) values (c1, 'Goblin ambush', '{"groups":[]}') returning id into e;
  passed := passed + 1;
  update public.encounters set data = '{"groups":[{"monster":"goblin","count":4}]}' where id = e;
  get diagnostics n = row_count; assert n = 1, 'DM edits'; passed := passed + 1;
  begin
    insert into public.encounters (campaign_id, name, data) values (c2, 'Elsewhere', '{}');
    raise exception 'DM wrote to a campaign they do not run';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.encounters) = 0, 'players do not see encounters'; passed := passed + 1;
  begin
    insert into public.encounters (campaign_id, name, data) values (c1, 'Player made', '{}');
    raise exception 'player created an encounter';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  update public.encounters set name = 'hacked' where id = e;
  get diagnostics n = row_count; assert n = 0, 'player edited an encounter'; passed := passed + 1;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.encounters) = 0, 'another campaign''s DM sees nothing'; passed := passed + 1;
  delete from public.encounters where id = e;
  get diagnostics n = row_count; assert n = 0, 'other DM deleted'; passed := passed + 1;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.encounters where id = e;
  get diagnostics n = row_count; assert n = 1, 'DM deletes'; passed := passed + 1;
  reset role;

  assert exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'characters'), 'characters in realtime'; passed := passed + 1;
  raise exception 'ENCOUNTER TESTS PASSED: % checks', passed;
end $$;
