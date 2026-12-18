-- Access tests for spell damage and healing sent between characters (character_hp_events). Leaves no trace:
--   npx supabase db query --remote --yes -f supabase/tests/hp-events.sql
-- Success: the error message reads "HP EVENT TESTS PASSED: n checks". Anything else is a failure.
do $$
declare
  d uuid := gen_random_uuid();  -- DM
  p uuid := gen_random_uuid();  -- player 1 (cleric)
  q uuid := gen_random_uuid();  -- player 2 (fighter)
  x uuid := gen_random_uuid();  -- member of another campaign
  a uuid := (select id from public.profiles where is_admin);  -- the admin (only one exists), a player in the campaign
  c1 uuid; c2 uuid; cleric uuid; fighter uuid; other uuid; e1 uuid; e2 uuid; n int;
  passed int := 0;
begin
  insert into auth.users (id, email) values
    (d, 'hp-dm@example.test'), (p, 'hp-p@example.test'), (q, 'hp-q@example.test'), (x, 'hp-x@example.test');
  insert into public.campaigns (name) values ('HP campaign') returning id into c1;
  insert into public.campaigns (name) values ('HP other') returning id into c2;
  insert into public.campaign_members (campaign_id, user_id, role) values (c1, d, 'dm'), (c1, p, 'player'), (c1, q, 'player'), (c2, x, 'player'), (c1, a, 'player');
  insert into public.characters (campaign_id, owner_id, name, data) values (c1, p, 'Cleric', '{"complete":true}') returning id into cleric;
  insert into public.characters (campaign_id, owner_id, name, data) values (c1, q, 'Fighter', '{"complete":true}') returning id into fighter;
  insert into public.characters (campaign_id, owner_id, name, data) values (c2, x, 'Stranger', '{"complete":true}') returning id into other;

  -- player 1 heals player 2
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.character_hp_events (character_id, campaign_id, from_character_id, from_name, event)
    values (fighter, c1, cleric, 'Cleric', '{"kind":"healing","amount":9,"spell":"Cure Wounds"}') returning id into e1;
  insert into public.character_hp_events (character_id, campaign_id, from_character_id, from_name, event)
    values (fighter, c1, cleric, 'Cleric', '{"kind":"damage","amount":20,"spell":"Fireball"}') returning id into e2;
  assert (select count(*) from public.character_hp_events) = 2, 'caster sees what they sent'; passed := passed + 1;
  delete from public.character_hp_events where id = e1;
  get diagnostics n = row_count;
  assert n = 0, 'caster took back a sent change'; passed := passed + 1;
  begin
    insert into public.character_hp_events (character_id, campaign_id, from_character_id, from_name, event)
      values (other, c2, cleric, 'Cleric', '{"kind":"damage","amount":1}');
    raise exception 'hit points changed in another campaign';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  begin
    insert into public.character_hp_events (character_id, campaign_id, from_character_id, from_name, event)
      values (cleric, c1, fighter, 'Fighter', '{"kind":"healing","amount":1}');
    raise exception 'sent from someone else''s character';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  begin
    insert into public.character_hp_events (character_id, campaign_id, from_character_id, from_name, event)
      values (fighter, c1, cleric, 'Cleric', '[1]');
    raise exception 'event that is not an object';
  exception when check_violation then passed := passed + 1;
  end;
  reset role;

  -- stranger: nothing
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.character_hp_events) = 0, 'outsider sees nothing'; passed := passed + 1;
  delete from public.character_hp_events;
  get diagnostics n = row_count;
  assert n = 0, 'outsider applied a change'; passed := passed + 1;
  reset role;

  -- DM sees both; target owner claims them, once
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.character_hp_events) = 2, 'DM sees the campaign''s changes'; passed := passed + 1;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', q, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.character_hp_events where character_id = fighter) = 2, 'target owner sees them'; passed := passed + 1;
  delete from public.character_hp_events where id = e1;
  get diagnostics n = row_count;
  assert n = 1, 'target owner applies the healing'; passed := passed + 1;
  delete from public.character_hp_events where id = e1;
  get diagnostics n = row_count;
  assert n = 0, 'applied twice'; passed := passed + 1;
  reset role;

  -- an admin playing someone else's sheet (the cleric) heals with it
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.character_hp_events (character_id, campaign_id, from_character_id, from_name, event)
    values (fighter, c1, cleric, 'Cleric', '{"kind":"healing","spell":"Cure Wounds","parts":[{"amount":5}]}');
  passed := passed + 1;
  insert into public.character_effects (character_id, campaign_id, from_character_id, from_name, effect)
    values (fighter, c1, cleric, 'Cleric', '{"name":"Bless"}');
  passed := passed + 1;
  reset role;

  raise exception 'HP EVENT TESTS PASSED: % checks', passed;
end $$;
