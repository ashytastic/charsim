-- Milestone 2: accounts, licence codes, campaigns, characters, book content.
--
-- Access model (see app/docs/SPEC.md "Accounts"):
--   * The first account ever created becomes the one global admin; nobody can change is_admin through the API.
--   * Anyone can sign up, but an account sees nothing (not even book content) until it redeems a licence code
--     or the admin adds it to a campaign.
--   * Roles are per campaign (dm | player). Revoking a member archives their characters in that campaign:
--     hidden from them, read-only to admin/DM, restored when the membership is restored.
--   * Book content is readable only by the admin and active members of a live campaign.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create type public.campaign_role as enum ('dm', 'player');

-- ------------------------------------------------------------------------------------------------ tables
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 60),
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index profiles_one_admin on public.profiles (is_admin) where is_admin;

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  archived_at timestamptz
);

create table public.campaign_members (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.campaign_role not null default 'player',
  joined_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (campaign_id, user_id)
);
create index campaign_members_user_idx on public.campaign_members (user_id);

create table public.license_codes (
  code text primary key,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  redeemed_by uuid references public.profiles (id) on delete set null,
  redeemed_at timestamptz,
  revoked_at timestamptz
);
create index license_codes_campaign_idx on public.license_codes (campaign_id);

create table public.characters (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null,
  owner_id uuid not null default auth.uid(),
  name text not null default '' check (char_length(name) <= 100),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (campaign_id, owner_id) references public.campaign_members (campaign_id, user_id) on delete cascade
);
create index characters_owner_idx on public.characters (owner_id);

-- Extracted book content, seeded from the private data repo with the secret key. Never in the app bundle.
create table public.content (
  book text not null,
  collection text not null,
  id text not null,
  data jsonb not null,
  primary key (book, collection, id)
);
create index content_collection_idx on public.content (collection);

-- ------------------------------------------------------------------------------------------------ helpers
-- security definer so policies can consult memberships without recursing through RLS.
create function private.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = auth.uid()), false)
$$;

/** The caller's role in a live campaign, or null when not an active member. */
create function private.member_role(c uuid) returns public.campaign_role
language sql stable security definer set search_path = '' as $$
  select m.role from public.campaign_members m join public.campaigns k on k.id = m.campaign_id
  where m.campaign_id = c and m.user_id = auth.uid() and m.revoked_at is null and k.archived_at is null
$$;

/** Admin, or an active member of at least one live campaign. */
create function private.has_access() returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin() or exists (
    select 1 from public.campaign_members m join public.campaigns k on k.id = m.campaign_id
    where m.user_id = auth.uid() and m.revoked_at is null and k.archived_at is null)
$$;

/** True when the caller and `other` are both active members of the same live campaign. */
create function private.shares_campaign(other uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.campaign_members a
    join public.campaign_members b on b.campaign_id = a.campaign_id
    join public.campaigns k on k.id = a.campaign_id
    where a.user_id = auth.uid() and b.user_id = other
      and a.revoked_at is null and b.revoked_at is null and k.archived_at is null)
$$;

/** 10 characters from an alphabet without look-alikes (no 0/O, 1/I/L): about 50 bits. */
create function private.new_license_code() returns text
language sql volatile set search_path = '' as $$
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', (get_byte(b, i) % 31) + 1, 1), '' order by i)
  from (select extensions.gen_random_bytes(10) as b) r, generate_series(0, 9) as i
$$;
alter table public.license_codes alter column code set default private.new_license_code();

grant execute on all functions in schema private to authenticated;

-- ------------------------------------------------------------------------------------------------ triggers
-- New auth user → profile. The first profile ever becomes the admin (serialised so two first sign-ups can't race).
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('profiles_first_admin'));
  insert into public.profiles (id, display_name, is_admin)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), split_part(coalesce(new.email, ''), '@', 1)), 60),
    not exists (select 1 from public.profiles where is_admin)
  );
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- Revoking a membership archives that member's characters in the campaign; restoring it brings them back.
create function private.on_membership_revoked() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.revoked_at is not null and old.revoked_at is null then
    update public.characters set archived_at = new.revoked_at
    where campaign_id = new.campaign_id and owner_id = new.user_id and archived_at is null;
  elsif new.revoked_at is null and old.revoked_at is not null then
    update public.characters set archived_at = null
    where campaign_id = new.campaign_id and owner_id = new.user_id;
  end if;
  return new;
