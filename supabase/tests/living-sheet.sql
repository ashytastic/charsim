-- Access tests for the living-sheet migration (notes, shared effects, party list). Leaves no trace:
--   npx supabase db query --remote --yes -f supabase/tests/living-sheet.sql
-- Success: the error message reads "LIVING SHEET TESTS PASSED: n checks". Anything else is a failure.
do $$
declare
  a uuid := gen_random_uuid();  -- test admin
  d uuid := gen_random_uuid();  -- DM
  p uuid := gen_random_uuid();  -- player 1 (cleric)
  q uuid := gen_random_uuid();  -- player 2 (fighter)
  x uuid := gen_random_uuid();  -- member of another campaign
  c1 uuid; c2 uuid; cleric uuid; fighter uuid; other uuid; e1 uuid; n int;
  passed int := 0;
begin
  update public.profiles set is_admin = false where is_admin;
  insert into auth.users (id, email) values
    (a, 'ls-admin@example.test'), (d, 'ls-dm@example.test'), (p, 'ls-p@example.test'), (q, 'ls-q@example.test'), (x, 'ls-x@example.test');
  insert into public.campaigns (name) values ('LS campaign') returning id into c1;
  insert into public.campaigns (name) values ('LS other') returning id into c2;
  insert into public.campaign_members (campaign_id, user_id, role) values (c1, d, 'dm'), (c1, p, 'player'), (c1, q, 'player'), (c2, x, 'player');
  insert into public.characters (campaign_id, owner_id, name, data) values (c1, p, 'Cleric', '{"complete":true}') returning id into cleric;
  insert into public.characters (campaign_id, owner_id, name, data) values (c1, q, 'Fighter', '{"complete":true}') returning id into fighter;
  insert into public.characters (campaign_id, owner_id, name, data) values (c2, x, 'Stranger', '{"complete":true}') returning id into other;
  insert into public.characters (campaign_id, owner_id, name, data) values (c1, q, 'Draft', '{}');

  -- player 1: party list, notes, buff on player 2
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.campaign_party(c1)) = 2, 'party lists finished characters'; passed := passed + 1;
  assert (select count(*) from public.campaign_party(c2)) = 0, 'no party list for a foreign campaign'; passed := passed + 1;
  insert into public.character_notes (character_id, body) values (cleric, 'secret');
  assert (select body from public.character_notes where character_id = cleric) = 'secret', 'owner reads own notes'; passed := passed + 1;
  begin
    insert into public.character_notes (character_id, body) values (fighter, 'not mine');
    raise exception 'notes on a character you do not own';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  insert into public.character_effects (character_id, campaign_id, from_character_id, from_name, effect)
    values (fighter, c1, cleric, 'Cleric', '{"name":"Shield of Faith","effects":[{"type":"ac-bonus","value":2}]}') returning id into e1;
  assert (select count(*) from public.character_effects) = 1, 'caster sees the effect they cast'; passed := passed + 1;
  begin
    insert into public.character_effects (character_id, campaign_id, from_character_id, from_name, effect)
      values (other, c2, cleric, 'Cleric', '{"name":"x"}');
    raise exception 'effect on a character in another campaign';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  begin
    insert into public.character_effects (character_id, campaign_id, from_character_id, from_name, effect)
      values (cleric, c1, fighter, 'Fighter', '{"name":"x"}');
    raise exception 'effect cast from someone else''s character';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  -- player 2: sees the buff on their character, cannot read the cleric's notes, can end the buff
  perform set_config('request.jwt.claims', json_build_object('sub', q, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.character_effects where character_id = fighter) = 1, 'target owner sees the buff'; passed := passed + 1;
  assert (select count(*) from public.character_notes) = 0, 'other player cannot read notes'; passed := passed + 1;
  reset role;

  -- DM: sees effects, never notes
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.character_effects) = 1, 'DM sees campaign effects'; passed := passed + 1;
  assert (select count(*) from public.character_notes) = 0, 'DM cannot read player notes'; passed := passed + 1;
  reset role;

  -- admin: never notes either
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.character_notes) = 0, 'admin cannot read player notes'; passed := passed + 1;
  reset role;

  -- stranger in another campaign: nothing
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.character_effects) = 0, 'outsider sees no effects'; passed := passed + 1;
  delete from public.character_effects where id = e1;
  get diagnostics n = row_count;
  assert n = 0, 'outsider ended an effect'; passed := passed + 1;
  reset role;

  -- target owner ends it
  perform set_config('request.jwt.claims', json_build_object('sub', q, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.character_effects where id = e1;
  get diagnostics n = row_count;
  assert n = 1, 'target owner ends the buff'; passed := passed + 1;
  reset role;

  raise exception 'LIVING SHEET TESTS PASSED: % checks', passed;
end $$;
