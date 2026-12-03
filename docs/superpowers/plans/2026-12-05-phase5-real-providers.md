# Phase 5: Real Providers and Launch Readiness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make SeatShare ready to run for real. That means:
- the Phase 3 safety must-dos;
- jobs that run on a schedule;
- a settings page for staff;
- real adapters for Paystack, Termii, Resend, Web Push, Google Maps and Prembly, each behind the existing env switches;
- a step-by-step guide for the owner to create accounts and deploy.

**Architecture:** every outside service already sits behind an interface with a `fake` implementation, chosen by an env enum in `src/lib/env.ts`. Each real adapter is a new class beside the fake one, plus a new enum value and its env vars. Adapters use `fetch` only, with no vendor SDKs; web push is the one exception and uses `web-push`. Adapters are unit-tested with a stubbed `fetch` and recorded response shapes. No live keys exist during the build. In production, a guard refuses `fake` providers and the `/dev` routes.

**Tech Stack:** Next.js 16 App Router (read `node_modules/next/dist/docs/` per AGENTS.md), Supabase (Postgres, Auth hooks, pgTAP), Vitest, Playwright, pnpm, Vercel.

**Spec:** `docs/superpowers/specs/2026-12-01-lagos-rideshare-design.md`. The relevant sections are §8 payments, the provider list near line 321, and the "owner creates real accounts before launch" line near line 80. Also read the carry-overs in `docs/superpowers/plans/2026-12-04-phase3-decisions.md` ("Must do before Phase 5") and `docs/superpowers/plans/2026-12-03-phase4-decisions.md`.

## Global Constraints

### Shared with earlier phases
- **Writes:** only through server actions or route handlers, using the service role after guards. RLS is select-only for clients.
- **SQL functions:** `security definer` with `set search_path = ''`, executable by service_role only, each with a pgTAP privilege assert. Redefine a function only from its latest body.
- **Money:** integer kobo, double-entry ledger. Tests inject `now`.
- **UI:** use `@/components/ui` and the theme tokens. Admin pages are `max-w-3xl`; other pages are `max-w-md`. Red is only for emergency and destructive actions.

### New in this phase
- **Secrets:** never commit secrets or `.env*` files. Each new secret is an env var validated in `src/lib/env.ts`. Only browser-safe keys may be `NEXT_PUBLIC_*`: the Google browser key and the VAPID public key.
- **Provider enums:** `PAYMENT_PROVIDER` and `BANK_RESOLVER` gain `paystack`; `NOTIFIER` gains `live`; `MAILER` gains `resend`; `MAPS_PROVIDER` gains `google`; `IDENTITY_PROVIDER` gains `prembly`. All defaults stay `fake`.
- **Env validation:** a real provider's env vars are required only when its enum selects it, so a refinement in `env.ts` fails with the var's name.
- **Adapter HTTP:** every request has a 15 s timeout (`AbortSignal.timeout(15000)`).
  - A network error, a 5xx or a malformed body maps to the interface's failure value (`provider_error`, `failed` or `pending`, as the interface allows) and never throws a raw vendor error into the UI.
  - Log the vendor status code and endpoint, but never the secret or the full body.
- **Retries:** use our idempotency references (refundRef, transferRef). Before re-sending a stuck refund or transfer, ask the provider whether the first attempt landed (Phase 3 must-do).
- **Tests:** never call live vendor APIs. Stub `globalThis.fetch` with `vi.stubGlobal`, and assert the method, URL, headers and body sent.
- **Commits** end with the session trailer the controller gives you.

## Review Focus
1. **A Paystack webhook and a job both confirm the same payment at the same moment.** Expected: one ledger posting. Covered by a Task 4 test that calls `confirmPayment` twice concurrently.
2. **Paystack says a refund is still `pending` or `processing` for days.** Expected: we never send a second refund for the same claim. Covered by a Task 1 test: status `pending` keeps the claim pending, with no new refund call.
3. **A Termii or Resend outage while an emergency fires.** Expected: push and in-app alerts still go out, and the failure is logged. Covered by a Task 5 test: `sms` rejects, and the emergency still records the alert and pushes.
4. **A Google place search with a short or empty query, or one returning zero results.** Expected: `[]`, no vendor call for fewer than 2 characters, and no crash. Covered by a Task 6 test.
5. **Production started with any `fake` provider or without `CRON_SECRET`.** Expected: startup fails with a clear message, and `/dev/*` returns 404. Covered by a Task 2 test.

---

