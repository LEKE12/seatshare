# Going live: deploy guide

This guide is for the owner, on a Mac. No coding needed, but you will copy and paste a lot. Keep a private note (a password manager is best) for the keys you collect. Never paste a key into chat, email or GitHub.

The plan: set everything up with **test keys**, check it works, then swap in **live keys**.

Throughout, `<domain>` means your web address without `https://`: either your own domain, for example `seatshare.example`, or the free Vercel one, `<project>.vercel.app` (step 2 tells you which). Commands go in the Terminal app (press Cmd+Space, type "Terminal").

Do the steps **in order**: some steps need a value from an earlier one.

**Good to know before you start:** the app checks its settings every time Vercel builds it. If a setting is missing or wrong, the **build itself fails** (Vercel shows "Deployment failed", and near the end of the build log you see `Failed to collect page data`, caused by `Invalid environment:` followed by the setting names, or by `Production cannot use fake providers` / `CRON_SECRET is required in production`). Nothing is broken when that happens: fix the named settings in Vercel and press **Redeploy**. Vercel only uses changed settings after a redeploy.

## 1. Supabase (the database and login)

1. Go to supabase.com, sign in, click **New project**. For Region pick **Frankfurt** (or whatever is closest to Lagos). Save the database password.
2. In Terminal, in the project folder, run `pnpm supabase link` and choose your project, then `pnpm supabase db push`. This creates all the tables.
3. In Supabase go to **Project Settings, API**. Copy three things into your note: the **Project URL** (`NEXT_PUBLIC_SUPABASE_URL`), the **anon public** key (`NEXT_PUBLIC_SUPABASE_ANON_KEY`) and the **service_role** key (`SUPABASE_SERVICE_ROLE_KEY`). The service key is a secret: never share it.
4. Go to **Authentication, Providers, Phone**. Set the **SMS OTP expiry to 600** seconds, so it matches the SMS text "expires in 10 minutes".

## 2. Vercel project and your web address

You need the web address first, because Google, Paystack and Supabase all ask for it.

1. Go to vercel.com, **Add New, Project**, and import the GitHub repo. The project name you choose (for example `seatshare`) gives you a free address, `<project>.vercel.app`.
2. Vercel may start a first build straight away. **It will fail, and that is expected**: the settings are not in yet (see "Good to know" above). Ignore it for now.
3. Using your own domain? Open the project's **Settings, Domains**, add it, and follow Vercel's instructions at your domain provider. If not, your `<domain>` is `<project>.vercel.app`.
4. Write `<domain>` in your note. From here on, every `https://<domain>` means this address.

## 3. Accounts and keys

Create an account at each service below and collect the keys. Use **test** keys wherever the service has them.

- **Paystack** (paystack.com):
  - **Settings, API Keys & Webhooks**: copy the **test secret key** (`sk_test_...`) as `PAYSTACK_SECRET_KEY`.
  - **Settings, Preferences**: turn **OFF "OTP for transfers"**. If it stays on, driver payouts will stall waiting for a code nobody can enter.
  - **Driver payouts are paid from your Paystack balance**, not your bank account. Paystack normally sends collected money to your bank (settlement). Check in the Paystack dashboard how to keep enough money in the balance (top up the balance, or choose to settle to the balance). Without money in the balance every payout fails.
  - Optional: in the Paystack customer email settings, turn off **customer receipts**. Passengers who signed up by phone have no email, so the app gives Paystack a stand-in address on your own domain (`p…@pay.<domain>`); receipts sent there go nowhere useful.
- **Termii** (termii.com): this sends the login SMS. Copy the API key as `TERMII_API_KEY`. Go to **Sender ID**, register **SeatShare** and **wait for approval** (it can take days; plan for it). Set `TERMII_SENDER_ID=SeatShare`. Also look at the API base URL on your Termii dashboard: the app uses `api.ng.termii.com` (the `TERMII_SEND_URL` setting in `src/features/notify/termii.ts`). If yours is different, tell your developer that name.
- **Resend** (resend.com): **Domains, Add Domain**, then add the DNS records it shows you at your domain provider and click **Verify**. Create an API key (`RESEND_API_KEY`). Set `MAIL_FROM` to an address on that domain, such as `SeatShare <hello@<domain>>`.
- **Google Cloud** (console.cloud.google.com): create a project and **turn on billing**. Under **APIs & Services, Library** enable **Places API (New)**, **Routes API** and **Maps Static API**. Then **Credentials, Create credentials, API key**, twice:
  - **Server key** (`GOOGLE_MAPS_SERVER_KEY`): under "API restrictions" allow only **Places API (New)** and **Routes API**.
  - **Browser key** (`NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`): under "Website restrictions" add `https://<domain>/*`, and under "API restrictions" allow only **Maps Static API**. This key is visible in the browser, which is why the restriction matters.
  - **Set hard daily limits.** Go to **APIs & Services**, open **Places API (New)**, then **Quotas & System Limits**, and lower the **requests per day** limits (for example 2,000 a day to start). Do the same for **Routes API**. A quota really stops requests when it is reached; a budget alert only emails you.
  - Go to **Billing, Budgets & alerts** and set alerts too, so you hear about a surprise bill early.
