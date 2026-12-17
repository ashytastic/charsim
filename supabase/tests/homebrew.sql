-- Access tests for homebrew items. Leaves no trace:
--   npx supabase db query --remote --yes -f supabase/tests/homebrew.sql
-- Success: the error message reads "HOMEBREW TESTS PASSED: n checks".
do $$
declare
  d uuid := gen_random_uuid(); p uuid := gen_random_uuid(); x uuid := gen_random_uuid();
  c1 uuid; c2 uuid; n int; passed int := 0;
begin
  update public.profiles set is_admin = false where is_admin;
  insert into auth.users (id, email) values (gen_random_uuid(), 'hb-admin@example.test'), (d, 'hb-dm@example.test'), (p, 'hb-p@example.test'), (x, 'hb-x@example.test');
  insert into public.campaigns (name) values ('HB campaign') returning id into c1;
  insert into public.campaigns (name) values ('HB other') returning id into c2;
  insert into public.campaign_members (campaign_id, user_id, role) values (c1, d, 'dm'), (c1, p, 'player'), (c2, x, 'player');

  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into public.homebrew_items (campaign_id, id, data) values (c1, 'hb-moon-blade', '{"name":"Moon Blade"}');
  update public.homebrew_items set data = '{"name":"Moon Blade +1"}' where id = 'hb-moon-blade';
  get diagnostics n = row_count; assert n = 1, 'DM edits'; passed := passed + 1;
  begin
    insert into public.homebrew_items (campaign_id, id, data) values (c2, 'hb-elsewhere', '{"name":"x"}');
    raise exception 'DM wrote to a campaign they do not run';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  begin
    insert into public.homebrew_items (campaign_id, id, data) values (c1, 'Bad Id', '{"name":"x"}');
    raise exception 'bad id accepted';
  exception when check_violation then passed := passed + 1;
  end;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.homebrew_items) = 1, 'player reads campaign homebrew'; passed := passed + 1;
  begin
    insert into public.homebrew_items (campaign_id, id, data) values (c1, 'hb-player-made', '{"name":"x"}');
    raise exception 'player created homebrew';
  exception when insufficient_privilege then passed := passed + 1;
  end;
  update public.homebrew_items set data = '{"name":"hacked"}' where id = 'hb-moon-blade';
  get diagnostics n = row_count; assert n = 0, 'player edited homebrew'; passed := passed + 1;
  delete from public.homebrew_items where id = 'hb-moon-blade';
  get diagnostics n = row_count; assert n = 0, 'player deleted homebrew'; passed := passed + 1;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', x, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.homebrew_items) = 0, 'other campaign sees nothing'; passed := passed + 1;
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', d, 'role', 'authenticated')::text, true);
  set local role authenticated;
  delete from public.homebrew_items where id = 'hb-moon-blade';
  get diagnostics n = row_count; assert n = 1, 'DM deletes'; passed := passed + 1;
  reset role;

  raise exception 'HOMEBREW TESTS PASSED: % checks', passed;
end $$;
