-- Spell damage and healing between characters: the caster's sheet rolls, the target's sheet applies it.
-- A row is a pending hit-point change for one character (Cure Wounds on the fighter, the cleric caught in a Fireball).
-- The target's owner claims it by deleting it (delete … returning: one sheet applies it, once) and applies it through
-- their own sheet: temporary HP first, Wild Shape form, resistances, a save or the attack roll against their AC.
-- `event` holds numbers only (amount, kind, damage type, save DC, attack total, spell name), never rules text.
create table public.character_hp_events (
  id uuid primary key default gen_random_uuid(),
  character_id uuid not null references public.characters (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  from_character_id uuid references public.characters (id) on delete cascade,
  from_name text not null check (char_length(from_name) between 1 and 100),
  created_by uuid not null default auth.uid(),
  event jsonb not null check (jsonb_typeof(event) = 'object' and pg_column_size(event) < 4000),
  created_at timestamptz not null default now()
);
create index character_hp_events_target_idx on public.character_hp_events (character_id);
alter table public.character_hp_events enable row level security;
grant select, delete, insert (character_id, campaign_id, from_character_id, from_name, event) on public.character_hp_events to authenticated;
grant select, insert, update, delete on public.character_hp_events to service_role;

-- Same rules as character_effects: any active member, from a character they own (DMs: any), onto a live character of the campaign.
create policy "members of the campaign add" on public.character_hp_events for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and campaign_id = private.character_campaign(character_id)
    and private.member_role(campaign_id) is not null
    and (from_character_id is null
         or (private.character_campaign(from_character_id) = campaign_id
             and (private.character_owner(from_character_id) = (select auth.uid()) or private.member_role(campaign_id) = 'dm'))));
create policy "target owner, caster, DM or admin reads" on public.character_hp_events for select to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'
         or (private.member_role(campaign_id) is not null
             and (created_by = (select auth.uid()) or private.character_owner(character_id) = (select auth.uid()))));
-- Only the target's owner, the DM or an admin applies (deletes) it; the caster can't take it back once sent.
create policy "target owner, DM or admin applies" on public.character_hp_events for delete to authenticated
  using ((select private.is_admin()) or private.member_role(campaign_id) = 'dm'
         or (private.member_role(campaign_id) is not null and private.character_owner(character_id) = (select auth.uid())));

alter publication supabase_realtime add table public.character_hp_events;
