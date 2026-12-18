-- Players aim spells and attacks at the monsters in the DM's combat tracker.
-- campaign_enemies(campaign): the monsters of STARTED combats (round >= 1) for any member: names only (plus who put
-- which effect on them, so a caster's sheet can end its own effects). No hit points, no stat blocks, no unstarted
-- encounters (spoilers). combat_events: what a player's sheet does to one of them (damage, healing, an effect, the
-- end of an effect); the DM's tracker claims each row by deleting it and applies it to the saved combat.

/** Campaign of an encounter, without exposing the encounter row. */
create function private.encounter_campaign(e uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select x.campaign_id from public.encounters x where x.id = e
$$;
grant execute on function private.encounter_campaign(uuid) to authenticated;

create function public.campaign_enemies(p_campaign uuid)
returns table (encounter_id uuid, encounter_name text, uid text, name text, down boolean, effects jsonb)
language sql stable security definer set search_path = '' as $$
  select e.id, e.name, c ->> 'uid', c ->> 'name',
         coalesce((c ->> 'hp')::numeric <= 0, false),
         coalesce((select jsonb_agg(jsonb_build_object('castUid', f ->> 'castUid', 'fromId', f ->> 'fromId'))
                   from jsonb_array_elements(coalesce(c -> 'effects', '[]'::jsonb)) f), '[]'::jsonb)
  from public.encounters e
  cross join lateral jsonb_array_elements(coalesce(e.data -> 'combat' -> 'combatants', '[]'::jsonb)) c
  where e.campaign_id = p_campaign
    and (private.member_role(p_campaign) is not null or private.is_admin())
    and jsonb_typeof(e.data -> 'combat' -> 'round') = 'number' and (e.data -> 'combat' ->> 'round')::numeric >= 1
    and c ->> 'kind' = 'monster' and not coalesce((c ->> 'out')::boolean, false)
  order by e.updated_at desc, c ->> 'name'
$$;
revoke execute on function public.campaign_enemies(uuid) from public, anon;
grant execute on function public.campaign_enemies(uuid) to authenticated;

create table public.combat_events (
  id uuid primary key default gen_random_uuid(),
  encounter_id uuid not null references public.encounters (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  /** The combatant's uid in encounters.data.combat. */
  target text not null check (char_length(target) between 1 and 64),
  from_character_id uuid references public.characters (id) on delete cascade,
  from_name text not null check (char_length(from_name) between 1 and 100),
  created_by uuid not null default auth.uid(),
  event jsonb not null check (jsonb_typeof(event) = 'object' and pg_column_size(event) < 8000),
  created_at timestamptz not null default now()
);
create index combat_events_encounter_idx on public.combat_events (encounter_id);
alter table public.combat_events enable row level security;
grant select, delete, insert (encounter_id, campaign_id, target, from_character_id, from_name, event) on public.combat_events to authenticated;
grant select, insert, update, delete on public.combat_events to service_role;

-- Any member, from a character they own (DMs: any), at an encounter of the same campaign.
create policy "members of the campaign send" on public.combat_events for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and campaign_id = private.encounter_campaign(encounter_id)
    and private.member_role(campaign_id) is not null
    and (from_character_id is null
         or (private.character_campaign(from_character_id) = campaign_id
             and (private.character_owner(from_character_id) = (select auth.uid()) or private.member_role(campaign_id) = 'dm'))));
create policy "sender, DM or admin reads" on public.combat_events for select to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'
         or (private.member_role(campaign_id) is not null and created_by = (select auth.uid())));
-- Only the DM's tracker (or an admin) applies a row, by deleting it.
create policy "DM or admin applies" on public.combat_events for delete to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm');

alter publication supabase_realtime add table public.combat_events;