- **Prembly** (prembly.com): copy the API key (`PREMBLY_API_KEY`) and App ID (`PREMBLY_APP_ID`). Before you switch it on for real drivers, run **one test-key check each** for NIN-with-selfie and for driver's licence. The licence endpoint path and the date-of-birth format were not confirmed with Prembly, so your developer may need a small fix.
- **Push alerts (VAPID keys):** in Terminal run `pnpm dlx web-push generate-vapid-keys`. The public key is `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, the private key is `VAPID_PRIVATE_KEY`. Set `VAPID_SUBJECT` to `mailto:` plus your email.
- **Your own random secrets:** run `openssl rand -hex 32` three times for `CRON_SECRET`, `NIN_HASH_SECRET` and `PAYMENT_SECRET_KEY`. Keep `NIN_HASH_SECRET` forever: changing it breaks duplicate-ID detection.

## 4. Supabase SMS hook secret (before the settings)

The app will not start with `NOTIFIER=live` until it has this secret, so get it now.

1. In Supabase go to **Authentication, Hooks**, and add a **Send SMS hook**. Choose **HTTPS** and enter `https://<domain>/api/auth/sms-hook`.
2. Click **Generate secret** and copy it into your note as `SUPABASE_SMS_HOOK_SECRET` (it looks like `v1,whsec_...`).
3. **Save the hook but leave it switched off** for now. You switch it on in step 6, once the site is live. (While it is off, Supabase does not send login texts through the app.)

## 5. Vercel settings, then deploy

1. In Vercel open the project's **Settings, Environment Variables**. Add every name listed in `.env.example`, using the values you collected in steps 1, 3 and 4, including `SUPABASE_SMS_HOOK_SECRET`. Leave out only the optional ones you do not use (`PREMBLY_BASE_URL`; the two lines starting with `#` at the end are for developers).
2. Set `APP_ENV=production`, `APP_URL=https://<domain>`, and each provider to its real value: `IDENTITY_PROVIDER=prembly`, `BANK_RESOLVER=paystack`, `MAPS_PROVIDER=google`, `PAYMENT_PROVIDER=paystack`, `NOTIFIER=live`, `MAILER=resend`. In production, any provider left on `fake` makes the build fail.
3. Set `CRON_SECRET` to the long random value (at least 32 characters).
4. To double-check before deploying, copy `.env.example` to a file called `.env.local` on your Mac, fill in the same values after each `=` (you can leave the `# comments` at the ends of the lines), and run `pnpm check:env`. It prints `OK`, or lists what is missing or wrong. Delete the file afterwards, or keep it private; never commit it.
5. Go to **Deployments**, open the failed first build's menu (three dots) and click **Redeploy**. Wait for **Ready**. If it fails, open the build log and look for `Invalid environment:`: it names the settings to fix. Fix them and redeploy.
6. Open `https://<domain>` and check the home page loads.

## 6. Connect the webhooks

1. **Paystack:** **Settings, API Keys & Webhooks**, set the **Test webhook URL** to `https://<domain>/api/payments/webhook` (and the Live one later). You do not need to set a callback URL: the app sends its own with each payment.
2. **Supabase:** **Authentication, Hooks**, open the Send SMS hook from step 4 and switch it **on**.

## 7. The 5-minute job runner

The app needs its jobs (reminders, no-shows, refunds, payouts) run every 5 minutes.

- **Vercel Pro:** works as is. `vercel.json` already asks Vercel to call `/api/jobs/run` every 5 minutes, using your `CRON_SECRET`.
- **Vercel Hobby:** Hobby cannot run a job every 5 minutes. Use a free cron-job.org account instead: create a job that calls `https://<domain>/api/jobs/run` every 5 minutes with the header `Authorization: Bearer <your CRON_SECRET>`. Set its timeout as high as cron-job.org allows; a run can take a few minutes when Paystack is slow.

## 8. Make yourself admin

1. Sign up in the live app with your phone number.
2. In Terminal, with your production `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` set (in `.env.local`), run `pnpm admin:grant <your phone>`. It prints which Supabase it is talking to; check it is production.

## 9. Smoke test with test keys

Do all of this with the **test** keys, on the real site, before real money moves:

1. Log in by SMS (a text really arrives from "SeatShare").
2. Post a trip as a driver.
3. Add a driver bank account: pick the bank from the app's list and enter the account number. The app checks the account name with Paystack. If your bank is missing from the list, or the name check fails for a real account, tell your developer which bank: the app's bank codes must match Paystack's bank list.
4. Book as a passenger and pay with a Paystack **test card**. After paying you should land back on the app's "Your payment" page, showing the booking as confirmed (or "Waiting for payment confirmation" for a few seconds; press Refresh).
5. Cancel the booking and confirm you get a **refund**, and that a test transfer to a driver works.
6. Run the jobs once from the cron (wait 5 minutes, or press **Run** on cron-job.org / Vercel **Cron Jobs**). Check Vercel's logs show a success.
7. Confirm an **email** arrives.
8. Turn on **phone alerts** in the app and confirm a push arrives.

Only when every step passes: swap `PAYSTACK_SECRET_KEY` for the **live** key (`sk_live_...`), set the live webhook URL in Paystack, redeploy, and run one small real booking yourself.

## Looking after money

Open **Admin, Money** now and then. **Needs attention** lists:

- refunds or payouts that stopped after 5 failed tries: check with Paystack, then press **Retry** (the app asks Paystack first, so a payment that already went through is not sent twice);
- refunds or payouts **waiting on Paystack for 2+ days**: look the payment up in the Paystack dashboard; some (for example bank-transfer refunds) need you to act there;
- drivers whose payouts keep bouncing: check their bank details, then **Retry**.

If something fails, tell your developer which step and what you saw on screen.
