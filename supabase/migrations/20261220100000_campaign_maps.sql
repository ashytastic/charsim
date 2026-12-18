-- Adventure maps and the DM's own maps, shown to players with fog of war (DRAFT: not pushed or tested yet).
-- adventure-maps: cropped from the owner's adventure scans by data/scripts/build/adventure-maps.py, read by licensed users.
-- campaign-maps: the DM's uploads at <campaign id>/<file>, read by the campaign's members.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('adventure-maps', 'adventure-maps', false, 10485760, array['image/webp', 'image/png', 'image/jpeg']),
  ('campaign-maps', 'campaign-maps', false, 10485760, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

create function private.path_campaign(p text) returns uuid
language sql immutable set search_path = '' as $$
  select case when p ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' then substr(p, 1, 36)::uuid end
$$;

create policy "licensed users read adventure maps" on storage.objects for select to authenticated
  using (bucket_id = 'adventure-maps' and (select private.has_access()));
create policy "members read campaign maps" on storage.objects for select to authenticated
  using (bucket_id = 'campaign-maps' and ((select private.is_admin()) or private.member_role(private.path_campaign(name)) is not null));
create policy "DM uploads campaign maps" on storage.objects for insert to authenticated
  with check (bucket_id = 'campaign-maps' and ((select private.is_admin()) or private.member_role(private.path_campaign(name)) = 'dm'));
create policy "DM deletes campaign maps" on storage.objects for delete to authenticated
  using (bucket_id = 'campaign-maps' and ((select private.is_admin()) or private.member_role(private.path_campaign(name)) = 'dm'));

create table public.campaign_maps (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  bucket text not null check (bucket in ('adventure-maps', 'campaign-maps')),
  -- object path: "lmop/cragmaw-hideout.webp", or "<campaign id>/<file>" for uploads
  image text not null check (char_length(image) between 1 and 300),
  width int not null check (width > 0),
  height int not null check (height > 0),
  -- fog of war: uncovered rectangles as fractions of the image, [[x, y, w, h], ...]
  revealed jsonb not null default '[]' check (jsonb_typeof(revealed) = 'array' and pg_column_size(revealed) < 100000),
  fog boolean not null default true,
  shared boolean not null default false,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (bucket <> 'campaign-maps' or private.path_campaign(image) = campaign_id)
);
create index campaign_maps_campaign on public.campaign_maps (campaign_id, created_at);
alter table public.campaign_maps enable row level security;
grant select, delete, insert (campaign_id, name, bucket, image, width, height, revealed, fog, shared), update (name, revealed, fog, shared)
  on public.campaign_maps to authenticated;
grant select, insert, update, delete on public.campaign_maps to service_role;
create trigger campaign_maps_touch before update on public.campaign_maps
  for each row execute function private.touch_updated_at();

create policy "DM, admin, or members when shared, read" on public.campaign_maps for select to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm' or (shared and private.member_role(campaign_id) is not null));
create policy "DM or admin creates" on public.campaign_maps for insert to authenticated
  with check (created_by = (select auth.uid()) and ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'));
create policy "DM or admin edits" on public.campaign_maps for update to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm')
  with check ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');
create policy "DM or admin deletes" on public.campaign_maps for delete to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');

alter publication supabase_realtime add table public.campaign_maps;
