-- Campaign flow (AI DM milestone step 5): per campaign, where the party is in the book adventure (packages/engine/src/flow.ts
-- FlowProgress): chapter, location, scene, flags, quests, log and learned proposal weights. DM and admin only.
create table public.campaign_flow (
  campaign_id uuid primary key references public.campaigns (id) on delete cascade,
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 500000),
  updated_at timestamptz not null default now()
);
alter table public.campaign_flow enable row level security;
grant select, insert (campaign_id, data), update (data) on public.campaign_flow to authenticated;
grant select, insert, update, delete on public.campaign_flow to service_role;
create trigger campaign_flow_touch before update on public.campaign_flow
  for each row execute function private.touch_updated_at();
create policy "DM or admin reads" on public.campaign_flow for select to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
create policy "DM or admin creates" on public.campaign_flow for insert to authenticated
  with check ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
create policy "DM or admin edits" on public.campaign_flow for update to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm')
  with check ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