### Task 1: Safety must-dos (refund/transfer check-before-retry, retry cap, failed refunds to staff, emergency SMS limit)

**Files:**
- Modify:
  - `src/features/booking/payments/provider.ts`
  - `src/features/booking/payments/fake-provider.ts`
  - `src/features/jobs/refunds.ts`
  - `src/features/settlement/payouts.ts`
  - `src/features/safety/emergency.ts`
  - `src/app/admin/money/page.tsx`
- Create: `supabase/migrations/20270101000001_retry_safety.sql`
- Test: `tests/integration/retry-safety.test.ts`, `supabase/tests/phase5_test.sql`

**Interfaces — Produces:**
```ts
// PaymentProvider additions
lookupRefund(input: { reference: string; refundRef: string; amountKobo: number; claimedAt: Date }):
  Promise<{ status: 'success' | 'pending' | 'failed' | 'not_found'; providerRef?: string }>;
lookupTransfer(transferRef: string): Promise<{ status: 'success' | 'pending' | 'failed' | 'not_found'; providerRef?: string; reason?: string }>;
```
- **Schema:**
  - `refunds` and `payouts` each gain `attempts int not null default 0`.
  - Status gains `'failed_final'`.
  - `claim_stale_refunds` / the stale-payout claim increment `attempts`.
  - At `attempts >= 5` the row becomes `failed_final` and is no longer re-driven.
- **`emergency_sms_log(user_id, sent_at)`** and **`can_send_emergency_sms(p_user uuid, p_now timestamptz) returns boolean`**: true unless the user already sent 3 emergency SMS batches in the last 60 minutes.

- [ ] **Step 1: Failing tests:**
  - **Re-drive, provider already succeeded:** a stale pending refund where `lookupRefund` returns `success` is finalised as success, with no `refund()` call.
  - **Re-drive, provider not found:** a stale pending refund where `lookupRefund` returns `not_found` re-sends with the same refundRef.
  - **Re-drive, provider still pending:** `pending` stays pending, with no call and no attempts consumed.
  - **Transfers:** the same three cases for `lookupTransfer`.
  - **Retry cap:** the 5th failed re-drive marks the row `failed_final`. `/admin/money` lists it under "Needs attention" with the passenger or driver name, the amount and the reference.
  - **Emergency SMS limit:** after 3 emergency presses within 60 min, the 4th sends no SMS but still records the alert and the push.
  - **pgTAP:** privilege asserts for the new functions.
- [ ] **Step 2: Run, and expect FAIL.**
- [ ] **Step 3: Implement.**
  - **Fake provider:** answers lookups from its own tables.
  - **Lookups:** they happen only when re-driving, never on the first send.
  - **Job runs:** every job keeps per-row try/catch. Audit the jobs that lack it (`expire-requests`, `reminders`, `driver-no-shows`, `auto-end`, `unconfirmed`, `release`, `invoices`) and add it where a single row can throw.
- [ ] **Step 4: Run, expect PASS, then the full gate:** `pnpm lint && pnpm typecheck && pnpm test && pnpm db:test`.
- [ ] **Step 5: Commit:** `feat: safe refund and payout retries, retry cap, emergency SMS limit`

### Task 2: Production guard and scheduled jobs route

**Files:**
- Modify: `src/lib/env.ts`, `src/app/dev/**`
- Create:
  - `src/app/api/jobs/run/route.ts`
  - `vercel.json`
  - `src/features/jobs/deps.ts` (builds `JobDeps` from the env-selected providers; `scripts/run-jobs.ts` reuses it)
- Test: `tests/unit/env-guard.test.ts`, `tests/integration/jobs-route.test.ts`

**Interfaces — Produces:**
- `APP_ENV: 'development' | 'test' | 'production'`, with default `development`, and `CRON_SECRET` (≥ 32 chars, required when `APP_ENV=production`).
- `export function assertProductionSafe(e: Env): void`. It throws `Production cannot use fake providers: PAYMENT_PROVIDER, …`, listing every offending var.
- `export function isDevToolsEnabled(): boolean` returns `env.APP_ENV !== 'production'`. Every `/dev/*` page calls `notFound()` when it is false.
- `GET /api/jobs/run`:
  - It requires `Authorization: Bearer ${CRON_SECRET}`, else 401.
  - It runs `runJobs(buildJobDeps(), new Date())` and returns `{ ok: true, result }`.
  - It sets `export const maxDuration = 60`.
