# Supabase deployment

The web app uses Supabase Auth and Postgres for authentication, profiles, walk history, and shared site content.

## Supabase project setup

1. Create a Supabase project.
2. In **Authentication -> Providers -> Email**, enable the Email provider.
3. In **Authentication -> Settings**, disable confirmation of new email addresses. The app uses internal mobile aliases rather than real inboxes.
4. Run `supabase/migrations/001_initial_schema.sql` in the Supabase SQL editor.
5. Run `supabase/migrations/002_profile_bootstrap.sql` in the SQL editor. This also repairs existing projects: it grants the profile permissions, creates profiles automatically for new signups, and backfills existing auth users whose profiles are missing. If `001_initial_schema.sql` was already applied, run `002_profile_bootstrap.sql` only.
6. Run `supabase/migrations/003_private_walk_history.sql` in the SQL editor to make walk records visible only to their signed-in owner. Existing records are preserved; records not linked to a current member account will not appear in personal history.
7. Run `supabase/migrations/004_weekly_topper.sql` to enable the popup's public weekly topper summary. It exposes only the winner's display name and weekly total, not individual walk records.
8. Run `supabase/migrations/005_private_gps_tracks.sql` to add private GPS route storage to walk records.
9. Run `supabase/migrations/006_public_leaderboard.sql` to enable the public weekly and all-time aggregate leaderboard. It does not expose walk records or GPS routes.
10. Run `supabase/migrations/007_push_reminders.sql` to enable private push subscriptions.
11. Copy the Project URL and publishable/anon key into `static/supabase-config.js`.
12. Configure the push reminder service below if reminders should arrive while the app is closed.
13. Run `python build_firebase.py` to generate the static `dist` folder.
14. Deploy `dist` to the selected static host.

The GitHub repository is `https://github.com/Muhsin207/parammal-walking-club`.

## Members and migration

Existing member accounts are not migrated automatically. Members must create a new account with their mobile number and password. Legacy walk records remain in SQLite unless a migration is run separately.

To grant administrator access, verify the member outside the app and run this SQL in Supabase:

```sql
update public.profiles
set is_admin = true
from auth.users
where profiles.id = auth.users.id
  and auth.users.email = '919876543210@members.local';
```

Replace the mobile alias in the example with the administrator's mobile number.

Walk history and precise GPS routes are visible only to the signed-in member who owns each record. Live GPS routes are saved with that member's walk record. The public leaderboard shares display names, weekly and all-time distance totals, and walk counts; it does not expose routes or individual history.

## Background walk reminders

Push delivery requires HTTPS, the migration above, a VAPID key pair, the Supabase Edge Function, and a daily Supabase Cron job. No cloud resources are configured or deployed by the local build.

1. Generate a VAPID key pair with `npx web-push generate-vapid-keys`. Keep the private key secret; never put it in this repository.
2. Generate a long random value for `WALK_REMINDER_CRON_SECRET`. Set the Edge Function secrets from the repository root:

   ```powershell
   supabase secrets set "VAPID_PUBLIC_KEY=<public-key>" "VAPID_PRIVATE_KEY=<private-key>" "VAPID_SUBJECT=mailto:club@example.org" "WALK_REMINDER_CRON_SECRET=<random-secret>"
   supabase functions deploy send-walk-reminder
   ```

   Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. The function uses the service-role key only server-side.
3. Set `vapidPublicKey` in `static/supabase-config.js` to the generated **public** key, rebuild `dist`, and redeploy the static site. The publishable key remains public; do not add the private VAPID key or service-role key to frontend files.
4. Configure `send-walk-reminder` with JWT verification disabled; the function authenticates scheduled calls using `WALK_REMINDER_CRON_SECRET`. In the Supabase Dashboard, enable the `pg_cron` and `pg_net` extensions. Add three Vault secrets named `project_url` (the Supabase project URL), `publishable_key` (the app's publishable key), and `walk_reminder_cron_secret` (the same random value as the Edge Function secret). Do not put the cron secret in source control.
5. In the SQL editor, schedule the 8:45 PM Asia/Kolkata delivery (15:15 UTC). The SQL uses the Vault secrets, not literal credentials:

   ```sql
   select cron.unschedule(jobid)
   from cron.job
   where jobname = 'pwc-evening-walk-reminder';

   select cron.schedule(
     'pwc-evening-walk-reminder',
     '15 15 * * *',
     $job$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
         || '/functions/v1/send-walk-reminder',
       headers := jsonb_build_object(
         'Content-Type', 'application/json',
         'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'publishable_key'),
         'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'walk_reminder_cron_secret')
       ),
       body := '{}'::jsonb
     );
     $job$
   );
   ```

6. Members enable reminders in the app and grant browser notification permission. Push delivery requires an internet connection and a browser/device that supports Web Push. On iOS, the app must be installed to the Home Screen and notifications allowed.

## GPS tracking limits

The PWA requests location only after a signed-in member starts a walk. Supported browsers keep the screen awake while tracking, but browsers can pause location when the app is backgrounded or the phone is locked. Keep the app open for the most reliable track; true background GPS requires a native mobile app.

If the GPS tracker detects less than 20 metres of movement within 10 minutes of starting, it stops the walk and does not save it. A browser notification is also shown when notification permission is already granted.

For place-based history labels, the browser sends one accurate starting GPS point per completed walk to the OpenStreetMap Nominatim reverse-geocoding service. The route label is stored with the member's private walk record; the GPS path remains private as described above. If the lookup is unavailable, the selected fallback route is used and the app reports that. The app does not send every GPS update to the geocoder. See the [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) before increasing usage; use a hosted geocoding service if the club's traffic outgrows the public service policy.

For Firebase deployments, deploy the updated `firestore.rules` and `firestore.indexes.json` as well. The public leaderboard RPC is provided by the Supabase backend.

## GitHub Pages deployment

The repository includes `.github/workflows/deploy-pages.yml`, which rebuilds and deploys the PWA whenever changes are pushed to `main`.

1. Open the GitHub repository **Settings -> Pages**.
2. Set **Source** to **GitHub Actions**.
3. Push this repository to `main`, or run **Deploy PWA to GitHub Pages** from the Actions tab.
4. Open the published GitHub Pages URL and confirm the Supabase login and public leaderboard load.

The generated `dist` folder is ignored by Git; GitHub Actions creates a fresh build from `index.html` and `static`.
