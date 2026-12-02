# SeatShare Phase 3 — Trip Day, Cancellations and Driver Money Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rides actually happen and money settles. Drivers start the trip, share live location and confirm boarding with a 4-digit code. Passengers can share a live link and press an emergency button. Either side can cancel under the timeline rules, with strikes for drivers. "Approve each request" trips are supported. Driver earnings are released 2 hours after the trip and paid out. Refunds go back to the original payment. Both sides rate each other, and reports reach an admin queue.

**Architecture:** Builds on Phases 1–2 (Next.js 16 App Router + Supabase). Every money movement is a Postgres function that locks the rows it touches and posts one balanced ledger transaction. A booking's money is always derivable from `ledger_entries` by `booking_id`/`payment_id` balances, never from a status column alone. Time-based work (request expiry, reminders, driver no-shows, auto-end, release, refunds, payouts) is a set of idempotent job functions run by `pnpm jobs:run`; Phase 5 schedules it. SMS and push go through a `Notifier` interface with a fake that writes to an outbox table; the real Termii/web-push adapters come in Phase 5. Maps stay fake: live position is shown as "near <stop>", and map tiles come in Phase 5.

**Tech Stack:** as Phase 2 (Supabase Realtime now also carries live location). The browser Geolocation and Wake Lock APIs are used on the driver's in-trip screen.

**Spec:** `docs/superpowers/specs/2026-12-01-lagos-rideshare-design.md`. This plan implements:
- §6.1: the live-tracking mitigations
- §8.3: approve-each-request mode
- §8.6: release, payouts and refunds
- §8.7: cancellations, no-shows and strikes
- §8.8: trip day
- §8.9: the chat window and driver-initiated chat
- §8.10: ratings and reports
- §8.12: admin queues for users, reports, low ratings, emergency alerts, disputes and money

Earlier decisions: `docs/superpowers/plans/2026-12-02-phase1-decisions.md` and `2026-12-03-phase2-decisions.md`. The "Must land before Phase 5" and "Phase 3 pickups" sections of the Phase 2 decisions doc are in scope here, except the Paystack-specific webhook items, which stay in Phase 5.

## Global Constraints

- **Repo and branch:** project root `/home/user/lagos-rideshare`, branch `phase3-trip-day` off `master`.
- **Local stack:**
  - Export `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`. If `docker ps` fails, run `nohup dockerd > /tmp/claude-0/dockerd.log 2>&1 &`.
  - Migrations are new files `supabase/migrations/202612200000NN_*.sql`; never edit Phase 1/2 migrations.
  - After a schema change, regenerate `src/lib/supabase/database.types.ts` and run prettier on it.
- **Money:**
  - Integer kobo everywhere; display with `formatNaira`.
  - Every money change is one SQL function posting one balanced txn (Σdebit = Σcredit, asserted in the function), `security definer`, `search_path ''`, execute revoked from `public, anon, authenticated` and granted to `service_role`, with a pgTAP privilege assert.
  - Ledger accounts become: `paystack_cash`, `driver_payable`, `driver_available`, `transfers_in_transit`, `platform_fees`, `refund_payable`.
  - Liabilities (`driver_payable`, `driver_available`, `transfers_in_transit`, `refund_payable`, `platform_fees`) grow by credit and shrink by debit. `paystack_cash` grows by debit.
  - `driver_payable` rows carry `booking_id` and `driver_id`. `driver_available` and `transfers_in_transit` rows carry `driver_id`. `refund_payable` rows carry `payment_id` (and `booking_id` when known).
- **Policy values** live in a `policy_settings` singleton row, never as code constants (spec §8.7 "all cut-offs and amounts are admin settings"). Seeded starting values:

  | Column | Value |
  |---|---|
  | `passenger_full_refund_hours` | 12 |
  | `passenger_half_refund_hours` | 1 |
  | `passenger_half_refund_pct` | 50 |
  | `driver_strike_hours` | 12 |
  | `driver_fee_hours` | 1 |
  | `driver_late_cancel_fee_kobo` | 100000 (₦1,000) |
  | `strikes_to_pause` | 3 |
  | `strike_window_days` | 30 |
  | `release_after_minutes` | 120 |
  | `payout_min_kobo` | 100000 (₦1,000) |
  | `no_show_wait_minutes` | 5 |
  | `no_show_radius_m` | 200 |
  | `request_expiry_minutes` | 60 |
  | `start_window_minutes` | 30 |
  | `driver_no_show_after_minutes` | 60 |
  | `auto_end_after_minutes` | 120 |
  | `unconfirmed_release_hours` | 24 |
  | `rating_window_days` | 7 |
  | `low_rating_max` | 2 |
  | `location_stale_seconds` | 120 |
  | `boarding_max_wrong` | 5 |
  | `boarding_lock_minutes` | 10 |
  | `problem_window_minutes` | 120 |