- `vercel.json`: `{ "crons": [{ "path": "/api/jobs/run", "schedule": "*/5 * * * *" }] }`.

- [ ] **Step 1: Failing tests:**
  - **Fake providers in production:** with `APP_ENV=production` and `PAYMENT_PROVIDER=fake`, `assertProductionSafe` throws, naming it.
  - **Missing `CRON_SECRET` in production:** fails with that var's name.
  - **Jobs route auth:** no header gives 401; the wrong secret gives 401; the right secret gives 200 with the job names in `result`.
  - **Dev tools in production:** `isDevToolsEnabled()` is false.
- [ ] **Step 2: Run, and expect FAIL.**
- [ ] **Step 3: Implement.**
  - **Where the guard runs:** call `assertProductionSafe` from `env.ts` after parsing.
  - **Fake provider tables:** they stay in migrations but are unused in production. Record this in the README under "Production".
- [ ] **Step 4: Run, expect PASS, then the full gate.**
- [ ] **Step 5: Commit:** `feat: production guard and scheduled jobs endpoint`

### Task 3: Admin settings page

**Files:**
- Create:
  - `src/app/admin/settings/page.tsx`
  - `src/features/admin/settings-actions.ts`
  - `supabase/migrations/20270101000002_settings_admin.sql`
- Modify: the admin menu in `src/app/admin/layout.tsx`
- Test: `tests/integration/admin-settings.test.ts`

**Interfaces — Produces:**
- `admin_update_settings(p_admin uuid, p_table text /* 'pricing' | 'policy' */, p_values jsonb, p_now timestamptz) returns void`:
  - It updates only the known columns. Unknown keys raise `UNKNOWN_SETTING`.
  - The table's checks enforce the values.
  - It writes one audit row with the old and new values, using the existing admin audit table (find it with `grep -l audit supabase/migrations`).
- **Page:** two cards, "Pricing" and "Policy".
  - One labelled number input per column. Naira fields are shown in ₦ and converted with `nairaToKobo`.
  - A "Save" button per card, which shows "Saved." or the error.
  - Admins only; anyone else gets 404.

- [ ] **Step 1: Failing tests:**
  - An admin changes the booking fee to ₦150, and `pricing_settings.booking_fee_kobo` becomes 15000.
  - An audit row is written.
  - A non-admin is refused.
  - `band_max_pct < band_min_pct` shows "Check the values: Max band must be at least Min band." and changes nothing.
  - An unknown key is refused.
- [ ] **Step 2: Run, and expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS, then the full gate.**
- [ ] **Step 5: Commit:** `feat: admin settings page for pricing and policy`

### Task 4: Paystack (payments, refunds, transfers, bank resolve, webhook)

**Files:**
- Create:
  - `src/features/booking/payments/paystack-provider.ts`
  - `src/features/driver/paystack-bank-resolver.ts`
  - `tests/unit/paystack-provider.test.ts`
  - `tests/fixtures/paystack/*.json`
- Modify:
  - `get-provider.ts`, `bank-resolver.ts` (switch)
  - `src/lib/env.ts` (`PAYSTACK_SECRET_KEY`, required when `PAYMENT_PROVIDER` or `BANK_RESOLVER` is `paystack`; the webhook keeps verifying with this key)
  - `src/app/api/payments/webhook/route.ts`
  - `supabase/migrations/20270101000003_paystack.sql`

**Interfaces:**
- **Consumes:** `PaymentProvider`, including Task 1's `lookupRefund`/`lookupTransfer`, `BankResolver`, `verifyWebhookSignature`.
- **Produces:** `class PaystackPaymentProvider implements PaymentProvider` and `class PaystackBankResolver implements BankResolver`.
- **Endpoints:** base `https://api.paystack.co`, with `Authorization: Bearer <secret>`.
  - `initializeCharge`:
    - `POST /transaction/initialize` with `{ email, amount, reference, callback_url, currency: 'NGN', channels: ['card','bank','ussd','bank_transfer'] }`.
    - Paystack requires an email, so use the user's email if they have one, else `p<first 12 of passengerId>@pay.seatshare.ng`.
    - It returns `data.authorization_url`.
  - `verifyCharge`: `GET /transaction/verify/:reference`. `data.status` 'success', 'failed', 'abandoned' and the rest map to `success`, `failed` and `pending`. A 404 maps to `not_found`. The amount is `data.amount`.
  - `refund`: `POST /refund` with `{ transaction: reference, amount }`. A `pending`/`processing` status counts as success, because Paystack has accepted the refund; `lookupRefund` resolves it later.
  - `lookupRefund`: `GET /refund?transaction=<reference>`. Match the entries for this amount created at or after `claimedAt` minus 1 min:
    - `processed` maps to success;
    - `pending` / `processing` map to pending;
    - `failed` maps to failed;
    - no match maps to not_found.
  - `transfer`:
    - First create a recipient: `POST /transferrecipient` with `{ type: 'nuban', name, account_number, bank_code, currency: 'NGN' }`. Cache `recipient_code` in `driver_bank_accounts.paystack_recipient_code` (new column).
    - Then `POST /transfer` with `{ source: 'balance', amount, recipient, reference: transferRef, reason: 'SeatShare payout' }`.
    - A `success` status maps to success; `pending` / `otp` / `queued` map to success, because the transfer was accepted; anything else maps to failed with the reason.
  - `lookupTransfer`: `GET /transfer/verify/:reference`.
  - `resolve`: `GET /bank/resolve?account_number=&bank_code=`. A 422 maps to `not_found`.
