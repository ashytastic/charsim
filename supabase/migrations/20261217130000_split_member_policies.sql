-- The admin "for all" policy overlapped the select policy (advisor: multiple_permissive_policies).
-- Admin reads are already covered by "self, co-members, admin"; keep admin writes separate.
drop policy "admin manages" on public.campaign_members;
create policy "admin adds" on public.campaign_members for insert to authenticated with check ((select private.is_admin()));
create policy "admin updates" on public.campaign_members for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "admin removes" on public.campaign_members for delete to authenticated using ((select private.is_admin()));

-- redeem_license is deliberately SECURITY DEFINER and callable by signed-in users: it is the only way to join a
-- campaign, and it validates the code itself.
comment on function public.redeem_license(text) is 'Redeem a single-use licence code (intentionally security definer; validates the code).';
