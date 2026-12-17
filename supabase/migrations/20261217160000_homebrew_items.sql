-- Milestone 5: homebrew magic items, made by a campaign's DM (or the admin) with the in-app questionnaire.
-- `data` is a MagicItem (schema in packages/schema) with source { book: "HOMEBREW" }; validated by the app with zod.
create table public.homebrew_items (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  id text not null check (id ~ '^hb-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(id) <= 80),
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 20000),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (campaign_id, id)
);
alter table public.homebrew_items enable row level security;
grant select, delete, insert (campaign_id, id, data), update (data) on public.homebrew_items to authenticated;
grant select, insert, update, delete on public.homebrew_items to service_role;
create trigger homebrew_items_touch before update on public.homebrew_items
  for each row execute function private.touch_updated_at();

create policy "members read" on public.homebrew_items for select to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) is not null);
create policy "DM or admin creates" on public.homebrew_items for insert to authenticated
  with check (created_by = (select auth.uid()) and ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'));
create policy "DM or admin edits" on public.homebrew_items for update to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm')
  with check ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
create policy "DM or admin deletes" on public.homebrew_items for delete to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
