-- First add these two values in Supabase Vault:
-- billbook_project_url = https://YOUR_PROJECT_REF.supabase.co
-- billbook_cron_secret = the same value as the BILLBOOK_CRON_SECRET Edge Function secret
-- Enable the pg_cron and pg_net extensions before running this file.
select cron.schedule(
  'billbook-email-reminders',
  '10 * * * *',
  $job$
    select net.http_post(
      url := rtrim(project.decrypted_secret, '/') || '/functions/v1/bill-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-billbook-secret', token.decrypted_secret
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    )
    from vault.decrypted_secrets project
    cross join vault.decrypted_secrets token
    where project.name = 'billbook_project_url'
      and token.name = 'billbook_cron_secret';
  $job$
);