- **Webhook route:**
  - It handles the `charge.success` event for passenger payments and for `cp_` company payments, as today.
  - `transfer.success`, `transfer.failed` and `transfer.reversed` finalise payouts through the existing record function.
  - `refund.processed` and `refund.failed` finalise refunds.
  - Unknown events return 200 and are ignored.

- [ ] **Step 1: Failing tests with fixtures:**
  - **Initialize and verify:** check the request shape, `authorization_url` returned, and the four verify mappings.
  - **Refund and lookup:** refund `pending` maps to success; each lookup mapping.
  - **Transfer and recipients:** recipient created once and reused; the transfer status mappings.
  - **Bank resolve:** 422 maps to not_found.
  - **Errors:** a 500 or timeout maps to the failure value with no throw.
  - **Webhook:** a bad signature gives 401; `transfer.failed` marks the payout failed; a replayed `charge.success` posts once.
  - **Concurrent confirm (Review Focus 1):** two concurrent `confirmPayment` calls give a single ledger posting.
- [ ] **Step 2: Run, and expect FAIL.**
- [ ] **Step 3: Implement.** Read Paystack's current API docs for these endpoints; if you can't reach them, code to the shapes above and say so in the report.
- [ ] **Step 4: Run, expect PASS, then the full gate.**
- [ ] **Step 5: Commit:** `feat: Paystack payments, refunds, transfers and bank resolve`

### Task 5: Messaging (Termii SMS, Supabase SMS hook, Resend email, Web Push)

**Files:**
- Create:
  - `src/features/notify/live-notifier.ts`
  - `src/features/notify/termii.ts`
  - `src/features/notify/resend-mailer.ts`
  - `src/features/notify/web-push.ts`
  - `src/app/api/auth/sms-hook/route.ts`
  - `src/app/api/push/subscribe/route.ts`
  - `public/sw.js`
  - `src/components/shell/push-opt-in.tsx`
  - `supabase/migrations/20270101000004_push.sql`
  - tests under `tests/unit/` and `tests/integration/`
- Modify: `get-notifier.ts`, `get-mailer.ts`, `env.ts`, `supabase/config.toml` (hook, commented as disabled locally)
- Dependency: `web-push`

**Interfaces — Produces:**
- **`sendTermiiSms(phone: string, text: string): Promise<{ ok: boolean }>`**
  - It calls `POST https://api.ng.termii.com/api/sms/send` with `{ api_key, to: '234…' (strip the +), from: TERMII_SENDER_ID, sms: text, type: 'plain', channel: 'dnd' }`.
  - Env: `TERMII_API_KEY`, `TERMII_SENDER_ID`.
- **`class LiveNotifier implements Notifier`**
  - `sms` goes through Termii.
  - `push` sends web push to all of the user's `push_subscriptions` and deletes a subscription on 404/410. It also keeps writing the in-app notification row exactly as the fake notifier does today; reuse that code, don't fork it.
  - A failed SMS or push is logged and never thrown (Review Focus 3).
- **`class ResendMailer implements Mailer`**
  - `POST https://api.resend.com/emails` with `{ from: MAIL_FROM, to, subject, text }` and Bearer `RESEND_API_KEY`.
- **`push_subscriptions(id, user_id, endpoint unique, p256dh, auth, created_at)`**
  - RLS: users select their own rows.
  - Writes go through `POST /api/push/subscribe`, signed in, with the body being a `PushSubscriptionJSON`.
