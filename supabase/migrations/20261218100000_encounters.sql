-- Milestone 7: encounters built by a campaign's DM (or the admin). Players never see them (spoilers).
-- `data`: { name, party[], choice, death, wornDown, environment, budgetOverride?, groups[], rewards, awarded? } (shape owned by the app).
create table public.encounters (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 100000),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index encounters_campaign on public.encounters (campaign_id, updated_at desc);
alter table public.encounters enable row level security;
grant select, delete, insert (campaign_id, name, data), update (name, data) on public.encounters to authenticated;
grant select, insert, update, delete on public.encounters to service_role;
create trigger encounters_touch before update on public.encounters
  for each row execute function private.touch_updated_at();

create policy "DM or admin reads" on public.encounters for select to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
create policy "DM or admin creates" on public.encounters for insert to authenticated
  with check (created_by = (select auth.uid()) and ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'));
create policy "DM or admin edits" on public.encounters for update to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm')
  with check ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
create policy "DM or admin deletes" on public.encounters for delete to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');

-- Open sheets follow changes made elsewhere (a DM's override, rewards). Realtime respects the select policies.
alter publication supabase_realtime add table public.characters;
