# Storage

Storage is a mobile-friendly bill tracker built with HTML, CSS, and JavaScript. It uses Supabase for personal bill records and Resend for email delivery. The demo uses browser storage and includes sample bills. Demo records stay in the demo when you connect Supabase.

## Run the website

From this folder, run `python3 -m http.server 3000 --directory dist`, then visit `http://localhost:3000`. For phone access, host the files inside `dist/` on an HTTPS static host. The project requires no frontend build step.

## Connect Supabase

1. Create a Supabase project. In **SQL Editor**, run `supabase/schema.sql` once. The database policies give each signed-in user access to their own rows.
2. In **Authentication → Users**, create an email/password user and confirm the email for that user. For a personal project, you can disable public signups in the Authentication settings after creating the account.
3. Select **Connect Supabase** on an unconfigured site. Paste the project URL and the publishable key (a legacy anon key also works). Sign in with the user you created. If you set both values in `dist/config.js`, the site uses that Supabase project on every device and shows **Sign in** directly. Keep private Supabase keys and all email credentials on the server.

## Set up email reminders

1. In Resend, verify your sending domain and create a sending API key.
2. In Supabase **Edge Functions → Secrets**, add `RESEND_API_KEY`, `REMINDER_FROM` (for example, `Storage <bills@your-verified-domain.com>`), and `BILLBOOK_CRON_SECRET` (use a random value, for example from `openssl rand -hex 32`).
3. From this folder, use the Supabase CLI after signing in. Deploy with `supabase functions deploy bill-reminders --project-ref YOUR_PROJECT_REF --no-verify-jwt`. The function authenticates scheduled requests with the shared secret.
4. Enable `pg_cron` and `pg_net` in Supabase. In **Vault**, add secrets named `billbook_project_url` and `billbook_cron_secret`. Use the project URL and the same random value as the function’s cron secret. Run `supabase/schedule.sql` in the SQL Editor once.
5. To test, save an unpaid bill due today with the reminder set to **On the due date**. The job runs every hour at minute 10 and checks the current Kuala Lumpur date. Verify delivery in your mailbox or Resend logs. Choose **Off** for bills that should not send emails.

### Update an existing Supabase project

Run `supabase/upgrade-delete-bills.sql` in the Supabase SQL Editor to let users delete their own bills. Running the upgrade preserves all bills.

Run `supabase/upgrade-payment-qr.sql` to enable private QR image uploads. The upcoming bills section uses your existing bill data.

If your setup predates custom email recipients and people folders, run `supabase/upgrade-reminder-email.sql` and `supabase/upgrade-people-folders.sql`. Then run `supabase/upgrade-auto-installments.sql` to enable automatic installments. Redeploy `bill-reminders` using step 3 above to enable custom recipients or update the name in the email body. Your existing schedule and secrets carry over. New projects get all features from `supabase/schema.sql`.

## Track monthly bills

- Use **Billing month** to view historical records and enter bills for any month. The due date can be in a different month from the month being billed.
- Check bills in **Your bills** to see their combined **Selected total**. **Clear selection** resets the calculation.
- **Due in the next 5 days** shows unpaid bills due from today through five days from now in Kuala Lumpur time. It checks every billing month and follows the selected people folder.
- Use **Add person** to create a folder. Assign one or more people in **Add bill** or **Edit**, then select a folder to see its bills and monthly totals. **Unassigned** shows bills without people. A shared bill uses one record and one payment status, and counts once in **All people**. The folders organize bills inside your account.
- Use **Mark paid** to save a payment. **Undo paid** restores unpaid status.
- To remove a bill for one month, select **Edit → Delete bill** and confirm. The bill is removed from every assigned folder for that month.
- **Months remaining** includes the selected month. **Mark paid** creates the next month's unpaid installment with one fewer month remaining. After you pay the final installment, the series ends. If you already entered the next month, Storage keeps that entry. **Undo paid** changes the current bill's status and keeps any next-month entry.
- Leave **Months remaining** blank for an ongoing bill. Use **Copy to next month** when its next bill arrives and adjust the amount and due date as needed.
- Paste an official HTTPS biller or payment link. **Open biller** opens it on your phone. If your biller and phone support app links, the link may open the installed app. Other links open the biller in your browser.
- Enter one address in **Send reminder to** for that bill, or leave it blank to use your account email. **Copy to next month** also copies the saved recipient.
- In **Payment QR**, use **Add QR image** to upload one PNG, JPG, or WebP image (up to 5 MB). **Show QR** displays it, and **Save image** downloads it to your device. The image is stored privately in your Supabase account and is available when you sign in on another device.
- Use the moon button in the header to switch between light and dark mode. Storage follows your system theme until you choose a mode, then remembers your choice in that browser.
- Totals use MYR and reminder dates use Asia/Kuala_Lumpur.

## Files

- `dist/index.html`, `dist/style.css`, `dist/app.js`, `dist/theme.js`, `dist/config.js` — website source
- `supabase/schema.sql` — bill storage, user access rules and reminder lookup
- `supabase/upgrade-reminder-email.sql` — recipient field upgrade for existing projects
- `supabase/upgrade-people-folders.sql` — people folder upgrade for existing projects
- `supabase/upgrade-delete-bills.sql` — bill deletion upgrade for existing projects
- `supabase/upgrade-payment-qr.sql` — private QR image storage upgrade for existing projects
- `supabase/upgrade-auto-installments.sql` — automatic installments upgrade for existing projects
- `supabase/functions/bill-reminders/index.ts` — reminder sender
- `supabase/schedule.sql` and `supabase/config.toml` — schedule and function configuration
