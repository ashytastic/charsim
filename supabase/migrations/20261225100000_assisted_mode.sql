-- Assisted mode (campaign setting "assisted", stored as "solo" before): the players play with the AI DM, so every
-- active member of such a campaign may run what the DM runs: the story (campaign_flow), fate, encounters and their
-- combat (combat_events), battle maps, and the hits that land on characters. They read the whole party (the tracker
-- derives everyone's sheet), but change another player's character only through apply_character_play: its play state.

/** The campaign plays in assisted mode (and isn't archived). */
create function private.assisted(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select (k.settings->>'assisted')::boolean or (k.settings->>'solo')::boolean
                   from public.campaigns k where k.id = c and k.archived_at is null), false)
$$;

/** Runs the campaign's table: an admin, its DM, or any active member when it plays in assisted mode. */
create function private.can_run(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.is_admin() or private.member_role(c) = 'dm' or (private.member_role(c) is not null and private.assisted(c))
$$;

-- encounters
create policy "assisted members read" on public.encounters for select to authenticated using (private.can_run(campaign_id));
create policy "assisted members create" on public.encounters for insert to authenticated
  with check (created_by = (select auth.uid()) and private.can_run(campaign_id));
create policy "assisted members edit" on public.encounters for update to authenticated
  using (private.can_run(campaign_id)) with check (private.can_run(campaign_id));

-- story and fate
create policy "assisted members read" on public.campaign_flow for select to authenticated using (private.can_run(campaign_id));
create policy "assisted members create" on public.campaign_flow for insert to authenticated with check (private.can_run(campaign_id));
create policy "assisted members edit" on public.campaign_flow for update to authenticated
  using (private.can_run(campaign_id)) with check (private.can_run(campaign_id));
create policy "assisted members read" on public.campaign_fate for select to authenticated using (private.can_run(campaign_id));
create policy "assisted members create" on public.campaign_fate for insert to authenticated with check (private.can_run(campaign_id));
create policy "assisted members edit" on public.campaign_fate for update to authenticated
  using (private.can_run(campaign_id)) with check (private.can_run(campaign_id));

-- battle maps
create policy "assisted members read" on public.campaign_maps for select to authenticated using (private.can_run(campaign_id));
create policy "assisted members create" on public.campaign_maps for insert to authenticated
  with check (created_by = (select auth.uid()) and private.can_run(campaign_id));
create policy "assisted members edit" on public.campaign_maps for update to authenticated
  using (private.can_run(campaign_id)) with check (private.can_run(campaign_id));

-- what players' sheets send to the fight, and the hits and buffs on characters
create policy "assisted members read" on public.combat_events for select to authenticated using (private.can_run(campaign_id));
create policy "assisted members apply" on public.combat_events for delete to authenticated using (private.can_run(campaign_id));
create policy "assisted members read" on public.character_hp_events for select to authenticated using (private.can_run(campaign_id));
create policy "assisted members apply" on public.character_hp_events for delete to authenticated using (private.can_run(campaign_id));
create policy "assisted members read" on public.character_effects for select to authenticated using (private.can_run(campaign_id));
create policy "assisted members end" on public.character_effects for delete to authenticated using (private.can_run(campaign_id));

-- the party
create policy "assisted members read the party" on public.characters for select to authenticated
  using (archived_at is null and private.member_role(campaign_id) is not null and private.assisted(campaign_id));

/**
 * A hit or a heal applied away from the character's sheet: only its play state (hit points, death saves, conditions,
 * concentration, effects) changes, and only if nothing changed since `expected` (the caller reads again and retries).
 * For the owner, and for whoever runs the campaign's table. Returns false when it changed meanwhile.
 */
create function public.apply_character_play(p_character uuid, p_play jsonb, p_expected timestamptz) returns boolean
language plpgsql security definer set search_path = '' as $$
declare k uuid; o uuid;
begin
  select campaign_id, owner_id into k, o from public.characters where id = p_character and archived_at is null;
  if k is null then raise exception 'character not found'; end if;
  if not (private.can_run(k) or (o = auth.uid() and private.member_role(k) is not null)) then raise exception 'not allowed'; end if;
  if jsonb_typeof(p_play) <> 'object' then raise exception 'play must be an object'; end if;
  update public.characters set data = jsonb_set(data, '{play}', p_play)
    where id = p_character and updated_at = p_expected and archived_at is null;
  return found;
end $$;
revoke execute on function public.apply_character_play(uuid, jsonb, timestamptz) from public, anon;
grant execute on function public.apply_character_play(uuid, jsonb, timestamptz) to authenticated;

alter publication supabase_realtime add table public.encounters;
alter publication supabase_realtime add table public.campaign_flow;
