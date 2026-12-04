-- Existing Billbook projects only. New projects use schema.sql.
begin;

create table if not exists public.bill_people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 100)
);
create unique index if not exists bill_people_owner_name on public.bill_people (user_id, lower(name));

alter table public.bill_people enable row level security;
revoke all on public.bill_people from anon, authenticated;
grant select, insert on public.bill_people to authenticated;
drop policy if exists "Read owned people" on public.bill_people;
create policy "Read owned people" on public.bill_people for select to authenticated
  using ((select auth.uid()) = user_id);
drop policy if exists "Create owned people" on public.bill_people;
create policy "Create owned people" on public.bill_people for insert to authenticated
  with check ((select auth.uid()) = user_id);

alter table public.bill_entries add column if not exists person_ids uuid[] not null default '{}';

create or replace function public.validate_bill_people()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(array_ndims(new.person_ids), 1) <> 1 then
    raise exception 'Bill people must be a one-dimensional list' using errcode = '23514';
  end if;
  if cardinality(new.person_ids) <> (select count(distinct person_id) from unnest(new.person_ids) as ids(person_id)) then
    raise exception 'Bill people must be distinct and non-null' using errcode = '23514';
  end if;
  if cardinality(new.person_ids) <> (
    select count(*) from public.bill_people p where p.user_id = new.user_id and p.id = any(new.person_ids)
  ) then
    raise exception 'Each person must belong to the bill owner' using errcode = '23503';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_bill_people() from public, anon, authenticated;

create or replace trigger validate_bill_people
  before insert or update of person_ids, user_id on public.bill_entries
  for each row execute function public.validate_bill_people();

commit;
