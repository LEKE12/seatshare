# Going live: deploy guide

This guide is for the owner, on a Mac. No coding needed, but you will copy and paste a lot. Keep a private note (a password manager is best) for the keys you collect. Never paste a key into chat, email or GitHub.

The plan: set everything up with **test keys**, check it works, then swap in **live keys**.

Throughout, `<domain>` means your real web address, for example `seatshare.example`. Commands go in the Terminal app (press Cmd+Space, type "Terminal").

## 1. Supabase (the database and login)

1. Go to supabase.com, sign in, click **New project**. For Region pick **Frankfurt** (or whatever is closest to Lagos). Save the database password.
2. In Terminal, in the project folder, run `pnpm supabase link` and choose your project, then `pnpm supabase db push`. This creates all the tables.
3. In Supabase go to **Project Settings, API**. Copy three things into your note: the **Project URL** (`NEXT_PUBLIC_SUPABASE_URL`), the **anon public** key (`NEXT_PUBLIC_SUPABASE_ANON_KEY`) and the **service_role** key (`SUPABASE_SERVICE_ROLE_KEY`). The service key is a secret: never share it.
4. Go to **Authentication, Providers, Phone**. Set the **SMS OTP expiry to 600** seconds, so it matches the SMS text "expires in 10 minutes".

## 2. Accounts and keys

Create an account at each service below and collect the keys. Use **test** keys wherever the service has them.

- **Paystack** (paystack.com): **Settings, API Keys & Webhooks**. Copy the **test secret key** (`sk_test_...`) as `PAYSTACK_SECRET_KEY`. Then go to **Settings, Preferences** and turn **OFF "OTP for transfers"**. If it stays on, driver payouts will stall waiting for a code nobody can enter.
- **Termii** (termii.com): this sends the login SMS. Copy the API key as `TERMII_API_KEY`. Go to **Sender ID**, register **SeatShare** and **wait for approval** (it can take days; plan for it). Set `TERMII_SENDER_ID=SeatShare`. Also look at the API base URL on your Termii dashboard: the app uses `api.ng.termii.com`. If yours is different, tell your developer.
- **Resend** (resend.com): **Domains, Add Domain**, then add the DNS records it shows you at your domain provider and click **Verify**. Create an API key (`RESEND_API_KEY`). Set `MAIL_FROM` to an address on that domain, such as `SeatShare <hello@<domain>>`.
- **Google Cloud** (console.cloud.google.com): create a project and **turn on billing**. Under **APIs & Services, Library** enable **Places API (New)**, **Routes API** and **Maps Static API**. Then **Credentials, Create credentials, API key**, twice:
  - **Server key** (`GOOGLE_MAPS_SERVER_KEY`): under "API restrictions" allow only **Places API (New)** and **Routes API**.
  - **Browser key** (`NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`): under "Website restrictions" add `https://<domain>/*`, and under "API restrictions" allow only **Maps Static API**. This key is visible in the browser, which is why the restriction matters.
  - Go to **Billing, Budgets & alerts** and set alerts, so a surprise bill cannot happen.
- **Prembly** (prembly.com): copy the API key (`PREMBLY_API_KEY`) and App ID (`PREMBLY_APP_ID`). Before you switch it on for real drivers, run **one test-key check each** for NIN-with-selfie and for driver's licence. The licence endpoint path and the date-of-birth format were not confirmed with Prembly, so your developer may need a small fix.
- **Push alerts (VAPID keys):** in Terminal run `pnpm dlx web-push generate-vapid-keys`. The public key is `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, the private key is `VAPID_PRIVATE_KEY`. Set `VAPID_SUBJECT` to `mailto:` plus your email.
- **Your own random secrets:** run `openssl rand -hex 32` three times for `CRON_SECRET`, `NIN_HASH_SECRET` and `PAYMENT_SECRET_KEY`. Keep `NIN_HASH_SECRET` forever: changing it breaks duplicate-ID detection.

## 3. Vercel (the website)

1. Go to vercel.com, **Add New, Project**, and import the GitHub repo.
2. Open **Settings, Environment Variables** and add every name listed in `.env.example`, using the values you collected.
3. Set `APP_ENV=production`, `APP_URL=https://<domain>`, and each provider to its real value: `IDENTITY_PROVIDER=prembly`, `BANK_RESOLVER=paystack`, `MAPS_PROVIDER=google`, `PAYMENT_PROVIDER=paystack`, `NOTIFIER=live`, `MAILER=resend`. In production, any provider left on `fake` stops the app from starting.
4. Set `CRON_SECRET` to the long random value (at least 32 characters).
5. To double-check before deploying, copy the same values into a file called `.env.local` on your Mac and run `pnpm check:env`. It prints `OK`, or lists what is missing or wrong. Delete the file afterwards, or keep it private; never commit it.
6. Click **Deploy**, then **Domains** to attach `<domain>`.

## 4. Connect the webhooks

1. **Paystack:** **Settings, API Keys & Webhooks**, set the **Test webhook URL** to `https://<domain>/api/payments/webhook` (and the Live one later).
2. **Supabase:** **Authentication, Hooks, Send SMS hook**. Choose HTTPS, enter `https://<domain>/api/auth/sms-hook`, click **Generate secret** and copy it (it looks like `v1,whsec_...`). Paste it into Vercel as `SUPABASE_SMS_HOOK_SECRET`, then **Redeploy**. Turn the hook **on** only after that.

## 5. The 5-minute job runner

The app needs its jobs (reminders, no-shows, refunds, payouts) run every 5 minutes.

- **Vercel Pro:** works as is. `vercel.json` already asks Vercel to call `/api/jobs/run` every 5 minutes, using your `CRON_SECRET`.
- **Vercel Hobby:** Hobby cannot run a job every 5 minutes. Use a free cron-job.org account instead: create a job that calls `https://<domain>/api/jobs/run` every 5 minutes with the header `Authorization: Bearer <your CRON_SECRET>`.

## 6. Make yourself admin

1. Sign up in the live app with your phone number.
2. In Terminal, with your production `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set (in `.env.local`), run `pnpm admin:grant <your phone>`. It prints which Supabase it is talking to; check it is production.

## 7. Smoke test with test keys

Do all of this with the **test** keys, on the real site, before real money moves:

1. Log in by SMS (a text really arrives from "SeatShare").
2. Post a trip as a driver.
3. In Paystack, check **Settings, bank codes** against the bank list shown in the app. Add a driver bank account.
4. Book as a passenger and pay with a Paystack **test card**.
5. Cancel the booking and confirm you get a **refund**, and that a test transfer to a driver works.
6. Run the jobs once from the cron (wait 5 minutes, or press **Run** on cron-job.org / Vercel **Cron Jobs**). Check Vercel's logs show a success.
7. Confirm an **email** arrives.
8. Turn on **phone alerts** in the app and confirm a push arrives.

Only when every step passes: swap `PAYSTACK_SECRET_KEY` for the **live** key (`sk_live_...`), set the live webhook URL in Paystack, redeploy, and run one small real booking yourself.

If something fails, tell your developer which step and what you saw on screen.
