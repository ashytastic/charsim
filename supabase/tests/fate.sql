-- Access tests for the fate system (campaign_fate). Leaves no trace:
--   npx supabase db query --remote --yes -f supabase/tests/fate.sql
-- Success: the error message reads "FATE TESTS PASSED: n checks". Anything else is a failure.
do $$
declare
  d uuid := gen_random_uuid();  -- DM
  p uuid := gen_random_uuid();  -- player
  x uuid := gen_random_uuid();  -- DM of another campaign
  c1 uuid; c2 uuid; n int;
  passed int := 0;
begin
  insert into auth.users (id, email) values (d, 'fate-dm@example.test'), (p, 'fate-p@example.test'), (x, 'fate-x@example.test');
  insert into public.campaigns (name) values ('Fate campaign') returning id into c1;
  insert into public.campaigns (name) values ('Fate other') returning id into c2;
  insert into public.campaign_members (campaign_id, user_id, role) values (c1, d, 'dm'), (c1, p, 'player'), (c2, x, 'dm');

  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.campaign_fate (campaign_id, data) values (c1, '{"budget":3}');
  passed := passed + 1;
  update public.campaign_fate set data = '{"budget":2}' where campaign_id = c1;
  get diagnostics n = row_count;
  assert n = 1, 'DM spends fate'; passed := passed + 1;
  begin
    update public.campaign_fate set data = '[]' where campaign_id = c1;
    raise exception 'fate data that is not an object accepted';
  exception when check_violation then passed := passed + 1;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.campaign_fate) = 0, 'player sees the fate budget'; passed := passed + 1;
  update public.campaign_fate set data = '{"budget":99}' where campaign_id = c1;
  get diagnostics n = row_count;
  assert n = 0, 'player changed fate'; passed := passed + 1;
  begin
    insert into public.campaign_fate (campaign_id, data) values (c2, '{}');
    raise exception 'player created fate for a campaign';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.campaign_fate) = 0, 'another campaign''s DM sees it'; passed := passed + 1;
  reset role;

  raise exception 'FATE TESTS PASSED: % checks', passed;
end $$;
