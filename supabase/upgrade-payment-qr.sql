-- Existing projects can run this file to enable private payment QR images.
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('billbook-payment-qr', 'billbook-payment-qr', false, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Read own payment QR" on storage.objects;
create policy "Read own payment QR" on storage.objects for select to authenticated
  using (bucket_id = 'billbook-payment-qr' and name = (select auth.uid())::text || '/payment-qr');

drop policy if exists "Upload own payment QR" on storage.objects;
create policy "Upload own payment QR" on storage.objects for insert to authenticated
  with check (bucket_id = 'billbook-payment-qr' and name = (select auth.uid())::text || '/payment-qr');

drop policy if exists "Replace own payment QR" on storage.objects;
create policy "Replace own payment QR" on storage.objects for update to authenticated
  using (bucket_id = 'billbook-payment-qr' and name = (select auth.uid())::text || '/payment-qr')
  with check (bucket_id = 'billbook-payment-qr' and name = (select auth.uid())::text || '/payment-qr');

commit;