- **Push config:** env `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` address).
- **`POST /api/auth/sms-hook`** (Supabase "Send SMS" auth hook)
  - It verifies the Standard Webhooks signature with `SUPABASE_SMS_HOOK_SECRET` (format `v1,whsec_<base64>`) using the `webhook-id`, `webhook-timestamp` and `webhook-signature` headers, and rejects timestamps more than 5 min old.
  - It reads `{ user: { phone }, sms: { otp } }` and sends "Your SeatShare code is <otp>. It expires in 10 minutes." via Termii.
  - It returns `{}` with 200, or `{ error: { http_code: 500, message } }`.
  - `NOTIFIER=fake` writes the code to the `fake_outbox` table instead.
- **`PushOptIn`**: a small card on /profile, "Get trip alerts on this phone", with a "Turn on" button. It registers `/sw.js`, subscribes and POSTs. It is hidden when unsupported or already on.

- [ ] **Step 1: Failing tests:**
  - **Termii:** the request shape, with `+2348012345678` sent as `2348012345678`.
  - **Resend:** the request shape; a failure throws only inside `send`'s caller contract, so check the existing `Mailer` users.
  - **SMS hook signature:** a valid signature gives 200 and Termii is called with the code text; a bad signature gives 401; an old timestamp gives 401.
  - **Push subscription:** subscribing stores a row; a second identical subscribe is an upsert.
  - **LiveNotifier:** a 410 from push deletes the subscription; an SMS failure is swallowed and logged.
  - **Emergency with SMS down:** it still records the alert (Review Focus 3).
- [ ] **Step 2: Run, and expect FAIL.**
- [ ] **Step 3: Implement.** Read the official Termii, Resend and Supabase auth-hook docs.
- [ ] **Step 4: Run, expect PASS, then the full gate.**
- [ ] **Step 5: Commit:** `feat: Termii SMS, login code hook, Resend email and web push`

### Task 6: Google Maps (places, routes, trip-day map)

**Files:**
- Create:
  - `src/features/maps/google-provider.ts`
  - `src/components/ui/static-map.tsx`
  - `tests/unit/google-maps.test.ts`
- Modify:
  - `get-provider.ts`, `env.ts` (`GOOGLE_MAPS_SERVER_KEY`, `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`)
  - the trip-day passenger page and the share page (`src/app/share/[token]`), to show the map

**Interfaces — Produces:**
- **`class GoogleMapsProvider implements MapsProvider`**
  - **`searchPlaces(query)`:**
    - Trim the query. Fewer than 2 characters returns `[]` with no call.
    - Otherwise `POST https://places.googleapis.com/v1/places:autocomplete` with `{ input, includedRegionCodes: ['ng'], locationBias: { circle: { center: { latitude: 6.5244, longitude: 3.3792 }, radius: 50000 } } }`, header `X-Goog-Api-Key`.
    - Return at most 8 results. Each `{ id: placeId, name: text }` is completed via `getPlace`, concurrently.
  - **`getPlace(id)`:** `GET https://places.googleapis.com/v1/places/{id}` with `X-Goog-FieldMask: id,displayName,location`. A 404 returns null.
  - **`route(points)`:**
    - `POST https://routes.googleapis.com/directions/v2:computeRoutes` with origin, destination and intermediates, `travelMode: 'DRIVE'`, and `X-Goog-FieldMask: routes.legs.distanceMeters,routes.legs.duration`.
    - `duration` "123s" becomes 123.
    - It returns one Leg per pair.
- **`<StaticMap lat lng markers? />`:** an `<img>` of the Google Static Maps API using the browser key, 600×300 at scale 2, with an `alt` describing the location.
  - Without a browser key, it renders nothing, so it is hidden in dev and test.
  - Use it on trip day for the driver's last location and on the share page.

- [ ] **Step 1: Failing tests:**
  - **Short query:** empty or 1-character queries give `[]` with no fetch (Review Focus 4).
  - **Zero results:** they give `[]`.
  - **Autocomplete plus details:** they combine into a Place; the 8-result limit holds.
  - **Route mapping:** three points give 2 legs with metres and seconds; a 500 throws `MapsError` (search and posting already handle provider errors, so check what callers expect and keep it).
  - **StaticMap:** a render test with and without the key.
- [ ] **Step 2: Run, and expect FAIL.**
- [ ] **Step 3: Implement.** Read Google's Places API (New) and Routes API docs.
- [ ] **Step 4: Run, expect PASS, then the full gate.**
- [ ] **Step 5: Commit:** `feat: Google Places, Routes and trip-day map`

