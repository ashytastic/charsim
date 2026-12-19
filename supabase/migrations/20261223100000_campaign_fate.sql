-- The fate system (AI DM milestone step 4): per campaign, the DM's fate budget, revival queue, history and their own
-- narration tellings (packages/engine/src/fate.ts FateData). DM and admin only: players never see it.
create table public.campaign_fate (
  campaign_id uuid primary key references public.campaigns (id) on delete cascade,
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 500000),
  updated_at timestamptz not null default now()
);
alter table public.campaign_fate enable row level security;
grant select, insert (campaign_id, data), update (data) on public.campaign_fate to authenticated;
grant select, insert, update, delete on public.campaign_fate to service_role;
create trigger campaign_fate_touch before update on public.campaign_fate
  for each row execute function private.touch_updated_at();
create policy "DM or admin reads" on public.campaign_fate for select to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
create policy "DM or admin creates" on public.campaign_fate for insert to authenticated
  with check ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
create policy "DM or admin edits" on public.campaign_fate for update to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm')
  with check ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
