-- An admin playing a sheet they don't own (opened from the admin pages, or a test account's character) could not
-- send hit point changes, buffs or combat events from it: the insert policies only allowed the character's owner
-- or the campaign's DM. Admins may now send as either, like the select/delete policies already allow.

drop policy "members of the campaign add" on public.character_hp_events;
create policy "members of the campaign add" on public.character_hp_events for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and campaign_id = private.character_campaign(character_id)
    and (private.member_role(campaign_id) is not null or (select private.is_admin()))
    and (from_character_id is null
         or (private.character_campaign(from_character_id) = campaign_id
             and (private.character_owner(from_character_id) = (select auth.uid()) or private.member_role(campaign_id) = 'dm' or (select private.is_admin())))));

drop policy "members of the campaign add" on public.character_effects;
create policy "members of the campaign add" on public.character_effects for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and campaign_id = private.character_campaign(character_id)
    and (private.member_role(campaign_id) is not null or (select private.is_admin()))
    and (from_character_id is null
         or (private.character_campaign(from_character_id) = campaign_id
             and (private.character_owner(from_character_id) = (select auth.uid()) or private.member_role(campaign_id) = 'dm' or (select private.is_admin())))));

drop policy "members of the campaign send" on public.combat_events;
create policy "members of the campaign send" on public.combat_events for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and campaign_id = private.encounter_campaign(encounter_id)
    and (private.member_role(campaign_id) is not null or (select private.is_admin()))
    and (from_character_id is null
         or (private.character_campaign(from_character_id) = campaign_id
             and (private.character_owner(from_character_id) = (select auth.uid()) or private.member_role(campaign_id) = 'dm' or (select private.is_admin())))));
