-- Existing Billbook projects only. New projects use schema.sql.
alter table public.bill_entries
  add column if not exists reminder_email text
  constraint bill_entries_reminder_email_valid check (
    char_length(reminder_email) <= 254 and reminder_email ~
      $email$^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$$email$
  );
