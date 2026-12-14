begin;

create table public.bill_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  series_id uuid not null default gen_random_uuid(),
  billing_month date not null check (extract(day from billing_month) = 1),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  amount numeric(12, 2) not null check (amount >= 0 and amount < 'Infinity'::numeric),
  due_date date not null,
  months_remaining integer check (months_remaining between 1 and 1200),
  payment_url text check (length(payment_url) <= 2048 and payment_url like 'https://%'),
  reminder_days integer check (reminder_days in (0, 1, 3, 7)),
  reminder_email text constraint bill_entries_reminder_email_valid check (
    char_length(reminder_email) <= 254 and reminder_email ~
      $email$^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$$email$
  ),
  person_ids uuid[] not null default '{}',
  paid_at timestamptz,
  unique (user_id, series_id, billing_month)
);

create index bill_entries_owner_month on public.bill_entries (user_id, billing_month);
create index bill_entries_reminder_date on public.bill_entries ((due_date - reminder_days))
  where paid_at is null and reminder_days is not null;

alter table public.bill_entries enable row level security;
revoke all on public.bill_entries from anon, authenticated;
grant select, insert, update, delete on public.bill_entries to authenticated;
create policy "Read owned bills" on public.bill_entries for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Create owned bills" on public.bill_entries for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Edit owned bills" on public.bill_entries for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Delete owned bills" on public.bill_entries for delete to authenticated
  using ((select auth.uid()) = user_id);

create table public.bill_people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 100)
);
create unique index bill_people_owner_name on public.bill_people (user_id, lower(name));

alter table public.bill_people enable row level security;
revoke all on public.bill_people from anon, authenticated;
grant select, insert on public.bill_people to authenticated;
create policy "Read owned people" on public.bill_people for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Create owned people" on public.bill_people for insert to authenticated
  with check ((select auth.uid()) = user_id);

create function public.validate_bill_people()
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

create trigger validate_bill_people
  before insert or update of person_ids, user_id on public.bill_entries
  for each row execute function public.validate_bill_people();

create table public.bill_reminder_log (
  bill_id uuid not null references public.bill_entries(id) on delete cascade,
  due_date date not null,
  reminder_days integer not null,
  sent_at timestamptz not null default now(),
  primary key (bill_id, due_date, reminder_days)
);
alter table public.bill_reminder_log enable row level security;
revoke all on public.bill_reminder_log from anon, authenticated;
grant select, insert, update on public.bill_reminder_log to service_role;
grant select on public.bill_entries to service_role;

create function public.pending_bill_reminders()
returns table (
  id uuid,
  name text,
  amount numeric,
  due_date date,
  reminder_days integer,
  email text
)
language sql
stable
security definer
set search_path = ''
as $$
  select b.id, b.name, b.amount, b.due_date, b.reminder_days, u.email::text
  from public.bill_entries b
  join auth.users u on u.id = b.user_id
  where b.paid_at is null
    and b.reminder_days is not null
    and u.email_confirmed_at is not null
    and u.email is not null
    and b.due_date - b.reminder_days = (now() at time zone 'Asia/Kuala_Lumpur')::date
    and not exists (
      select from public.bill_reminder_log l
      where l.bill_id = b.id and l.due_date = b.due_date and l.reminder_days = b.reminder_days
    )
  order by b.id
  limit 100;
$$;
revoke all on function public.pending_bill_reminders() from public, anon, authenticated;
grant execute on function public.pending_bill_reminders() to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('billbook-payment-qr', 'billbook-payment-qr', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy "Read own payment QR" on storage.objects for select to authenticated
  using (bucket_id = 'billbook-payment-qr' and name = (select auth.uid())::text || '/payment-qr');

create policy "Upload own payment QR" on storage.objects for insert to authenticated
  with check (bucket_id = 'billbook-payment-qr' and name = (select auth.uid())::text || '/payment-qr');

create policy "Replace own payment QR" on storage.objects for update to authenticated
  using (bucket_id = 'billbook-payment-qr' and name = (select auth.uid())::text || '/payment-qr')
  with check (bucket_id = 'billbook-payment-qr' and name = (select auth.uid())::text || '/payment-qr');

create function public.mark_bill_paid(p_bill_id uuid)
returns date
language plpgsql
security invoker
set search_path = ''
as $$
declare
  bill public.bill_entries%rowtype;
  next_month date;
begin
  select * into bill
  from public.bill_entries
  where id = p_bill_id and user_id = (select auth.uid())
  for update;

  if not found then
    raise exception 'Bill not found.' using errcode = 'P0002';
  end if;

  if bill.paid_at is not null then
    return null;
  end if;

  update public.bill_entries set paid_at = now() where id = bill.id;
  if bill.months_remaining is null or bill.months_remaining <= 1 then
    return null;
  end if;

  next_month := (bill.billing_month + interval '1 month')::date;
  insert into public.bill_entries (
    user_id, series_id, billing_month, name, amount, due_date, months_remaining,
    payment_url, reminder_days, reminder_email, person_ids
  )
  values (
    bill.user_id, bill.series_id, next_month, bill.name, bill.amount,
    (bill.due_date + interval '1 month')::date, bill.months_remaining - 1,
    bill.payment_url, bill.reminder_days, bill.reminder_email, bill.person_ids
  )
  on conflict (user_id, series_id, billing_month) do nothing;

  return next_month;
end;
$$;
revoke all on function public.mark_bill_paid(uuid) from public, anon, authenticated;
grant execute on function public.mark_bill_paid(uuid) to authenticated;

commit;
