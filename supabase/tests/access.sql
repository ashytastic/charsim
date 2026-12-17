-- Access-rule tests for the accounts/campaigns migration. Run against any database (it leaves no trace):
--   npx supabase db query --remote --yes -f supabase/tests/access.sql
-- Everything runs in one DO block that ALWAYS ends by raising an exception, so the whole transaction rolls back.
-- Success: the error message reads "ACCESS TESTS PASSED: n checks". Anything else is a failure.
do $$
declare
  a uuid := gen_random_uuid();  -- test admin
  d uuid := gen_random_uuid();  -- test DM
  p uuid := gen_random_uuid();  -- test player
  x uuid := gen_random_uuid();  -- stranger (signed up, no code)
  c1 uuid; c2 uuid; code1 text; code2 text; code3 text; ch uuid; got uuid; n int; msg text;
  passed int := 0;
begin
  -- the admin slot is freed inside this transaction only (rolled back at the end)
  update public.profiles set is_admin = false where is_admin;
  insert into auth.users (id, email, raw_user_meta_data) values
    (a, 'access-test-admin@example.test', '{"display_name":"Test Admin"}'),
    (d, 'access-test-dm@example.test', '{}'),
    (p, 'access-test-player@example.test', '{"display_name":"Test Player"}'),
    (x, 'access-test-stranger@example.test', '{}');
  assert (select is_admin from public.profiles where id = a), 'first account becomes admin'; passed := passed + 1;
  assert (select count(*) from public.profiles where is_admin) = 1, 'only one admin'; passed := passed + 1;
  assert (select display_name from public.profiles where id = d) = 'access-test-dm', 'display name falls back to email'; passed := passed + 1;
  begin
    update public.profiles set is_admin = true where id = p;
    raise exception 'second admin allowed';
  exception when unique_violation then passed := passed + 1;
  end;
  insert into public.content values ('test', 'spells', 'access-test', '{"name":"Test"}');

  -- admin: campaigns, codes, appoint a DM
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.campaigns (name) values ('Test campaign') returning id into c1;
  insert into public.campaigns (name) values ('Other campaign') returning id into c2;
  insert into public.license_codes (campaign_id) values (c1) returning code into code1;
  insert into public.license_codes (campaign_id) values (c1) returning code into code2;
  insert into public.license_codes (campaign_id) values (c1) returning code into code3;
  assert code1 ~ '^[A-HJ-NP-Z2-9]{10}$', 'code format: ' || code1; passed := passed + 1;
  insert into public.campaign_members (campaign_id, user_id, role) values (c1, d, 'dm');
  assert (select count(*) from public.content) >= 1, 'admin reads content'; passed := passed + 1;
  reset role;

  -- stranger: signed up, no code → sees nothing
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.content) = 0, 'stranger reads no content'; passed := passed + 1;
  assert (select count(*) from public.campaigns) = 0, 'stranger sees no campaigns'; passed := passed + 1;
  assert (select count(*) from public.license_codes) = 0, 'stranger sees no codes'; passed := passed + 1;
  assert (select count(*) from public.profiles) = 1, 'stranger sees only own profile'; passed := passed + 1;
  begin
    insert into public.campaigns (name) values ('nope');
    raise exception 'stranger created a campaign';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  begin
    update public.profiles set is_admin = true where id = x;
    raise exception 'stranger changed is_admin';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  -- player: redeem
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.redeem_license('NOTACODE00');
    raise exception 'bad code accepted';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg = 'Invalid licence code', msg; passed := passed + 1;
  end;
  got := public.redeem_license(lower(substr(code1, 1, 5) || '-' || substr(code1, 6)));  -- case and dash tolerant
  assert got = c1, 'redeem returns campaign'; passed := passed + 1;
  begin
    perform public.redeem_license(code1);
    raise exception 'code reused';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg = 'This licence code has already been used', msg; passed := passed + 1;
  end;
  begin
    perform public.redeem_license(code2);
    raise exception 'joined twice';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg = 'You are already a member of this campaign', msg; passed := passed + 1;
  end;
  assert (select count(*) from public.content) >= 1, 'member reads content'; passed := passed + 1;
  assert (select count(*) from public.campaigns) = 1, 'member sees own campaign only'; passed := passed + 1;
  assert (select count(*) from public.profiles) = 2, 'member sees self + co-member DM, not admin'; passed := passed + 1;
  assert (select count(*) from public.license_codes) = 0, 'member sees no codes'; passed := passed + 1;
  update public.profiles set display_name = 'Renamed' where id = p;
  assert (select display_name from public.profiles where id = p) = 'Renamed', 'rename self'; passed := passed + 1;
  insert into public.characters (campaign_id, name) values (c1, 'Bruenor') returning id into ch;
  begin
    insert into public.characters (campaign_id, name) values (c2, 'Elsewhere');
    raise exception 'character in a foreign campaign';
  exception when insufficient_privilege or foreign_key_violation then passed := passed + 1;
  end;
  begin
    update public.campaign_members set role = 'dm' where campaign_id = c1 and user_id = p;
    get diagnostics n = row_count;
    assert n = 0, 'player promoted self'; passed := passed + 1;
  end;
  reset role;

  -- DM: party view and overrides, no admin powers
  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.characters) = 1, 'DM sees party'; passed := passed + 1;
  update public.characters set data = '{"hp":3}' where id = ch;
  get diagnostics n = row_count;
  assert n = 1, 'DM overrides a character'; passed := passed + 1;
  update public.campaigns set settings = '{"encumbrance":"variant"}' where id = c1;
  get diagnostics n = row_count;
  assert n = 1, 'DM edits campaign settings'; passed := passed + 1;
  assert (select count(*) from public.license_codes) = 0, 'DM sees no codes'; passed := passed + 1;
  begin
    insert into public.campaign_members (campaign_id, user_id) values (c1, x);
    raise exception 'DM added a member';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  -- stranger can't touch the character
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.characters) = 0, 'stranger sees no characters'; passed := passed + 1;
  update public.characters set name = 'Hijacked' where id = ch;
  get diagnostics n = row_count;
  assert n = 0, 'stranger edited a character'; passed := passed + 1;
  reset role;

  -- admin revokes the player → character archived
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.campaign_members set revoked_at = now() where campaign_id = c1 and user_id = p;
  reset role;
  assert (select archived_at is not null from public.characters where id = ch), 'revocation archives'; passed := passed + 1;

  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.characters) = 0, 'archived character hidden from player'; passed := passed + 1;
  assert (select count(*) from public.content) = 0, 'revoked player loses content'; passed := passed + 1;
  assert (select count(*) from public.campaigns) = 0, 'revoked player loses campaign'; passed := passed + 1;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.characters where id = ch) = 1, 'DM still reads archived character'; passed := passed + 1;
  update public.characters set data = '{}' where id = ch;
  get diagnostics n = row_count;
  assert n = 0, 'archived character is read-only to DM'; passed := passed + 1;
  reset role;

  -- admin restores → character back
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  update public.campaign_members set revoked_at = null where campaign_id = c1 and user_id = p;
  reset role;
  assert (select archived_at is null from public.characters where id = ch), 'restore unarchives'; passed := passed + 1;

  -- expired and revoked codes
  update public.license_codes set expires_at = now() - interval '1 minute' where code = code2;
  update public.license_codes set revoked_at = now() where code = code3;
  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin
    perform public.redeem_license(code2);
    raise exception 'expired code accepted';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg = 'This licence code has expired', msg; passed := passed + 1;
  end;
  begin
    perform public.redeem_license(code3);
    raise exception 'revoked code accepted';
  exception when raise_exception then
    get stacked diagnostics msg = message_text;
    assert msg = 'Invalid licence code', msg; passed := passed + 1;
  end;
  reset role;

  -- anonymous (not signed in) gets nothing
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  begin
    perform count(*) from public.content;
    raise exception 'anon read content';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  begin
    perform public.redeem_license(code1);
    raise exception 'anon redeemed';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  reset role;

  raise exception 'ACCESS TESTS PASSED: % checks', passed;
end $$;
