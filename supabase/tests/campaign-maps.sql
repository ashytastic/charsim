-- Access tests for campaign maps with fog of war (campaign_maps, storage buckets). Leaves no trace:
--   npx supabase db query --remote --yes -f supabase/tests/campaign-maps.sql
-- Success: the error message reads "CAMPAIGN MAP TESTS PASSED: n checks". Anything else is a failure.
do $$
declare
  d uuid := gen_random_uuid();  -- DM
  p uuid := gen_random_uuid();  -- player
  x uuid := gen_random_uuid();  -- member of another campaign
  c1 uuid; c2 uuid; m1 uuid; m2 uuid; n int;
  passed int := 0;
begin
  insert into auth.users (id, email) values (d, 'cm-dm@example.test'), (p, 'cm-p@example.test'), (x, 'cm-x@example.test');
  insert into public.campaigns (name) values ('Map campaign') returning id into c1;
  insert into public.campaigns (name) values ('Map other') returning id into c2;
  insert into public.campaign_members (campaign_id, user_id, role) values (c1, d, 'dm'), (c1, p, 'player'), (c2, x, 'player');

  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.campaign_maps (campaign_id, name, bucket, image, width, height) values (c1, 'Cragmaw Hideout', 'adventure-maps', 'lmop/cragmaw-hideout.webp', 100, 50) returning id into m1;
  insert into public.campaign_maps (campaign_id, name, bucket, image, width, height, shared) values (c1, 'Phandalin', 'adventure-maps', 'lmop/phandalin.webp', 100, 50, true) returning id into m2;
  passed := passed + 1;
  begin
    insert into public.campaign_maps (campaign_id, name, bucket, image, width, height) values (c1, 'Wrong path', 'campaign-maps', c2::text || '/x.webp', 1, 1);
    raise exception 'upload path of another campaign accepted';
  exception when check_violation then passed := passed + 1;
  end;
  begin
    insert into public.campaign_maps (campaign_id, name, bucket, image, width, height) values (c2, 'Not my campaign', 'adventure-maps', 'lmop/phandalin.webp', 1, 1);
    raise exception 'DM added a map to another campaign';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  update public.campaign_maps set revealed = '[[0,0,0.5,0.5]]' where id = m2;
  get diagnostics n = row_count;
  assert n = 1, 'DM reveals an area'; passed := passed + 1;
  update public.campaign_maps set grid = '{"cols":2,"rows":1,"x0":0,"y0":0,"cell":50,"terrain":".#"}',
    tokens = '[{"uid":"t1","name":"Goblin","x":0,"y":0,"size":"small","side":"monster"}]' where id = m2;
  get diagnostics n = row_count;
  assert n = 1, 'DM sets a grid and tokens'; passed := passed + 1;
  begin
    update public.campaign_maps set tokens = '{"not":"a list"}' where id = m2;
    raise exception 'tokens that are not a list accepted';
  exception when check_violation then passed := passed + 1;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.campaign_maps) = 1, 'player sees only the shared map'; passed := passed + 1;
  assert (select revealed -> 0 ->> 2 from public.campaign_maps where id = m2) = '0.5', 'player sees the revealed areas'; passed := passed + 1;
  assert (select tokens -> 0 ->> 'name' from public.campaign_maps where id = m2) = 'Goblin', 'player sees the tokens'; passed := passed + 1;
  update public.campaign_maps set tokens = '[]' where id = m2;
  get diagnostics n = row_count;
  assert n = 0, 'player moved the tokens'; passed := passed + 1;
  update public.campaign_maps set revealed = '[[0,0,1,1]]' where id = m2;
  get diagnostics n = row_count;
  assert n = 0, 'player uncovered the map'; passed := passed + 1;
  begin
    insert into public.campaign_maps (campaign_id, name, bucket, image, width, height) values (c1, 'Player map', 'adventure-maps', 'lmop/phandalin.webp', 1, 1);
    raise exception 'player added a map';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.campaign_maps) = 0, 'outsider sees the maps'; passed := passed + 1;
  reset role;

  assert private.path_campaign(c1::text || '/a.webp') = c1, 'path parsed'; passed := passed + 1;
  assert private.path_campaign('lmop/a.webp') is null, 'non-campaign path'; passed := passed + 1;

  raise exception 'CAMPAIGN MAP TESTS PASSED: % checks', passed;
end $$;
