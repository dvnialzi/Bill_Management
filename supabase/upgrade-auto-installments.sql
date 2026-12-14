-- Existing projects can run this file to enable automatic installments.
begin;

create or replace function public.mark_bill_paid(p_bill_id uuid)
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
