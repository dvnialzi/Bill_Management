-- Run once on an existing Storage project. This changes permissions without deleting bills.
begin;

grant delete on public.bill_entries to authenticated;

drop policy if exists "Delete owned bills" on public.bill_entries;
create policy "Delete owned bills" on public.bill_entries for delete to authenticated
  using ((select auth.uid()) = user_id);

commit;