### Task 7: Prembly identity checks

**Files:**
- Create:
  - `src/features/identity/prembly-provider.ts`
  - `tests/unit/prembly-provider.test.ts`
  - `tests/fixtures/prembly/*.json`
- Modify: `get-provider.ts`, `env.ts` (`PREMBLY_API_KEY`, `PREMBLY_APP_ID`, `PREMBLY_BASE_URL` with default `https://api.prembly.com`)

**Interfaces — Produces:**
- **`class PremblyIdentityProvider implements IdentityProvider`**, with headers `x-api-key` and `app-id`.
- **`verifyNinWithSelfie`:**
  - Use the NIN-with-face endpoint (`/identitypass/verification/nin_w_face` with `{ number, image: base64 }`).
  - Map the response to `NinResult`:
    - names, DOB as `YYYY-MM-DD`, and gender `m/male` → `male`, `f/female` → `female`;
    - `photoMatchScore` from the face-match confidence, 0–100;
    - a status-false / not-found response maps to `not_found`;
    - a face mismatch maps to `selfie_mismatch`;
    - anything else maps to `provider_error`.
- **`verifyDriversLicence`:** use the driver's licence endpoint with `{ number, dob }` and map it to `LicenceResult`, including the expiry date.
- **Confirm the shapes:** the endpoint paths and response fields must be confirmed against Prembly's current docs. Put sample responses in the fixtures and say in the report which parts were confirmed.

- [ ] **Step 1: Failing tests:** a fixture-based success for each check; gender and date mapping; not-found; face mismatch; a 500 or timeout gives `provider_error`.
- [ ] **Step 2: Run, and expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS, then the full gate.**
- [ ] **Step 5: Commit:** `feat: Prembly NIN and driver's licence checks`

### Task 8: Deploy guide, env example and end-to-end check

**Files:**
- Create: `docs/deploy.md`, `.env.example` (names only, no values), `scripts/check-env.ts` (`pnpm check:env`)
- Modify: `README.md`, `package.json`

**Interfaces — Produces:**
- `pnpm check:env` loads the env schema, runs `assertProductionSafe` when `APP_ENV=production`, and prints `OK` or the list of missing vars.
- **`docs/deploy.md`** is written for a non-technical owner on a Mac. Numbered steps, each with where to click and what to copy:
  1. Create a Supabase project, Frankfurt region or closest to Lagos. Link it with `supabase link` and run `supabase db push`. Copy the URL and the anon and service keys.
  2. Create accounts and keys for Paystack, Termii (register sender ID "SeatShare"), Resend (verify the domain), Google Cloud (Places API (New), Routes, Static Maps; one server key restricted by API and one browser key restricted by HTTP referrer) and Prembly. Generate VAPID keys with `pnpm dlx web-push generate-vapid-keys`.
  3. Import the GitHub repo into Vercel and paste every var from `.env.example`. Set `APP_ENV=production`, set each provider enum to its real value, and set a long random `CRON_SECRET`.
  4. Set the Paystack webhook URL to `https://<domain>/api/payments/webhook`. Enable the Supabase Send-SMS hook to `https://<domain>/api/auth/sms-hook` and copy its secret.
  5. Note that the 5-minute cron needs Vercel Pro. On Hobby, use cron-job.org calling `/api/jobs/run` with the bearer header.
  6. Make yourself admin with `pnpm grant-admin` against production, and smoke-test with the checklist: log in, post a trip, book with a Paystack test card, refund.
  7. Use Paystack test keys first. Switch to live keys only after the checklist passes.
- **e2e:** the full Playwright suite still passes with every provider set to `fake`.

- [ ] **Step 1: Failing test:** `pnpm check:env` with `APP_ENV=production` and fake providers exits 1 and lists them. With dev defaults it prints OK.
- [ ] **Step 2: Implement.** Write the guide in plain English, the same tone as the README.
- [ ] **Step 3: Full gate:** `pnpm lint && pnpm typecheck && pnpm test && pnpm db:test && pnpm build`. Then run each e2e spec on a fresh `pnpm db:reset`, with `--trace off`.
- [ ] **Step 4: Commit:** `docs: deploy guide, env example and env check`

## Later (after launch)
- Credit wallet, corridor metrics, and the deferred minors in the Phase 3 and Phase 4 decision docs.
- Two owner questions are still open:
  - Is a suspended company still billed?
  - Should a dispute refund made before release free up the employee's cap?
