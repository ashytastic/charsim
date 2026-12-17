-- Living sheet (Milestone 4): player-only notes, effects one character puts on another (buffs, debuffs), and the party list.

-- ------------------------------------------------------------------------------------------------ helpers
/** Campaign of a live (not archived) character, without exposing the character row. */
create function private.character_campaign(ch uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.campaign_id from public.characters c where c.id = ch and c.archived_at is null
$$;

/** Owner of a character. */
create function private.character_owner(ch uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select c.owner_id from public.characters c where c.id = ch
$$;
grant execute on function private.character_campaign(uuid), private.character_owner(uuid) to authenticated;

-- ------------------------------------------------------------------------------------------------ notes
-- Notes on the sheet are the player's own: only the character's owner can read or write them. Not the DM, not an admin.
create table public.character_notes (
  character_id uuid primary key references public.characters (id) on delete cascade,
  owner_id uuid not null default auth.uid(),
  body text not null default '' check (char_length(body) <= 20000),
  updated_at timestamptz not null default now()
);
alter table public.character_notes enable row level security;
grant select, insert (character_id, body), update (body) on public.character_notes to authenticated;
grant select, insert, update, delete on public.character_notes to service_role;
create policy "character owner only" on public.character_notes for all to authenticated
  using (owner_id = (select auth.uid()) and private.character_owner(character_id) = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and private.character_owner(character_id) = (select auth.uid())
              and private.character_campaign(character_id) is not null);
create trigger character_notes_touch before update on public.character_notes
  for each row execute function private.touch_updated_at();

-- ------------------------------------------------------------------------------------------------ shared effects
-- A buff or debuff cast by one character on another character in the same campaign (Shield of Faith on the fighter).
-- `effect` holds engine mechanics only (an ActiveEffect without uid/from), never rules text.
create table public.character_effects (
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null references public.characters (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  from_character_id uuid references public.characters (id) on delete cascade,
  from_name text not null check (char_length(from_name) between 1 and 100),
  created_by uuid not null default auth.uid(),
  effect jsonb not null check (jsonb_typeof(effect) = 'object' and pg_column_size(effect) < 8000),
  created_at timestamptz not null default now()
);
create index character_effects_target_idx on public.character_effects (character_id);
alter table public.character_effects enable row level security;
grant select, delete, insert (character_id, campaign_id, from_character_id, from_name, effect) on public.character_effects to authenticated;
grant select, insert, update, delete on public.character_effects to service_role;

-- Any active member may put an effect on a live character of their campaign, from a character they own (DMs: any).
create policy "members of the campaign add" on public.character_effects for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and campaign_id = private.character_campaign(character_id)
    and private.member_role(campaign_id) is not null
    and (from_character_id is null
         or (private.character_campaign(from_character_id) = campaign_id
             and (private.character_owner(from_character_id) = (select auth.uid()) or private.member_role(campaign_id) = 'dm'))));
-- Seen (and ended) by the target's owner, whoever cast it, the campaign's DM and admins.
create policy "target owner, caster, DM or admin reads" on public.character_effects for select to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'
         or (private.member_role(campaign_id) is not null
             and (created_by = (select auth.uid()) or private.character_owner(character_id) = (select auth.uid()))));
create policy "target owner, caster, DM or admin ends" on public.character_effects for delete to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'
         or (private.member_role(campaign_id) is not null
             and (created_by = (select auth.uid()) or private.character_owner(character_id) = (select auth.uid()))));

-- Live updates on the target's sheet (Realtime applies the select policy above).
alter publication supabase_realtime add table public.character_effects;

-- ------------------------------------------------------------------------------------------------ party
/** The finished, live characters of a campaign (id, name, owner) for its members: the cast dialog's party list. */
create function public.campaign_party(p_campaign uuid) returns table (id uuid, name text, owner_id uuid)
language sql stable security definer set search_path = '' as $$
  select c.id, c.name, c.owner_id from public.characters c
  where c.campaign_id = p_campaign and c.archived_at is null and coalesce((c.data ->> 'complete')::boolean, false)
    and (private.member_role(p_campaign) is not null or private.is_admin())
  order by c.name
$$;
revoke execute on function public.campaign_party(uuid) from public, anon;
grant execute on function public.campaign_party(uuid) to authenticated;