- **Cut-off boundaries (Claude's call, stated once):** let `h` be the hours before the instance's `departure_at`.
  - Passenger cancels: `h ≥ 12` → full seat refund, fee kept. `1 ≤ h < 12` → floor(50%) of the seat refunded, the rest stays with the driver. `h < 1` → nothing refunded.
  - Driver cancels: `h ≥ 12` → no strike. `1 ≤ h < 12` → 1 strike. `h < 1` → 1 strike plus the fee.
  - Week and month bookings apply the rule per booking row (per day).
- **Statuses:**
  - Bookings: `pending_payment, requested, confirmed, boarded, completed, no_show, not_boarded, cancelled_by_passenger, cancelled_by_driver, declined, expired, payment_failed, refund_due`.
  - Instances: `scheduled, in_progress, completed, cancelled`.
  - "Live seat" (counts against `seats_offered`) = `requested`, `confirmed` or `boarded`, or `pending_payment` with an unexpired hold. Update every place that counts seats: `search_trips`, `instance_detail`, `create_booking_hold`, `confirm_payment`, quote, `getDriverTripDetail`.
- **Who can act:**
  - New guard `requireActive()` = verified identity + `profiles.status = 'active'`. It is required to book, send chat, post or cancel trips, run trip day and rate.
  - Paused and removed users can still read their bookings and file reports.
  - Every driver action checks `trips.driver_id = userId`. Every passenger action checks `bookings.passenger_id = userId`.
- **Privacy:**
  - Other users appear as `displayName` ("Ada O."). The plate is shown only to booked passengers and on the share link (spec §8.8).
  - Share-link and boarding-code values are unguessable: share tokens are 32 random bytes as base64url, and codes are crypto-random 4 digits, unique per instance.
  - Emergency SMS text includes the live-location share link, never the user's phone number.
- **External services:** `NOTIFIER` (`'fake'`) in `src/lib/env.ts`. `PaymentProvider` gains `refund` and `transfer` (the fake records to `fake_payment_charges` / a new `fake_transfers` table).
- **URLs and writes:** URL outcome messages are fixed codes only. Writes go only through server actions or route handlers using the service role after a guard. RLS is select-only for clients.
- **Gate:** every task ends with `pnpm lint && pnpm typecheck && pnpm test && pnpm db:test` green; tasks touching pages also run `pnpm build`.
- **Tests:** they never depend on the real clock unless their data is placed relative to it. Inject `now` everywhere.

## Review Focus

1. **Passenger cancels exactly 12 h or exactly 1 h before departure** → the boundary falls in the more generous tier (≥). Pinned by Task 3 unit and integration tests.
2. **A job runs twice, two jobs overlap, or release and refund race on one booking** → each release, refund and payout is posted once. A booking's `driver_payable` and `refund_payable` balances never go negative. Concurrency tests in Task 8.
3. **Driver cancels an instance after a passenger already cancelled with a half refund** → the passenger receives exactly what was paid in total (seat + fee), never more. Test in Task 3.
4. **Driver types wrong or foreign boarding codes repeatedly** → no boarding, and a lock after 5 wrong attempts within 10 min. A code from another instance never boards. Test in Task 5.
5. **Driver's location stops updating (app switched, screen locked)** → the passenger view and share link say "Last seen N min ago near <stop>", never "Live". Unit test of `locationFreshness` plus a page check in Task 5.

---

## File Structure

```
supabase/migrations/
  20261220000001_money_protection.sql   # restrict FKs on money chain; anonymise support
  20261220000002_policy_notifications.sql  # policy_settings, ledger accounts/status expansion, notifications, fake_outbox
  20261220000003_cancellations.sql      # strikes, cancel_* functions, search ranking by strikes
  20261220000004_requests.sql           # booking_mode, confirm_payment v3 (requested, boarding codes), decide/expire requests
  20261220000005_trip_day.sql           # instance_locations, start/board, reminders columns use, chat window
  20261220000006_trip_end.sql           # stop arrivals, no-show, drop-off, end, unconfirmed answers
  20261220000007_safety.sql             # share tokens, emergency contacts, emergency alerts
  20261220000008_settlement.sql         # release, refunds, payouts, fake_transfers
  20261220000009_ratings_reports.sql    # ratings, reports, disputes, profile stats
supabase/tests/phase3_test.sql
src/lib/auth/guards.ts                  # + requireActive
src/features/policy/settings.ts         # getPolicySettings
src/features/notify/{notifier,fake-notifier,get-notifier,notify}.ts
src/features/jobs/{run,expire-requests,reminders,driver-no-shows,auto-end,unconfirmed,release,refunds,payouts}.ts
src/features/cancel/{rules,cancel}.ts
src/features/requests/requests.ts
src/features/tripday/{freshness,start,location,boarding,stops,end,quick-messages}.ts
src/features/safety/{share,emergency,contacts}.ts
src/features/settlement/{earnings,payouts}.ts
src/features/reviews/{ratings,reports,disputes}.ts
src/features/admin/{users,queue}.ts
src/app/notifications/page.tsx
src/app/rides/[bookingId]/page.tsx (+ live client)      # passenger trip-day view
src/app/drive/trips/[id]/run/page.tsx (+ client)        # driver in-trip screen
src/app/drive/requests/page.tsx, drive/earnings/page.tsx
src/app/share/[token]/page.tsx (+ live client)
src/app/profile/emergency-contacts/page.tsx
src/app/rate/[bookingId]/page.tsx, report/page.tsx
src/app/admin/{users,users/[id],queue,alerts,money}/page.tsx
scripts/run-jobs.ts                     # pnpm jobs:run
tests/unit/{cancel-rules,freshness,quick-messages}.test.ts
tests/integration/{money-protection,notify,cancel,requests,tripday,trip-end,safety,settlement,reviews}.test.ts
tests/e2e/phase3.spec.ts
```

---

### Task 1: Money records can't be deleted, and accounts are anonymised instead

From the Phase 2 final review (I2): deleting a user cascades through payments, bookings and the ledger.

**Files:** Create `supabase/migrations/20261220000001_money_protection.sql`. Modify `scripts/delete-user-core.ts`, `src/lib/auth/guards.ts` (add `requireActive`) and every action that books, sends chat or posts (switch to `requireActive`). Tests: `tests/integration/money-protection.test.ts`, `supabase/tests/phase3_test.sql` (new file).

**Interfaces — Produces:**
- **SQL:**
  - Change these FKs to `on delete restrict`: `payments.passenger_id`, `bookings.payment_id`, `bookings.trip_instance_id`, `bookings.passenger_id`, `ledger_entries.payment_id`.
  - `ledger_entries.booking_id` and `.driver_id` become `on delete restrict`.
  - `anonymise_user(p_user uuid) returns void` (definer, service_role only):
    - Profile: `first_name='Removed'`, `last_name='User'`, `photo_path=null`, `status='removed'`, NIN fields nulled. Keep gender and verification_status for history.
    - The user's trips → `status='stopped'`.
    - Their future scheduled instances with no live bookings → `cancelled`.
- **TS:**
  - `deleteUserAndData(db, uid)` keeps its signature. If the user has any payments or ledger rows, or any bookings on their trips, it calls `anonymise_user`, removes their storage files, and updates the auth user: phone set to `removed-<uid>` style placeholder or null, and banned for 100 years. The phone can then be registered again by a new account. It returns `{ files, mode: 'deleted' | 'anonymised' }`.
  - Otherwise it deletes as before.
  - `requireActive(): Promise<{ userId: string }>` redirects paused or removed users to `/profile?e=<code>` with the message "Your account is paused. Contact support." (fixed code).

- [ ] **Step 1: Failing tests:**
  - A passenger with a confirmed paid booking is deleted → `mode: 'anonymised'`. The `payments`, `bookings` and `ledger_entries` rows still exist and the ledger still balances. The profile reads "Removed User", status `removed`. A new account can sign up with the same phone.
  - A driver with a booked trip is deleted → anonymised, the trip is `stopped`, and it does not appear in `searchTrips`.
  - A user with no money rows → `mode: 'deleted'`, profile gone.
  - pgTAP: a raw `delete from profiles` of a user with payments raises `foreign_key_violation`; `anonymise_user` is not executable by anon or authenticated.
  - A paused verified user calling `startBooking` through its action guard gets the paused message. Test the guard's pure helper `accountBlockMessage(status)` → `null | message`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. Update e2e `local-guard.ts` and the integration cleanups so they still succeed (anonymised is fine).
- [ ] **Step 4:** `pnpm db:reset && pnpm test && pnpm db:test && pnpm test:e2e --trace off` → PASS (the e2e run twice in a row, proving phone reuse).
- [ ] **Step 5: Commit:** `fix: protect money records from deletion; anonymise accounts instead`

---

### Task 2: Policy settings, ledger and status expansion, notifications, jobs runner

**Files:**
- Create: `supabase/migrations/20261220000002_policy_notifications.sql`, `src/features/policy/settings.ts`, `src/features/notify/{notifier,fake-notifier,get-notifier,notify}.ts`, `src/features/jobs/run.ts`, `scripts/run-jobs.ts` (`"jobs:run": "tsx scripts/run-jobs.ts"`), `src/app/notifications/page.tsx`.
- Modify: `src/lib/env.ts` (`NOTIFIER: z.enum(['fake']).default('fake')`) and the profile page (a "Notifications (N new)" link).
- Tests: `tests/integration/notify.test.ts` and pgTAP additions.

**Interfaces — Produces:**

```sql
policy_settings(id int pk default 1 check (id = 1), <columns from Global Constraints, all int/bigint not null>, updated_at timestamptz)
-- ledger_entries.account check gains 'driver_available','transfers_in_transit'
-- bookings.status check and trip_instances.status check expanded to the Global Constraints lists
-- bookings: + boarding_code char(4), boarded_at, dropped_at, cancelled_at, released_at, reminded_60_at, reminded_15_at timestamptz,
--   request_expires_at timestamptz, disputed_at timestamptz, no_show_at timestamptz
-- trip_instances: + started_at, ended_at timestamptz, cancelled_at, cancel_reason text
notifications(id uuid pk, user_id uuid not null references profiles on delete cascade, kind text not null, title text not null,
  body text not null, url text, created_at timestamptz default now(), read_at timestamptz)   -- RLS: own rows select
fake_outbox(id bigserial pk, channel text check (channel in ('push','sms')), to_user uuid, to_phone text, body text, created_at timestamptz default now()) -- no client access
```

```ts
export type PolicySettings = { passengerFullRefundHours: number; /* …one camelCase field per column… */ };
export async function getPolicySettings(db: SupabaseClient): Promise<PolicySettings>;
export interface Notifier { push(userId: string, title: string, body: string, url?: string): Promise<void>; sms(phone: string, text: string): Promise<void>; }
export function getNotifier(db: SupabaseClient): Notifier;
export type NotifyKind = 'booking_confirmed'|'request_received'|'request_approved'|'request_declined'|'request_expired'|'trip_cancelled'|
  'booking_cancelled'|'trip_started'|'driver_at_pickup'|'reminder'|'refund_sent'|'payout_sent'|'strike'|'account_paused'|'rate_trip'|'warning';
export async function notify(deps: { db: SupabaseClient; notifier: Notifier }, userId: string,
  n: { kind: NotifyKind; title: string; body: string; url?: string }, opts?: { sms?: boolean }): Promise<void>; // inserts row, pushes, SMS to the user's auth phone when opts.sms
export type Job = { name: string; run(deps: JobDeps, now: Date): Promise<number> };  // returns items processed
export type JobDeps = { db: SupabaseClient; notifier: Notifier; payments: PaymentProvider };
export const JOBS: Job[];                          // later tasks append their jobs, in run order
export async function runJobs(deps: JobDeps, now: Date): Promise<Record<string, number>>; // each job isolated: one failure logs and continues
```

- **confirm_payment hook:** once confirmed, notify the passenger (`booking_confirmed`, "Your ride is booked", url `/bookings`) and the driver (`booking_confirmed`, "New passenger: Ada O."). Do this from `confirmPayment` in TS after the RPC returns `confirmed` or `partially_refund_due`. Duplicate notifications are acceptable only once per payment, so guard on the `already_processed` return.
- **`/notifications`:** newest 50, marks all as read on view.

- [ ] **Step 1: Failing tests:**
  - `getPolicySettings` returns the seeded values: `passengerFullRefundHours 12`, `driverLateCancelFeeKobo 100000`, `releaseAfterMinutes 120`.
  - `notify(..., {sms:true})` inserts a notifications row and two `fake_outbox` rows (push to the user id, SMS to their phone).
  - Paying a booking creates one passenger and one driver notification; confirming again adds none.
  - `runJobs` with an empty `JOBS` returns `{}`. With a job that throws, the other jobs still run.
  - pgTAP: users read only their own notifications; anon and authenticated cannot select `fake_outbox` or update `policy_settings`.
- [ ] **Steps 2–4:** FAIL → implement → PASS; `pnpm build`.
- [ ] **Step 5: Commit:** `feat: policy settings, notifications with fake push/SMS, jobs runner`

---

### Task 3: Cancellations and driver strikes

**Files:**
- Create: `supabase/migrations/20261220000003_cancellations.sql`, `src/features/cancel/{rules,cancel}.ts`, `src/app/bookings/[id]/cancel/page.tsx` (confirm screen).
- Modify: `/bookings` ("Cancel" per upcoming booking, "Cancel all remaining" per payment), `/drive/trips/[id]` ("Cancel this day" per instance, "Stop this trip" for repeating), `search_trips` (redefine: order by `strikes_30d asc, pickup_at`).
- Tests: `tests/unit/cancel-rules.test.ts`, `tests/integration/cancel.test.ts`, pgTAP.

**Interfaces — Produces:**

```ts
// rules.ts (pure)
export type PassengerTier = 'full' | 'half' | 'none';
export function passengerTier(hoursBefore: number, p: PolicySettings): PassengerTier;
export function passengerRefundKobo(seatKobo: number, tier: PassengerTier, p: PolicySettings): number; // full=seat, half=floor(seat*pct/100), none=0
export type DriverTier = 'free' | 'strike' | 'strike_and_fee';
export function driverTier(hoursBefore: number, p: PolicySettings): DriverTier;
// cancel.ts
export async function cancelBookingAsPassenger(deps, passengerId: string, bookingId: string): Promise<{ ok: true; refundKobo: number } | { ok: false; message: string }>;
export async function cancelRemainingAsPassenger(deps, passengerId: string, paymentId: string): Promise<{ ok: true; cancelled: number; refundKobo: number } | { ok: false; message: string }>;
export async function cancelInstanceAsDriver(deps, driverId: string, instanceId: string): Promise<{ ok: true; refunded: number; tier: DriverTier } | { ok: false; message: string }>;
export async function stopTripAsDriver(deps, driverId: string, tripId: string): Promise<{ ok: true; cancelledInstances: number } | { ok: false; message: string }>;
```

```sql
driver_strikes(id uuid pk, driver_id uuid references profiles on delete restrict, instance_id uuid references trip_instances on delete restrict,
  tier text check (tier in ('strike','strike_and_fee')), created_at timestamptz default now())  -- RLS: driver sees own; admin all
cancel_booking_passenger(p_booking uuid, p_passenger uuid, p_now timestamptz) returns jsonb  -- {refund_kobo, tier}
cancel_instance_driver(p_instance uuid, p_driver uuid, p_now timestamptz) returns jsonb       -- {refunded, tier}
```

- **Rules:**
  - A passenger can cancel bookings in `confirmed` or `requested` whose instance is `scheduled`. Otherwise: "This booking can't be cancelled."
  - Requested bookings are always refunded in full, fee included (not yet accepted).
  - Ledger for a passenger cancel: debit `driver_payable` (refund part, booking_id), credit `refund_payable`. The fee stays in `platform_fees`. Status becomes `cancelled_by_passenger`.
  - For a driver cancel, each live booking gets a full refund of its remaining `driver_payable` balance plus its fee: debit `driver_payable` and debit `platform_fees`, credit `refund_payable`. Status becomes `cancelled_by_driver`. A booking already `cancelled_by_passenger` with a half refund also gets its remaining driver share and its fee back (Review Focus 3).
  - Instance status becomes `cancelled`.
  - Strike tiers:
    - The `strike_and_fee` tier also debits `driver_available` and credits `platform_fees` by `driver_late_cancel_fee_kobo`. The fee is not charged when the instance had no live bookings.
    - A strike is recorded only when the instance had live bookings (a "rare cancel" without passengers costs nothing).
    - Reaching `strikes_to_pause` within `strike_window_days` → `profiles.status='paused'`, plus an `account_paused` notification.
  - Notifications:
    - Passengers get `trip_cancelled` with SMS: "Bisi L. cancelled your ride on Thu 3 Dec 06:45. You'll get ₦X back."
    - The driver gets `strike` when one is recorded.
  - `stopTripAsDriver`: trip becomes `stopped`. Every future scheduled instance is cancelled through the same function (with tiers) and returns the count.

- [ ] **Step 1: Failing unit tests (S = seeded policy):**
  - `passengerTier(12,S)='full'`, `(11.99,S)='half'`, `(1,S)='half'`, `(0.99,S)='none'`.
  - `passengerRefundKobo(65000,'half',S)=32500`, `('none')=0`.
  - `driverTier(12,S)='free'`, `(5,S)='strike'`, `(0.5,S)='strike_and_fee'`.
- [ ] **Step 2: Failing integration tests:**
  - Passenger cancels at 13 h → refund = seat; ledger has debit `driver_payable` = seat and credit `refund_payable` = seat; the booking's `driver_payable` balance is 0; the fee stays.
  - At exactly 12 h → full. At 6 h → half. At 30 min → none, and the status is still `cancelled_by_passenger`.
  - Week booking "cancel all remaining" cancels only future scheduled days; each day follows its own tier.
  - Driver cancels at 20 h with 2 passengers → each refund = seat + fee; tier `free`; no strike.
  - At 5 h → 1 strike. At 30 min → a strike plus `driver_available` −₦1,000.
  - Third strike in 30 days → driver `paused`; their trips are hidden from search.
  - Half-cancelled passenger, then driver cancels → that passenger's total `refund_payable` equals seat + fee.
  - Strikes order search: two otherwise equal trips; the one whose driver has a strike comes second.
  - Cancelling someone else's booking or instance → "This booking can't be cancelled." / "This ride isn't available."
  - pgTAP: privileges on both functions.
- [ ] **Steps 3–4:** implement → PASS; `pnpm build`.
- [ ] **Step 5: Commit:** `feat: passenger and driver cancellations with refund tiers and strikes`

---

### Task 4: "Approve each request" trips

**Files:** Create `supabase/migrations/20261220000004_requests.sql`, `src/features/requests/requests.ts`, `src/features/jobs/expire-requests.ts`, `src/app/drive/requests/page.tsx`. Modify: the post-trip form and `post_trip` (field `bookingMode`), the trip page and search result ("Driver approves each request"), `/bookings` ("Waiting for the driver to accept — expires 07:45"). Tests: `tests/integration/requests.test.ts`, pgTAP.

**Interfaces — Produces:**

```sql
-- trips: + booking_mode text not null default 'instant' check (booking_mode in ('instant','approve'))
-- confirm_payment redefined (same signature/returns):
--   * valid-hold path now also requires instance 'scheduled' and departure_at > p_now, else refund_due   (Phase 2 deferred minor)
--   * approve-mode trips: booking → 'requested', request_expires_at = least(p_now + request_expiry_minutes, departure_at - 15 min)
--   * instant trips: booking → 'confirmed'
--   * boarding_code assigned on 'confirmed' (and on later approval): 4 random digits, unique among the instance's bookings
decide_request(p_payment uuid, p_driver uuid, p_approve boolean, p_now timestamptz) returns int   -- bookings affected
expire_requests(p_now timestamptz) returns int
-- decline/expiry: status 'declined'/'expired', full refund (driver_payable seat + platform_fees fee → refund_payable)
```

```ts
export async function listPendingRequests(db, driverId: string): Promise<Array<{ paymentId: string; passenger: string; rating: number | null;
  trips: number; route: string; days: Date[]; expiresAt: Date }>>;
export async function decideRequest(deps, driverId: string, paymentId: string, approve: boolean): Promise<{ ok: true; count: number } | { ok: false; message: string }>;
export const expireRequestsJob: Job;   // appended to JOBS
```

- **Rules:**
  - One decision covers all of a payment's `requested` bookings (week and month together).
  - After expiry or once a decision is made → "This request is no longer waiting."
  - Notifications:
    - Driver on request: `request_received` with SMS, "Ada O. wants a seat — accept within 60 min".
    - Passenger on approval: `request_approved`.
    - Passenger on decline: `request_declined`, "You'll get ₦X back".
    - Passenger on expiry: `request_expired`.

- [ ] **Step 1: Failing tests:**
  - Instant trip: paying → `confirmed` with a 4-digit boarding code.
  - Approve trip: paying → `requested` with `request_expires_at = paid + 60 min`. A seat is held: search shows seats_left − 1.
  - Driver approves → all of the payment's bookings `confirmed`, codes assigned, unique within each instance (500 random confirmations on one 7-seat instance across 7 bookings never collide — test the generator loop with a forced collision).
  - Decline → `declined`, full refund incl. fee in `refund_payable`.
  - `expire_requests(now + 61 min)` → `expired` with a full refund. Running it again → 0.
  - A late payment on a cancelled instance → `refund_due` (the confirm-path fix).
  - The other driver can't decide → message.
  - Departure in 40 min → expiry = departure − 15 min.
- [ ] **Steps 2–4:** FAIL → implement → PASS; `pnpm build`.
- [ ] **Step 5: Commit:** `feat: approve-each-request trips with expiry and full refunds`

---

### Task 5: Trip day: start, live location, boarding codes, reminders, chat window

**Files:**
- Create:
  - `supabase/migrations/20261220000005_trip_day.sql`
  - `src/features/tripday/{freshness,start,location,boarding,quick-messages}.ts`
  - `src/features/jobs/reminders.ts`
  - `src/app/drive/trips/[id]/run/page.tsx` + `run-client.tsx` (driver in-trip screen: next stop, passengers per stop, boarding-code entry, quick messages, Wake Lock, `navigator.geolocation.watchPosition` → `updateLocationAction` at most every 10 s)
  - `src/app/rides/[bookingId]/page.tsx` + `live.tsx` (passenger: status, boarding code shown from `start_window` onward, driver position via Realtime on `instance_locations`, quick replies)
- Modify: `src/features/chat/chat.ts` (window rule and driver-initiated open), `/bookings` (link "Trip day view" per booking).
- Tests: `tests/unit/{freshness,quick-messages}.test.ts`, `tests/integration/tripday.test.ts`, pgTAP.

**Interfaces — Produces:**

```sql
instance_locations(instance_id uuid pk references trip_instances on delete cascade, lat float8, lng float8, accuracy_m int,
  recorded_at timestamptz not null)   -- RLS select: trip's driver, and passengers with a confirmed/boarded booking on it, while instance in_progress; realtime publication
boarding_attempts(instance_id uuid, attempted_at timestamptz, ok boolean)   -- service only
start_instance(p_instance uuid, p_driver uuid, p_now timestamptz) returns void   -- scheduled → in_progress; window: departure - start_window .. departure + driver_no_show_after
board_with_code(p_instance uuid, p_driver uuid, p_code text, p_now timestamptz) returns jsonb  -- {ok, booking_id?, error?: 'WRONG'|'LOCKED'}
```

```ts
export type Freshness = { state: 'live' | 'stale' | 'none'; ageSeconds: number | null; nearStop: string | null; label: string };
export function locationFreshness(loc: { lat: number; lng: number; recordedAt: Date } | null,
  stops: Array<{ name: string; lat: number; lng: number }>, now: Date, staleSeconds: number): Freshness;
// labels: live → "Live · near Yaba (Sabo)"; stale → "Last seen 4 min ago near Yaba (Sabo)"; none → "Waiting for the driver's location"
export const QUICK_MESSAGES = { driver: ["I'm at the pickup", '2 minutes away', 'Running 5 min late'],
  passenger: ["I'm at the pickup", 'On my way', 'Running 2 min late'] } as const;
export async function startTrip(deps, driverId: string, instanceId: string): Promise<{ ok: true } | { ok: false; message: string }>;
export async function updateLocation(deps, driverId: string, instanceId: string, p: { lat: number; lng: number; accuracyM: number }): Promise<{ ok: boolean }>; // ignored (ok true) if < 10 s since last
export async function boardPassenger(deps, driverId: string, instanceId: string, code: string): Promise<{ ok: true; passenger: string } | { ok: false; message: string }>;
export async function sendQuickMessage(deps, userId: string, bookingId: string, text: string): Promise<{ ok: boolean }>; // text must be in QUICK_MESSAGES for the role; goes through sendMessage
export const remindersJob: Job;
```

- **Messages:**
  - Start too early: "You can start this trip from 06:15." Too late, or not scheduled: "This trip can't be started."
  - Wrong code: "That code doesn't match a passenger on this trip." Locked: "Too many wrong codes. Try again in 10 minutes."
- **Notifications:**
  - Start → each confirmed passenger gets `trip_started`, "Bisi L. is on the way", url `/rides/<id>`.
  - Reminders job: at ≤ 60 min before pickup → push + SMS, "Your ride with Bisi L. picks you up at Yaba (Sabo) at 06:58. Boarding code 4821." (SMS fallback for the first reminder). At ≤ 15 min → push only. The driver gets the same at 60 and 15 min before departure. Idempotent via the `reminded_*` columns.
- **Chat window (Phase 2 pickup):** a conversation is open if the trip is active and has a future scheduled instance, or the passenger has a booking in a live or ended state whose instance `ended_at` (or `departure_at` + last stop minutes when not ended) is less than 24 h ago. The driver can open a conversation from `/drive/trips/[id]` for any passenger with a live booking ("Message").

- [ ] **Step 1: Failing unit tests:**
  - `locationFreshness` at 30 s → `live`, "Live · near Yaba (Sabo)" (nearest of three stops).
  - At 240 s with `staleSeconds` 120 → "Last seen 4 min ago near Yaba (Sabo)".
  - `null` → `none`.
  - A quick message not in the list is rejected.
- [ ] **Step 2: Failing integration tests:**
  - Start at departure − 31 min → too-early message. At −30 → `in_progress` with `started_at` set, and a `trip_started` notification per confirmed passenger.
  - A second start → "can't be started".
  - `updateLocation` upserts one row; a second call within 10 s doesn't change `recorded_at`.
  - pgTAP: a booked passenger reads the location; an unrelated user and anon read 0.
  - Correct code → booking `boarded`.
  - Codes: a code belonging to another instance → WRONG. After 5 wrong attempts → LOCKED, and the correct code is refused until 10 min pass (with injected now).
  - The reminders job at departure − 59 min sends 1 push + 1 SMS per passenger, and once more → 0. At −14 min, a push only.
  - Chat: closed 25 h after the instance ended, open at 23 h. The driver opens a chat with a booked passenger.
- [ ] **Steps 3–4:** implement → PASS; `pnpm build`.
- [ ] **Step 5: Commit:** `feat: trip day start, live location, boarding codes, reminders`

---

### Task 6: Pickups, no-shows, drop-off, ending the trip

**Files:**
- Create: `src/features/tripday/{stops,end}.ts`, `src/features/jobs/{driver-no-shows,auto-end,unconfirmed}.ts`.
- Create `supabase/migrations/20261220000006_trip_end.sql`. Modify: the driver run screen ("Arrived at <stop>", "No-show" button after 5 min, "Dropped off", "End trip"), and the passenger ride page ("Did you ride with Bisi L.?" Yes / No, for `not_boarded`).
- Tests: `tests/integration/trip-end.test.ts`, pgTAP.

**Interfaces — Produces:**

```sql
instance_stop_arrivals(instance_id uuid, position int, arrived_at timestamptz, lat float8, lng float8, primary key (instance_id, position))
arrive_at_stop(p_instance, p_driver, p_position, p_lat, p_lng, p_now) returns void   -- must be within no_show_radius_m of the stop (PostGIS), else raises 'TOO_FAR'
mark_no_show(p_booking, p_driver, p_now) returns void   -- needs arrival at the booking's pickup ≥ no_show_wait_minutes ago and booking confirmed; → no_show
drop_off(p_booking, p_driver, p_now) returns void       -- boarded → completed
end_instance(p_instance, p_driver, p_now) returns jsonb -- in_progress → completed; boarded → completed; confirmed (never boarded) → not_boarded; notifies rate_trip
answer_unconfirmed(p_booking, p_passenger, p_rode boolean, p_now) returns void -- not_boarded → completed (rode) or refund_due (didn't: full seat+fee to refund_payable)
```

```ts
export async function arriveAtStop(deps, driverId, instanceId, position: number, at: { lat: number; lng: number }): Promise<{ ok: true } | { ok: false; message: string }>;
export async function markNoShow(deps, driverId, bookingId): Promise<{ ok: true } | { ok: false; message: string }>;
export async function dropOff(deps, driverId, bookingId): Promise<{ ok: boolean }>;
export async function endTrip(deps, driverId, instanceId): Promise<{ ok: true; completed: number; notBoarded: number } | { ok: false; message: string }>;
export async function answerUnconfirmed(deps, passengerId, bookingId, rode: boolean): Promise<{ ok: boolean }>;
export const driverNoShowsJob: Job;  // scheduled instances with live bookings not started by departure + driver_no_show_after_minutes → cancel_instance_driver tier strike_and_fee, reason 'driver_no_show'
export const autoEndJob: Job;        // in_progress instances older than departure + last stop minutes + auto_end_after_minutes → end_instance
export const unconfirmedJob: Job;    // not_boarded unanswered for unconfirmed_release_hours → completed
```

- **Messages:**
  - Too far: "Move closer to Yaba (Sabo) to check in (within 200 m)."
  - No-show too soon: "You can mark a no-show from 07:03."
- **Money effect:** none here. The money for `completed` and `no_show` is released by Task 8, and `not_boarded` waits. Dropping off the last boarded passenger with no confirmed passengers left ends the trip automatically (spec §8.8).

- [ ] **Step 1: Failing tests:**
  - Arrival 500 m away → too-far message. At 50 m → recorded.
  - No-show at arrival + 4 min → refused with time. At +5 min → `no_show`.
  - Drop-off → `completed`. Dropping the last passenger auto-ends the instance.
  - `endTrip` with one boarded and one never-boarded → `completed:1, notBoarded:1`, plus a `rate_trip` notification to the boarded passenger and the driver.
  - Unconfirmed "No" → `refund_due` with `refund_payable` = seat + fee. "Yes" → `completed`.
  - `unconfirmedJob` after 24 h → `completed`.
  - `driverNoShowsJob` at departure + 61 min with a confirmed booking → instance cancelled, passenger fully refunded, strike plus fee. Again → 0.
  - `autoEndJob` ends a forgotten trip.
  - Other drivers are refused on every action.
- [ ] **Steps 2–4:** FAIL → implement → PASS; `pnpm build`.
- [ ] **Step 5: Commit:** `feat: pickup check-in, no-shows, drop-off and trip completion`

---

### Task 7: Share link and emergency button

**Files:**
- Create: `supabase/migrations/20261220000007_safety.sql`, `src/features/safety/{share,emergency,contacts}.ts`, `src/app/share/[token]/page.tsx` + `live.tsx`, `src/app/profile/emergency-contacts/page.tsx`, `src/app/admin/alerts/page.tsx`.
- Modify: the passenger ride page and the driver run screen (an "Emergency" button opening a sheet: "Call 112", "Call 767" as `tel:` links, and "Alert my contacts and SeatShare"), and the ride page ("Share live trip" uses `navigator.share` with a copy fallback).
- Tests: `tests/integration/safety.test.ts`, pgTAP.

**Interfaces — Produces:**

```sql
share_links(token text pk, booking_id uuid not null references bookings on delete restrict, created_at timestamptz default now()) -- service only
emergency_contacts(id uuid pk, user_id uuid references profiles on delete cascade, name text not null, phone text not null, created_at) -- RLS own select; max 3 per user
emergency_alerts(id uuid pk, user_id uuid, instance_id uuid null, booking_id uuid null, lat float8, lng float8, created_at timestamptz default now(),
  status text default 'open' check (status in ('open','resolved')), resolved_by uuid, resolved_at timestamptz, note text) -- admin select only
```

```ts
export async function createShareLink(deps, passengerId: string, bookingId: string): Promise<{ ok: true; url: string } | { ok: false; message: string }>; // reuses existing token; `${APP_URL}/share/<token>`
export type SharedTrip = { driver: string; car: string; plate: string; route: string; status: 'waiting'|'on_the_way'|'ended'; freshness: Freshness };
export async function readShareLink(db, token: string, now: Date): Promise<SharedTrip | null>; // null if unknown, or instance ended/cancelled > 1 h ago
export async function addEmergencyContact(deps, userId, c: { name: string; phone: string }): Promise<{ ok: true } | { ok: false; message: string }>; // normalizeNigerianPhone; max 3 → "You can save up to 3 contacts."
export async function raiseEmergency(deps, userId: string, ctx: { bookingId?: string; instanceId?: string; lat?: number; lng?: number }): Promise<{ ok: true; contactsAlerted: number }>;
// SMS to each contact: "SeatShare alert: Ada O. pressed the emergency button during a ride. Live trip: <share url>. If you can't reach them, call 112."
```

- **Rules:**
  - Only the booking's passenger can create a share link.
  - The share page needs no login and shows only the `SharedTrip` fields (first name + initial, car, plate, route, freshness), with no phone numbers or passenger names.
  - For a driver's emergency, `raiseEmergency` uses the instance and shares no passenger link. The SMS says "…pressed the emergency button while driving. Last known location near <stop>."
  - Every emergency creates an `emergency_alerts` row and notifies all admins (push and SMS).
  - `/admin/alerts` lists open alerts first with Resolve (plus a note) and writes `admin_audit_log`.

- [ ] **Step 1: Failing tests:**
  - A share link for your own booking → a URL with a 43-char token. Again → the same URL.
  - For someone else's booking → refused.
  - `readShareLink` shows `on_the_way` with freshness once started. Unknown token → null. 2 h after end → null.
  - The page HTML contains no phone digits (render the page component with fixture data and assert no `\d{7,}`).
  - A fourth contact → refused.
  - `raiseEmergency` by a passenger with 2 contacts → 2 SMS in `fake_outbox` containing the share URL, 1 alert row, and an admin notification.
  - pgTAP: users can't read others' contacts; non-admins can't read alerts.
- [ ] **Steps 2–4:** FAIL → implement → PASS; `pnpm build`.
- [ ] **Step 5: Commit:** `feat: live trip share link and emergency alerts`

---

### Task 8: Settlement: release, refunds and payouts

**Files:**
- Create: `supabase/migrations/20261220000008_settlement.sql`, `src/features/settlement/{earnings,payouts}.ts`, `src/features/jobs/{release,refunds,payouts}.ts`, `src/app/drive/earnings/page.tsx`, `src/app/admin/money/page.tsx`.
- Modify: `src/features/booking/payments/{provider,fake-provider}.ts` (add `refund`, `transfer`).
- Tests: `tests/integration/settlement.test.ts`, pgTAP.

**Interfaces — Produces:**

```ts
// provider.ts additions
refund(input: { reference: string; amountKobo: number; refundRef: string }): Promise<{ status: 'success' | 'failed'; providerRef?: string }>;
transfer(input: { amountKobo: number; bankCode: string; accountNumber: string; accountName: string; transferRef: string }): Promise<{ status: 'success' | 'failed'; providerRef?: string; reason?: string }>;
// earnings.ts
export async function getDriverEarnings(db, driverId: string): Promise<{ pendingKobo: number; availableKobo: number; paidOutKobo: number;
  recent: Array<{ date: Date; route: string; passenger: string; amountKobo: number; state: 'pending' | 'available' | 'paid' }> }>;
export const releaseJob: Job; export const refundsJob: Job; export const payoutsJob: Job;
```

```sql
refunds(id uuid pk, payment_id uuid references payments on delete restrict, amount_kobo bigint check (amount_kobo > 0), refund_ref text unique,
  status text check (status in ('succeeded','failed')), provider_ref text, created_at timestamptz default now())
payouts(id uuid pk, driver_id uuid references profiles on delete restrict, amount_kobo bigint check (amount_kobo > 0), transfer_ref text unique,
  status text check (status in ('pending','paid','failed')), failure_reason text, created_at, completed_at)  -- RLS: driver own; admin all
fake_transfers(transfer_ref text pk, amount_kobo bigint, status text, created_at)                       -- service only
release_booking(p_booking uuid, p_now timestamptz) returns bigint        -- moves the booking's whole driver_payable balance → driver_available; sets released_at
due_releases(p_now timestamptz) returns setof uuid                       -- bookings completed/no_show (or cancelled with a driver share left) whose instance ended_at
                                                                         --   (or cancelled_at) + release_after_minutes ≤ p_now, released_at null, disputed_at null
refund_balance(p_payment uuid) returns bigint                            -- refund_payable net balance for the payment
record_refund(p_payment uuid, p_amount bigint, p_refund_ref text, p_ok boolean, p_provider_ref text) returns void -- success: debit refund_payable / credit paystack_cash
start_payout(p_driver uuid, p_amount bigint, p_ref text) returns uuid    -- debit driver_available / credit transfers_in_transit; payout 'pending'
finish_payout(p_payout uuid, p_ok boolean, p_reason text, p_now timestamptz) returns void -- ok: debit transfers_in_transit / credit paystack_cash, 'paid'
                                                                         -- failed: reverse to driver_available, 'failed'
```

- **Rules:**
  - Release happens 120 min after the instance ends; disputed bookings are skipped (Task 9).
  - Refunds job: every payment with `refund_balance > 0` and no failed refund in the last hour → `provider.refund` for the whole balance → `record_refund`. On success, notify `refund_sent` ("₦X refunded to your card"). The payment row is locked during record, so two runners can't double-refund.
  - Payouts job: per driver with `driver_available` balance ≥ `payout_min_kobo` and a verified bank account (`driver_applications.bank_verified_at` not null) → `start_payout` → `provider.transfer` → `finish_payout`. On success, notify `payout_sent`.
  - `/drive/earnings`: pending (in the 2-h window), available, paid out, and the recent list.
  - `/admin/money` (requireAdmin):
    - Ledger totals per account, which must balance overall; the page shows "Balanced ✓" or a red mismatch.
    - Pending payouts and failed transfers, with "Retry" re-running the payout for that driver.
    - Refunds owed.

- [ ] **Step 1: Failing tests:**
  - A completed booking at end + 119 min → not released. At +120 → `driver_available` += seat and the booking's `driver_payable` balance = 0. Releasing again → 0.
  - A no-show booking releases the seat to the driver.
  - A half-cancelled booking releases the remaining 50% after the instance ends.
  - A disputed booking is not released.
  - A driver with ₦1,300 available and a bank account → one payout of ₦1,300, `paid`, `driver_available` 0. ₦900 → no payout.
  - Failed transfer (fake set to fail via a `fake_transfers` preset) → `failed` and the money is back in `driver_available`.
  - The refunds job pays every `refund_payable` balance (from cancellations, a decline and a Phase 2 `refund_due`) once.
  - **Concurrency:** `Promise.all` of two `runJobs` → exactly one release, one refund and one payout per item.
  - The ledger's overall debits equal its credits after the whole scenario.
  - pgTAP: drivers read only their own payouts; privileges on every function.
- [ ] **Steps 2–4:** FAIL → implement → PASS; `pnpm build`.
- [ ] **Step 5: Commit:** `feat: release driver earnings after 2 hours, refunds and payouts`

---

### Task 9: Ratings, reports, disputes and admin moderation

**Files:**
- Create: `supabase/migrations/20261220000009_ratings_reports.sql`, `src/features/reviews/{ratings,reports,disputes}.ts`, `src/features/admin/{users,queue}.ts`, `src/app/rate/[bookingId]/page.tsx`, `src/app/report/page.tsx` (`?booking=` or `?conversation=`), `src/app/admin/{users,users/[id],queue}/page.tsx`.
- Modify:
  - Search results, the trip page and the driver requests list: show rating and trips ("4.8 · 23 trips" or "New"). Redefine `search_trips` / `instance_detail` to return `rating_avg numeric(2,1)` and `trips_count int`.
  - The chat thread and ride page: a "Report" link.
  - The ride page: "Report a problem" within 120 min of the end.
  - The admin nav.
- Tests: `tests/integration/reviews.test.ts`, pgTAP.

**Interfaces — Produces:**

```sql
ratings(id uuid pk, booking_id uuid references bookings on delete restrict, rater_id uuid, ratee_id uuid, stars int check (stars between 1 and 5),
  comment text check (char_length(comment) <= 500), tags text[] default '{}', created_at default now(), unique (booking_id, rater_id)) -- RLS: rater and ratee select
reports(id uuid pk, reporter_id uuid, reported_user_id uuid, booking_id uuid null, conversation_id uuid null,
  reason text check (reason in ('safety','harassment','off_app_payment','no_show','fake_profile','other')), details text check (char_length(details) <= 1000),
  status text default 'open' check (status in ('open','resolved')), resolution text, resolved_by uuid, resolved_at timestamptz, created_at default now()) -- RLS: reporter select own
profile_stats(user_id, rating_avg numeric(2,1), rating_count int, trips_count int)   -- view over ratings and completed bookings (as driver or passenger)
resolve_dispute(p_booking uuid, p_admin uuid, p_outcome text /* 'release'|'refund_seat'|'refund_all' */, p_now timestamptz) returns void
-- refund after release recovers from driver_available (debit driver_available / credit refund_payable)
```

```ts
export const DRIVER_TAGS = ['On time', 'Safe driving', 'Clean car', 'Friendly', 'Late', 'Unsafe driving', 'Rude'] as const;
export const PASSENGER_TAGS = ['On time', 'Polite', 'Late', 'Rude', 'No-show'] as const;
export async function rateBooking(deps, raterId: string, bookingId: string, r: { stars: number; comment?: string; tags: string[] }): Promise<{ ok: true } | { ok: false; message: string }>;
export async function fileReport(deps, reporterId: string, r: { bookingId?: string; conversationId?: string; reason: ReportReason; details?: string }): Promise<{ ok: true } | { ok: false; message: string }>;
export async function reportProblem(deps, passengerId: string, bookingId: string, details: string): Promise<{ ok: true } | { ok: false; message: string }>; // sets disputed_at + creates report
export type QueueItem = { kind: 'report' | 'low_rating' | 'chat_flags' | 'alert' | 'dispute'; id: string; userName: string; summary: string; createdAt: Date };
export async function listQueue(db, now: Date): Promise<QueueItem[]>;   // open items, newest first; alerts first
export async function setUserStatus(deps, adminId: string, userId: string, action: 'warn' | 'pause' | 'remove' | 'reactivate', note: string): Promise<{ ok: boolean }>;
```

- **Rating rules:**
  - Only a participant can rate: the passenger rates the driver, and the driver rates the passenger.
  - Only for bookings in `completed` (or `no_show`, driver side only), within `rating_window_days` of the end.
  - Once per side: "You've already rated this ride."
  - Tags must come from the rater's role list.
  - The comment and details go through `maskMessage` (Phase 2) before storage.
  - Ratings ≤ `low_rating_max` (2) show in the queue.
- **Reports:** the reporter must be a participant of the booking or conversation, and the other party becomes the reported user.
- **Admin actions:** `warn` sends a `warning` notification. `pause` / `remove` set `profiles.status` (and `remove` stops their trips through `anonymise_user`'s trip logic, but keeps the profile name for admins). `reactivate` → active. Every action writes `admin_audit_log`.

- [ ] **Step 1: Failing tests:**
  - The passenger rates the driver 5 with ["On time"] → stats 5.0 · 1 trip shown in `searchTrips` results. Rating twice → message. A driver tag used by a passenger → refused. After 8 days → refused.
  - A 2-star rating appears in `listQueue` as `low_rating`.
  - A report from a non-participant → refused. A report with a phone number in the details is stored masked.
  - `reportProblem` at end + 30 min → `disputed_at` set and `releaseJob` skips it. At end + 3 h → "The problem window has closed — use Report instead."
  - `resolve_dispute('refund_all')` before release → `refund_payable` = seat + fee. After release with `refund_seat` → `driver_available` −seat.
  - Admin `pause` → the user can't book (Task 1 guard) and an audit row exists. A non-admin calling `setUserStatus` → refused.
  - pgTAP: users read ratings where they're rater or ratee; reporters read only their own reports.
- [ ] **Steps 2–4:** FAIL → implement → PASS; `pnpm build`.
- [ ] **Step 5: Commit:** `feat: ratings, reports, ride disputes and admin moderation`

---

### Task 10: Phase 3 end-to-end and README

**Files:** Create `tests/e2e/phase3.spec.ts`. Modify `README.md` (`pnpm jobs:run`, trip-day testing tips, geolocation) and `tests/e2e/local-guard.ts` if needed.

- [ ] **Step 1: Write the e2e** (phones `08000000005` driver "Bisi Lawal" with a verified bank account, `08000000006` passenger "Ada Okafor"; `08000000004` is made admin; Playwright `geolocation` set and the permission granted):
  1. The driver posts a one-off trip departing 20 min from the real Lagos clock, Gbagada Phase 2 → Yaba (Sabo) → Marina (CMS), instant booking.
  2. The passenger books and pays it, then sees the trip-day view with a 4-digit boarding code.
  3. The passenger adds an emergency contact and creates a share link. Opening the link in a fresh, logged-out context shows "Bisi L.", the plate and "Waiting for the driver's location".
  4. The driver opens the run screen, taps Start trip, with geolocation at the Gbagada stop. Location is sent, and the share page shows "Live · near Gbagada Phase 2".
  5. The driver checks in "Arrived at Gbagada Phase 2", enters the passenger's code, and sees "Ada O. boarded".
  6. The driver moves geolocation to Marina, drops off, and the trip ends.
  7. The passenger rates 5 stars with "On time". The driver rates the passenger.
  8. The test calls `runJobs` directly with `now` = real now + 3 h, using the service client from `local-guard`. The driver's `/drive/earnings` then shows the seat price as paid out.
  9. The passenger presses Emergency → "Alert my contacts and SeatShare". The admin's `/admin/alerts` shows the alert, and the admin resolves it.
- [ ] **Step 2:** `pnpm db:reset && pnpm test:e2e --trace off` twice → all Phase 1–3 e2e pass.
- [ ] **Step 3:** Full check: `pnpm lint && pnpm typecheck && pnpm test && pnpm db:test && pnpm build` → green.
- [ ] **Step 4: Commit:** `test: phase 3 trip-day journey end to end`

---

## Later phases (separate plans)

- **Phase 4:** company groups, invites, group-only trips, subsidies, monthly billing, company portal.
- **Phase 5:**
  - Real adapters: Google Maps (map tiles on the driver/passenger/share screens), Paystack (collections, refunds, Transfers with webhook-driven `finish_payout`, the NOT_FOUND→200 and retry-on-failed-verify items), Prembly/Smile ID, Termii SMS, web push with subscriptions.
  - Scheduled `jobs:run` and `trips:generate`; `/dev/pay` gated out of production.
  - Admin settings UI for `pricing_settings` / `policy_settings`.
  - In-app credit wallet (refund to credit), metrics per corridor, deploy.