end $$;
create trigger on_membership_revoked after update of revoked_at on public.campaign_members
  for each row execute function private.on_membership_revoked();

create function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger characters_touch before update on public.characters
  for each row execute function private.touch_updated_at();

-- ------------------------------------------------------------------------------------------------ RPC
/** Redeem a single-use licence code: joins (or rejoins) its campaign as a player. Returns the campaign id. */
create function public.redeem_license(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  l public.license_codes;
begin
  if uid is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  select * into l from public.license_codes
  where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')) for update;
  if not found or l.revoked_at is not null then raise exception 'Invalid licence code' using errcode = 'P0001'; end if;
  if l.redeemed_at is not null then raise exception 'This licence code has already been used' using errcode = 'P0001'; end if;
  if l.expires_at < now() then raise exception 'This licence code has expired' using errcode = 'P0001'; end if;
  if exists (select 1 from public.campaign_members where campaign_id = l.campaign_id and user_id = uid and revoked_at is null) then
    raise exception 'You are already a member of this campaign' using errcode = 'P0001';
  end if;
  insert into public.campaign_members (campaign_id, user_id, role) values (l.campaign_id, uid, 'player')
  on conflict (campaign_id, user_id) do update set revoked_at = null;
  update public.license_codes set redeemed_by = uid, redeemed_at = now() where code = l.code;
  return l.campaign_id;
end $$;
revoke execute on function public.redeem_license(text) from public, anon;
grant execute on function public.redeem_license(text) to authenticated;

-- ------------------------------------------------------------------------------------------------ grants
revoke all on all tables in schema public from anon, authenticated;
grant select, update (display_name) on public.profiles to authenticated;
grant select, insert, update, delete on public.campaigns, public.campaign_members, public.license_codes to authenticated;
grant select, delete, insert (campaign_id, owner_id, name, data), update (name, data) on public.characters to authenticated;
grant select on public.content to authenticated;

-- ------------------------------------------------------------------------------------------------ RLS
alter table public.profiles enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_members enable row level security;
alter table public.license_codes enable row level security;
alter table public.characters enable row level security;
alter table public.content enable row level security;

create policy "own, co-member or admin" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()) or private.shares_campaign(id));
create policy "own name" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "member or admin" on public.campaigns for select to authenticated
  using ((select private.is_admin()) or private.member_role(id) is not null);
create policy "admin creates" on public.campaigns for insert to authenticated with check ((select private.is_admin()));
create policy "admin or DM edits" on public.campaigns for update to authenticated
  using ((select private.is_admin()) or private.member_role(id) = 'dm')
  with check ((select private.is_admin()) or private.member_role(id) = 'dm');
create policy "admin deletes" on public.campaigns for delete to authenticated using ((select private.is_admin()));

create policy "self, co-members, admin" on public.campaign_members for select to authenticated
  using ((select private.is_admin()) or user_id = (select auth.uid())
         or private.member_role(campaign_id) = 'dm'
         or (revoked_at is null and private.member_role(campaign_id) is not null));
create policy "admin manages" on public.campaign_members for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "admin only" on public.license_codes for all to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

create policy "owner (live), DM or admin reads" on public.characters for select to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'
         or (owner_id = (select auth.uid()) and archived_at is null and private.member_role(campaign_id) is not null));
create policy "members create their own" on public.characters for insert to authenticated
  with check (owner_id = (select auth.uid()) and private.member_role(campaign_id) is not null);
create policy "owner, DM or admin edits live characters" on public.characters for update to authenticated
  using (archived_at is null and ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'
         or (owner_id = (select auth.uid()) and private.member_role(campaign_id) is not null)))
  with check (archived_at is null);
create policy "owner or admin deletes live characters" on public.characters for delete to authenticated
  using (archived_at is null and ((select private.is_admin())
         or (owner_id = (select auth.uid()) and private.member_role(campaign_id) is not null)));

create policy "licensed users read" on public.content for select to authenticated using ((select private.has_access()));
