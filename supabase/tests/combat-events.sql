-- Access tests for players aiming at the DM's monsters (campaign_enemies, combat_events). Leaves no trace:
--   npx supabase db query --remote --yes -f supabase/tests/combat-events.sql
-- Success: the error message reads "COMBAT EVENT TESTS PASSED: n checks". Anything else is a failure.
do $$
declare
  d uuid := gen_random_uuid();  -- DM
  p uuid := gen_random_uuid();  -- player
  x uuid := gen_random_uuid();  -- member of another campaign
  c1 uuid; c2 uuid; hero uuid; other uuid; fight uuid; secret uuid; e1 uuid; n int;
  passed int := 0;
begin
  insert into auth.users (id, email) values (d, 'ce-dm@example.test'), (p, 'ce-p@example.test'), (x, 'ce-x@example.test');
  insert into public.campaigns (name) values ('Combat campaign') returning id into c1;
  insert into public.campaigns (name) values ('Combat other') returning id into c2;
  insert into public.campaign_members (campaign_id, user_id, role) values (c1, d, 'dm'), (c1, p, 'player'), (c2, x, 'player');
  insert into public.characters (campaign_id, owner_id, name, data) values (c1, p, 'Hero', '{"complete":true}') returning id into hero;
  insert into public.characters (campaign_id, owner_id, name, data) values (c2, x, 'Stranger', '{"complete":true}') returning id into other;
  insert into public.encounters (campaign_id, name, data, created_by) values (c1, 'Ambush',
    '{"combat":{"round":2,"combatants":[{"uid":"g1","kind":"monster","name":"Goblin 1","hp":3,"effects":[{"castUid":"k1","fromId":"x","name":"Bane"}]},{"uid":"g2","kind":"monster","name":"Goblin 2","hp":0},{"uid":"g3","kind":"monster","name":"Goblin 3","hp":5,"out":true},{"uid":"pc","kind":"pc","name":"Hero"}]}}', d)
    returning id into fight;
  insert into public.encounters (campaign_id, name, data, created_by) values (c1, 'Dragon lair (not started)',
    '{"combat":{"round":0,"combatants":[{"uid":"d1","kind":"monster","name":"Adult Red Dragon"}]}}', d) returning id into secret;

  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.campaign_enemies(c1)) = 2, 'player sees the 2 monsters still in a started fight'; passed := passed + 1;
  assert not exists (select 1 from public.campaign_enemies(c1) where name = 'Adult Red Dragon'), 'unstarted encounter leaked'; passed := passed + 1;
  assert (select down from public.campaign_enemies(c1) where uid = 'g2'), 'a monster at 0 HP shows as down'; passed := passed + 1;
  assert (select effects -> 0 ->> 'castUid' from public.campaign_enemies(c1) where uid = 'g1') = 'k1', 'effects on a monster listed'; passed := passed + 1;
  begin
    perform 1 from public.encounters;
    assert (select count(*) from public.encounters) = 0, 'player reads encounters'; passed := passed + 1;
  end;
  insert into public.combat_events (encounter_id, campaign_id, target, from_character_id, from_name, event)
    values (fight, c1, 'g1', hero, 'Hero', '{"kind":"damage","spell":"Fire Bolt","parts":[{"amount":7,"type":"fire"}]}') returning id into e1;
  assert (select count(*) from public.combat_events) = 1, 'sender sees what they sent'; passed := passed + 1;
  delete from public.combat_events where id = e1;
  get diagnostics n = row_count;
  assert n = 0, 'player applied (deleted) an event'; passed := passed + 1;
  begin
    insert into public.combat_events (encounter_id, campaign_id, target, from_character_id, from_name, event)
      values (fight, c1, 'g1', other, 'Stranger', '{"kind":"damage","parts":[]}');
    raise exception 'sent from someone else''s character';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.campaign_enemies(c1)) = 0, 'outsider sees the monsters'; passed := passed + 1;
  assert (select count(*) from public.combat_events) = 0, 'outsider sees the events'; passed := passed + 1;
  begin
    insert into public.combat_events (encounter_id, campaign_id, target, from_character_id, from_name, event)
      values (fight, c2, 'g1', other, 'Stranger', '{"kind":"damage","parts":[]}');
    raise exception 'event into another campaign''s encounter';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.combat_events) = 1, 'DM sees the event'; passed := passed + 1;
  delete from public.combat_events where id = e1;
  get diagnostics n = row_count;
  assert n = 1, 'DM applies the event'; passed := passed + 1;
  reset role;

  raise exception 'COMBAT EVENT TESTS PASSED: % checks', passed;
end $$;
