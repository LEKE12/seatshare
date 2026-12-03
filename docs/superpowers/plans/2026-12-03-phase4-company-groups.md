# Phase 4: Company Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Companies get private ride groups for their staff:
- Platform admin sets companies up.
- Staff join by work email or invite code.
- Group-only trips carry no booking fee.
- The company can subsidise staff rides, paid by monthly invoice or from a prepaid balance.
- Company admins get a portal: staff, invites, usage, rides, invoices and CSV export.

**Architecture:** New `companies` feature (schema, guards, joining), plus changes to trips/search (visibility) and booking (fee 0, subsidy). **The subsidy is charged when the booking's earnings are released, not at payment**:
- **At booking:** the passenger pays `seat − subsidy` (+ fee for public rides). `driver_payable` holds only what the passenger paid. Every Phase 3 refund, cancel, decline and expiry path stays unchanged.
- **At release** (`release_booking`): the company's share moves from a company ledger account into `driver_available`, so the driver ends with the full seat price.
- **Reservation:** subsidy is reserved per booking (`bookings.subsidy_kobo`) so caps and prepaid balances are checked when booking.
- **Billing:** a monthly job issues invoices.
- **Email:** sent through a new `Mailer` interface with a fake that writes to `fake_outbox`.

**Tech Stack:** Next.js 16 App Router (`src/proxy.ts`), React 19, TypeScript, Tailwind, Zod v4, Supabase (Postgres + RLS), Vitest, pgTAP, Playwright. pnpm.

**Spec:** `docs/superpowers/specs/2026-12-01-lagos-rideshare-design.md` (§2, §3 revenue, §8.3 visibility, §8.4–8.6 pricing/money, §8.11 company groups, §8.12 admin companies). Phase 3 decisions: `docs/superpowers/plans/2026-12-04-phase3-decisions.md`.

## Global Constraints

### Patterns
- **Latest code:** build on master as of Phases 1–3. Read `node_modules/next/dist/docs/` before Next.js code (AGENTS.md).
- **Writes:** only through server actions / jobs using the service-role client after guards. Clients get select-only RLS. `requireActive()` / `requireActiveOrPaused()` / `requireAdmin()` from `src/lib/auth/guards.ts` as in Phase 3.
- **SQL functions:** `security definer`, `set search_path = ''`, revoked from `public, anon, authenticated`, granted to `service_role`, each with a pgTAP privilege assert in `supabase/tests/phase4_test.sql`.
- **Redefinitions:** redefine an existing SQL function from its **latest** body (grep the newest migration that defines it), changing only what the task says. Keep the live-seat rule, row locks, grants and the balanced-ledger assert.
- **Migrations:** new files from `20261230000001_…`. Never edit applied migrations.
- **Money:** integer kobo, double-entry `ledger_entries`. Every transaction balances. `payment_id` stays required for `paystack_cash` rows unless the row carries `payout_id` or the new `company_payment_id`.
- **Time:** tests inject `now` and never use the real clock. Lagos time is UTC+1 with no DST (`src/lib/time/lagos.ts`).
- **External services** go behind interfaces with fakes. New: `Mailer` (fake writes `fake_outbox` channel `'email'`). Payments reuse `PaymentProvider` (fake checkout `/dev/pay/<reference>`).
- **URLs:** messages in URLs are fixed codes (Phase 2 `messages.ts` pattern), never free text.
- **Commits:** `git -c user.name=Claude -c user.email=noreply@anthropic.com commit`, ending with the session's two trailer lines.

### Values (Claude's call unless the spec is cited)
- **Booking fee:** group-trip bookings by members ₦0 (spec §8.4). Public bookings are unchanged (₦100 per seat).
- **Visibility:** `'public' | 'group' | 'both'` (spec §8.3). Only a member of the trip's company may post `group`/`both`. Non-members never see `group` trips. Members of the trip's company see `group` and `both`.
- **Subsidy kinds:** `'none' | 'fixed' | 'percent' | 'full'` (spec §8.11).
  - **Formula:** fixed `min(amount, seat)`; percent `floor(seat × pct / 100)`; full `seat`.
  - **Optional limits:** `monthly_cap_kobo` per staff member per Lagos calendar month of departure; `allowed_days` (ISO weekday 1–7 of departure); `allowed_place_ids` (subsidy only when both pickup and drop-off stops are in the list).
- **Where subsidy applies:** only to bookings on `group`/`both` trips of the passenger's own company. Public trips follow public rules (spec §8.11).
- **One company per user**, with roles `'staff' | 'admin'`.
- **Invite codes:** 8 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`.
- **Work-email codes:** 6 digits, valid 15 min, max 5 wrong tries per code.
- **Invite links:** token of 32 random bytes in base64url (43 chars), valid 14 days, single use.
- **Billing modes:** `'invoice' | 'prepaid'`.
  - **Invoices:** for the previous Lagos calendar month, issued by the `invoicesJob` on or after the 1st; due 14 days after issue.
  - **Low-balance warning:** to company admins when prepaid available < ₦10,000 (1,000,000 kobo), at most once per 24 h.
- **Payments:** prepaid top-up minimum ₦10,000. Invoice payment is the full amount due.

### UI (added after the UI refresh, which landed on master before Phase 4)
- Every new or changed page uses the shared kit in `src/components/ui` (Button, Card, Chip, fieldClass/labelClass, Avatar, RouteLine, EmptyState, PageHeader) and the theme tokens. No raw hex, no new npm dependencies. Follow the look of `src/app/bookings` and `src/app/drive`; phone-first `max-w-md` column, admin pages `max-w-3xl`, no sideways scroll at 360 px.
- Red (`danger`) only for destructive actions and emergencies. Company/group badges use the `brand` Chip tone; subsidy amounts use the `accent` tone.
- Navigation: `/company/*` and `/join*` map to the Profile tab in `activeTab` (`src/components/shell/nav-model.ts`, update its unit test). Members get a "Company" link row on `/profile`; `/admin/companies` joins the admin chip menu in `src/app/admin/layout.tsx`.
- Accessible names used by existing e2e specs stay identical; new controls must not reuse the bottom-nav names (Find, Offer, My trips, Messages, Profile) or "Account"/"Log in".
- Bus saving with a subsidy: the "Save ₦X vs bus" figure compares the bus fare with what the passenger actually pays. Call `busSavingKobo(segmentM, seatPriceKobo − subsidyKobo, bookingFeeKobo, settings)` (fee ₦0 on member group bookings). A fully subsidised ride shows the saving too.
- Each task that adds or changes pages takes 375×780 screenshots with `node scripts/ui-screens.mjs` after `pnpm db:reset && pnpm demo:seed`, saves them to the report directory (not the repo) and looks at them. Task 8 adds the new screens to `design/screens/` and extends `tests/e2e/ui.spec.ts`'s overflow list with `/company`, `/company/billing` and `/join`.

## Review Focus

1. **Prepaid runs out mid-booking.** In a week booking where the prepaid balance covers only some days, subsidy applies day by day in date order until the available balance is used. Remaining days are full price. The quote says so, e.g. "Company covers 3 of 5 days". → Task 4 test.
2. **Two staff booking at the same moment.** Neither may over-commit the prepaid balance or a staff member's monthly cap. `create_booking_hold` locks the company row. → Task 4 concurrency test.
3. **A fully subsidised booking (₦0 to pay)** never goes to the payment provider. It confirms directly, or becomes `requested` on approve-mode trips. Its decline or expiry posts no refund. → Task 4 tests.
4. **A staff member removed while holding subsidised bookings.** Already-confirmed bookings keep their subsidy, which is released as normal. New bookings get no subsidy, and group trips disappear from their search. → Task 2 and Task 3 tests.
5. **A non-member opens a group-only trip by URL.** They get "This ride isn't available.", and booking is refused in SQL too. → Task 3 test.

---

### Task 1: Companies, membership schema, mailer, platform-admin setup

**Files:**
- Create:
  - `supabase/migrations/20261230000001_companies.sql`
  - `src/features/companies/{types,queries,guards,admin-actions}.ts`
  - `src/features/notify/{mailer,fake-mailer,get-mailer}.ts`
  - `src/app/admin/companies/page.tsx`, `src/app/admin/companies/[id]/page.tsx`
  - `supabase/tests/phase4_test.sql`
  - `tests/integration/companies-admin.test.ts`
- Modify: admin nav (`src/app/admin/layout.tsx`); `fake_outbox.channel` check adds `'email'` and column `to_email text`.

**Interfaces — Produces:**

```sql
companies(id uuid pk, name text not null, email_domains text[] not null default '{}',   -- lower-case, no '@'
  invite_code text unique, invite_code_enabled boolean not null default true,
  billing_mode text not null check (billing_mode in ('invoice','prepaid')),
  monthly_fee_kobo bigint not null check (monthly_fee_kobo >= 0),
  status text not null default 'active' check (status in ('active','suspended')),
  low_balance_warned_at timestamptz, created_at timestamptz default now())
company_members(company_id uuid references companies on delete restrict, user_id uuid references profiles on delete restrict,
  role text not null check (role in ('staff','admin')), status text not null default 'active' check (status in ('active','removed')),
  joined_via text not null check (joined_via in ('admin','email','code','invite')), joined_at timestamptz default now(), removed_at timestamptz,
  primary key (company_id, user_id))
-- unique index: one active membership per user (user_id) where status = 'active'
company_subsidy_rules(company_id uuid pk references companies, kind text check (kind in ('none','fixed','percent','full')),
  amount_kobo bigint, percent int check (percent between 1 and 100), monthly_cap_kobo bigint,
  allowed_days int[], allowed_place_ids text[], updated_at timestamptz)
-- RLS: members select their own company row and rule; members select their own membership; company admins select all members of their company;
--      platform admins (is_admin()) select all.
admin_create_company(p_admin uuid, p_name text, p_domains text[], p_billing_mode text, p_fee bigint, p_now timestamptz) returns uuid  -- audit log
admin_set_company_admin(p_admin uuid, p_company uuid, p_user uuid, p_now timestamptz) returns void   -- adds/promotes member role admin; refuses a user active in another company
admin_set_subsidy_rule(p_admin uuid, p_company uuid, p_rule jsonb, p_now timestamptz) returns void
```

```ts
// types.ts
export type SubsidyRule = { kind: 'none' | 'fixed' | 'percent' | 'full'; amountKobo: number | null; percent: number | null;
  monthlyCapKobo: number | null; allowedDays: number[] | null; allowedPlaceIds: string[] | null };
export type Membership = { companyId: string; companyName: string; role: 'staff' | 'admin' };
// queries.ts
export async function getMembership(db: SupabaseClient, userId: string): Promise<Membership | null>; // active membership of an active company
// guards.ts
export async function requireCompanyAdmin(): Promise<{ userId: string; companyId: string }>; // requireActive + active admin membership, else redirect('/profile?e=…')
// mailer.ts
export interface Mailer { send(to: string, subject: string, text: string): Promise<void> }
export function getMailer(db: SupabaseClient): Mailer; // MAILER=fake (default) → FakeMailer writes fake_outbox(channel 'email', to_email, body = subject + '\n\n' + text)
```

- [ ] **Step 1: Failing tests:**
  - An active platform admin creates "Acme Ltd" with domains `['acme.ng']`, invoice mode, fee 5,000,000 kobo. Expect a company row, an `invite_code` of 8 characters from the allowed alphabet, a `'none'` subsidy rule and an `admin_audit_log` row.
  - A non-admin, or a paused admin, calling any `admin_*` function → raises.
  - `admin_set_company_admin` makes Ada an admin. A user already active in another company → `IN_OTHER_COMPANY`.
  - `admin_set_subsidy_rule` with `{kind:'percent', percent: 150}` → raises. With `{kind:'fixed', amount_kobo: 30000, monthly_cap_kobo: 400000}` → stored.
  - `FakeMailer.send` → one `fake_outbox` row with channel `'email'`.
  - pgTAP checks:
    - Privileges on the three functions.
    - A staff member reads their own company but not another's.
    - Staff can't read other members' rows. A company admin can.
- [ ] **Step 2: Run → FAIL** (`pnpm vitest run tests/integration/companies-admin.test.ts`, `pnpm db:test`).
- [ ] **Step 3: Implement** the migration and TS.
  - Admin pages:
    - `/admin/companies`: list, plus a create form with name, domains (comma-separated), billing mode and monthly fee in ₦.
    - `/admin/companies/[id]`: details, members, "Make company admin" by phone (use `normalizeNigerianPhone`), and a subsidy rule form.
  - Domains are stored lower-case, without a leading `@`.
- [ ] **Step 4: Run → PASS**, then `pnpm lint && pnpm typecheck && pnpm build`.
- [ ] **Step 5: Commit:** `feat: companies, membership and platform-admin company setup`

---

### Task 2: Joining a company and the staff part of the company portal

**Files:**
- Create:
  - `supabase/migrations/20261230000002_joining.sql`
  - `src/features/companies/{join,invites,members}.ts`
  - `src/app/join/page.tsx` (code or work email), `src/app/join/[token]/page.tsx`
  - `src/app/company/{layout,page,staff/page,invites/page}.tsx`
  - `tests/integration/companies-join.test.ts`
- Modify: `/profile` (a "Company: Acme Ltd" line, or a "Join your company" link); `set_user_status` and `anonymise_user` (removing or anonymising a user also ends their memberships: status `'removed'`, `removed_at`).

**Interfaces — Produces:**

```sql
company_email_codes(id uuid pk, user_id uuid, company_id uuid, email text, code_hash text, expires_at timestamptz,
  wrong_tries int default 0, used_at timestamptz)                  -- service only
company_invites(token_hash text pk, company_id uuid, email text, invited_by uuid, created_at, expires_at, accepted_by uuid, accepted_at) -- RLS: company admins of that company select
join_with_code(p_user uuid, p_code text, p_now timestamptz) returns uuid                         -- company id; errors BAD_CODE, IN_COMPANY, NOT_VERIFIED
start_email_join(p_user uuid, p_email text, p_code_hash text, p_now timestamptz) returns uuid    -- errors DOMAIN_NOT_FOUND, IN_COMPANY, NOT_VERIFIED
finish_email_join(p_user uuid, p_code_hash text, p_now timestamptz) returns uuid                -- errors WRONG_CODE, EXPIRED, TOO_MANY
create_invite(p_admin uuid, p_email text, p_token_hash text, p_now timestamptz) returns void      -- caller must be an active company admin
accept_invite(p_user uuid, p_token_hash text, p_now timestamptz) returns uuid                    -- errors INVITE_INVALID, IN_COMPANY, NOT_VERIFIED
remove_member(p_admin uuid, p_user uuid, p_now timestamptz) returns void                         -- company admin; not self; not another admin
leave_company(p_user uuid, p_now timestamptz) returns void
```

```ts
export async function joinWithCode(deps, userId: string, code: string): Promise<{ ok: true; companyName: string } | { ok: false; message: string }>;
export async function startEmailJoin(deps: { db; mailer; now? }, userId: string, email: string): Promise<{ ok: true } | { ok: false; message: string }>;
export async function finishEmailJoin(deps, userId: string, code: string): Promise<{ ok: true; companyName: string } | { ok: false; message: string }>;
export async function inviteStaff(deps, adminId: string, emails: string[]): Promise<{ ok: true; sent: number } | { ok: false; message: string }>;
export async function acceptInvite(deps, userId: string, token: string): Promise<{ ok: true; companyName: string } | { ok: false; message: string }>;
export async function listStaff(db, companyId: string): Promise<Array<{ userId: string; name: string; role: 'staff' | 'admin'; joinedAt: Date; status: 'active' | 'removed' }>>;
```

- **Codes and tokens:** stored as SHA-256 hashes only. Email codes are generated with `crypto.randomInt`.
- **Messages:**
  - "That invite code isn't valid."
  - "We don't have a company for that email domain."
  - "That code is wrong." / "That code has expired. Ask for a new one." / "Too many wrong codes. Ask for a new one."
  - "You're already in a company."
  - "Finish verifying your identity first." (`profiles.verification_status` must be `'verified'`; spec: "staff still complete full personal verification")
  - "This invite link isn't valid any more."
- **Emails:**
  - Join code: subject "Your SeatShare company code", text "Your code is 123456. It expires in 15 minutes."
  - Invite: subject "Join Acme Ltd on SeatShare", text "Ada O. invited you to Acme Ltd's ride group: <APP_URL>/join/<token>".
- **Portal:** `/company` is only for company admins (`requireCompanyAdmin`) and shows:
  - **Staff:** list with Remove.
  - **Invites:** a textarea of emails, one per line, max 50, sent with Send. Pending and accepted invites are listed.
  - **Invite code:** with "New code" (rotates it) and an "Off/On" toggle.

- [ ] **Step 1: Failing tests:**
  - A verified user joins with the company invite code → active staff, `joined_via 'code'`.
  - A disabled code → BAD_CODE message.
  - An unverified user → "Finish verifying…".
  - Email join:
    - `ada@ACME.ng` → an email lands in `fake_outbox`.
    - The right code → member, `joined_via 'email'`.
    - A wrong code 5 times → the 6th, even if right, is "Too many…".
    - At +16 min → expired.
    - A domain with no company → message.
  - An admin invites `bisi@gmail.com` → 1 email. Accepting the token → member, `joined_via 'invite'`. Accepting again → invalid. After 15 days → invalid.
  - A user in company A can't join company B.
  - `remove_member`:
    - Self → refused. Another admin → refused. Staff → status `'removed'`.
    - The removed user's `getMembership` returns null, and they can rejoin later with a code.
  - Platform admin removes a user (`set_user_status` remove) → their membership is removed.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement.** Keep `/join` simple: one form for the code, one form for the work email, then the 6-digit step.
- [ ] **Step 4: Run → PASS**, then the full gate.
- [ ] **Step 5: Commit:** `feat: join a company by code, work email or invite; company staff portal`

---

### Task 3: Group trips — visibility, search, no booking fee

**Files:**
- Create: `supabase/migrations/20261230000003_group_trips.sql`, `tests/integration/group-trips.test.ts`.
- Modify:
  - `post_trip` (payload `visibility`, `company_id`).
  - `src/features/trips/post-trip.ts` and the post-trip form: a "Who can book" choice — "Everyone" / "Acme Ltd staff only" / "Both", shown only to company members.
  - `search_trips` / `instance_detail` (add parameter `p_viewer uuid`, return `visibility text`, `company_name text`).
  - `src/features/search/*` (pass the viewer; a "Company trips only" filter for members).
  - Trip page and result card: badge "Acme Ltd staff".
  - `quote.ts` and `create_booking_hold`: fee 0 for a member booking a group/both trip of their company; refuse non-members on `group` trips.

**Interfaces — Produces:**

```sql
-- trips: + visibility text not null default 'public' check (visibility in ('public','group','both')), + company_id uuid references companies
--        check ((visibility = 'public') = (company_id is null))
-- search_trips(..., p_viewer uuid, p_company_only boolean default false) — non-members of the trip's company never get visibility='group' rows
-- instance_detail(p_instance uuid, p_viewer uuid, ...) — returns no row for a group trip the viewer can't see
-- create_booking_hold: raise NOT_AVAILABLE for a group trip and a non-member passenger; per-item booking_fee_kobo must be 0 when the passenger
--                      is an active member of the trip's company and visibility in ('group','both'), else the public fee
```

```ts
// src/features/booking/quote.ts additions
export type FeeContext = { memberOfTripCompany: boolean; visibility: 'public' | 'group' | 'both' };
export function bookingFeeFor(publicFeeKobo: number, ctx: FeeContext): number; // 0 when member && visibility != 'public'
```

- [ ] **Step 1: Failing tests:**
  - `bookingFeeFor` unit cases: member + group → 0; member + both → 0; non-member + both → public fee; anyone + public → public fee.
  - Bisi (an Acme member) posts a `group` trip → stored with `company_id`. A non-member posting `group` → "Only company members can post company trips."
  - Search for an Acme staff member → the group trip appears with `company_name 'Acme Ltd'`. For a non-member → absent. `both` → present for everyone.
  - A non-member opening the instance URL → "This ride isn't available.". `create_booking_hold` by a non-member → NOT_AVAILABLE.
  - An Acme member's quote and hold on a group trip → `booking_fee_kobo = 0`, payment amount = seat.
  - A removed member searching → group trip absent. Their confirmed booking is still confirmed and still visible in `/bookings`.
  - pgTAP: the `trips_select` RLS policy hides group trips from non-members (add the membership condition to the existing policy, keeping the active-driver rule).
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement.** The strike ordering, live-seat rule, women-only and departed rules all stay. All existing TS callers pass the viewer, or `null` for anon.
- [ ] **Step 4: Run → PASS**, then the full gate (the Phase 2/3 e2e must still pass).
- [ ] **Step 5: Commit:** `feat: company group trips with member-only visibility and no booking fee`

---

### Task 4: Subsidy at booking — rules, caps, prepaid reservation, ₦0 bookings

**Files:**
- Create: `supabase/migrations/20261230000004_subsidy_booking.sql`, `src/features/companies/subsidy.ts`, `tests/unit/subsidy.test.ts`, `tests/integration/subsidy-booking.test.ts`.
- Modify:
  - `quote.ts`: per-line `subsidyKobo` and `payKobo`, plus a quote note.
  - `create_booking_hold`: items carry `subsidy_kobo`. Lock the company row. Re-check the rule, cap and prepaid availability in SQL. Store `bookings.subsidy_kobo` and `bookings.company_id`. Payment amount = Σ(seat − subsidy + fee).
  - `confirm_payment`: credit `driver_payable` = seat − subsidy instead of seat.
  - `start-booking.ts`: a ₦0 total goes to `confirm_free_booking` instead of the provider.
  - Checkout page: "Acme Ltd covers ₦X" line.

**Interfaces — Produces:**

```ts
// subsidy.ts (pure)
export function subsidyFor(rule: SubsidyRule, seatKobo: number, ctx: { isoWeekday: number; pickupPlaceId: string; dropoffPlaceId: string }): number;
export type SubsidyPlanLine = { instanceId: string; month: string /* 'YYYY-MM' Lagos */; wantKobo: number };
export function allocateSubsidy(lines: SubsidyPlanLine[], usedThisMonthKobo: Record<string, number>, monthlyCapKobo: number | null,
  prepaidAvailableKobo: number | null /* null = invoice mode */): number[];   // per line, in date order, never above cap or prepaid
```

```sql
-- bookings: + subsidy_kobo bigint not null default 0 check (subsidy_kobo >= 0 and subsidy_kobo <= seat_price_kobo), + company_id uuid references companies
-- payments.amount_kobo check relaxed to >= 0; payments.provider 'none' allowed for ₦0 payments
company_subsidy_used(p_company uuid, p_user uuid, p_month text) returns bigint    -- Σ subsidy_kobo of the user's bookings (not declined/expired/payment_failed/
                                                                                  --   cancelled_by_driver/refund_due) departing in that Lagos month
company_prepaid_available(p_company uuid) returns bigint                          -- company_prepaid balance − Σ subsidy_kobo of unreleased live/completed/no_show bookings
confirm_free_booking(p_payment uuid, p_now timestamptz) returns text              -- 'confirmed' | 'requested' (approve-mode) — same status/boarding-code/request-expiry
                                                                                  -- rules as confirm_payment; no paystack_cash / driver_payable entries
```

- **Prepaid company:** subsidy only while `company_prepaid_available` covers it. Otherwise that line gets 0 and the quote note is "Your company's ride balance is used up — you pay the full price for these days." (spec §8.11: staff are told).
- **Invoice company:** no balance check.
- **Quote note when some days are covered:** "Acme Ltd covers ₦X on N of M days."

- [ ] **Step 1: Failing unit tests (`subsidyFor`, `allocateSubsidy`):**
  - fixed 30000 on seat 65000 → 30000; fixed 80000 on 65000 → 65000; percent 50 → 32500; full → 65000; none → 0.
  - `allowedDays [1..5]` on a Saturday → 0. `allowedPlaceIds` missing the drop-off → 0.
  - Cap 100000 with 80000 used and two lines of 30000 → [20000, 0].
  - Prepaid 50000 with lines [30000, 30000, 30000] → [30000, 20000, 0].
  - A week spanning two months → each line counted against its own month.
- [ ] **Step 2: Failing integration tests:**
  - Acme percent-50 invoice company; Ada books a group trip, seat 65000:
    - payment 32500, fee 0, `subsidy_kobo` 32500;
    - after confirm, the booking's `driver_payable` balance = 32500;
    - the ledger balances.
  - Prepaid company with 0 balance → no subsidy, quote note shown, payment = seat.
  - Full subsidy:
    - amount 0, no provider call, booking confirmed with a boarding code.
    - On an approve-mode trip → `requested`. The driver declines → `declined`, no ledger rows, nothing in `refund_payable`.
  - Concurrency: two staff each book a 30000 subsidy against a prepaid balance of 40000 via `Promise.all` holds → total reserved ≤ 40000 (one gets 30000, the other 10000 or 0).
  - Passenger cancels a subsidised booking (half tier) → refund = half of what they paid (from `driver_payable`). The ledger balances. `subsidy_kobo` stays on the row (used at release, Task 5).
  - The Phase 2/3 public booking tests stay green.
- [ ] **Step 3: Run → FAIL.**
- [ ] **Step 4: Implement.** Redefine `create_booking_hold` and `confirm_payment` from their latest bodies (`20261220000006_request_cutoff.sql`, or newer if grep finds one).
- [ ] **Step 5: Run → PASS**, then the full gate including e2e.
- [ ] **Step 6: Commit:** `feat: company subsidy at booking with caps, prepaid reservation and free bookings`

---

### Task 5: Subsidy at release, dispute refunds, company ledger accounts

**Files:**
- Create: `supabase/migrations/20261230000005_subsidy_release.sql`, `tests/integration/subsidy-release.test.ts`.
- Modify: `release_booking` (latest body in `20261220000015_final_fixes.sql`), `resolve_dispute` (latest in `20261220000014_admin_fixes.sql`), `ledger_totals` / `/admin/money` (new accounts shown), driver earnings "pending" (include the reserved subsidy so drivers see the full seat price; spec: drivers are not told a ride was subsidised).

**Interfaces — Produces:**

```sql
-- ledger_entries: + company_id uuid references companies, + company_payment_id uuid (Task 6 table; add the column here, FK in Task 6)
-- accounts: + 'company_prepaid' (liability: money a company paid in advance), + 'company_receivable' (asset: money a company owes)
-- check: company_prepaid / company_receivable rows require company_id
-- release_booking: after moving the driver_payable balance, if subsidy_kobo > 0 post the company share:
--   completed / no_show            → share = subsidy_kobo
--   cancelled_by_passenger (kept)  → share = floor(subsidy_kobo × kept_kobo / (seat_price_kobo − subsidy_kobo)), or subsidy_kobo when the passenger paid 0
--   prepaid: debit company_prepaid (company_id), credit driver_available (driver_id); any shortfall below 0 goes to company_receivable instead
--   invoice: debit company_receivable (company_id), credit driver_available
--   bookings: + subsidy_released_kobo bigint not null default 0
-- resolve_dispute after release: refund_seat/refund_all debit driver_available by the full seat; credit refund_payable with the passenger-paid part
--   and credit the company account (company_prepaid or company_receivable) with subsidy_released_kobo; refund_all also refunds the fee as today
```

- [ ] **Step 1: Failing tests:**
  - Completed subsidised booking (seat 65000, subsidy 32500, invoice mode) → after release, `driver_available` +65000, `company_receivable` +32500 for Acme, and the ledger balances.
  - Prepaid mode with balance 100000 → `company_prepaid` balance 67500 after release.
  - no_show → full share. A half-cancel where the passenger paid 32500, refund 16250, kept 16250 → company share 16250, and the driver gets 32500 total.
  - A ₦0 (full) booking completed → driver +65000, all from the company.
  - A cancelled_by_driver booking → no company share (it never releases).
  - Dispute `refund_seat` after release → driver −65000, passenger `refund_payable` +32500, company account credited 32500.
  - `ledger_totals` shows the new accounts. Debits = credits after the whole scenario.
  - The earnings page "pending" for the subsidised booking shows 65000.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run → PASS**, then the full gate.
- [ ] **Step 5: Commit:** `feat: company pays its subsidy share when earnings are released`

---

### Task 6: Billing — top-ups, monthly invoices, paying invoices

**Files:**
- Create:
  - `supabase/migrations/20261230000006_billing.sql`
  - `src/features/companies/billing.ts`
  - `src/features/jobs/invoices.ts` (appended to `JOBS`)
  - `src/app/company/billing/page.tsx`
  - `tests/integration/billing.test.ts`
- Modify:
  - Payment webhook / `confirmPayment` routing: references prefixed `cp_` go to `confirm_company_payment`.
  - `/dev/pay/[reference]` (works for `cp_` references).
  - `/admin/companies/[id]` (billing panel: balance, invoices, "Mark paid" with a note).

**Interfaces — Produces:**

```sql
company_payments(id uuid pk, company_id uuid references companies on delete restrict, reference text unique, kind text check (kind in ('topup','invoice')),
  invoice_id uuid null, amount_kobo bigint check (amount_kobo > 0), status text check (status in ('initialized','success','failed')),
  paid_at timestamptz, created_at)                                   -- RLS: company admins of that company, platform admins
company_invoices(id uuid pk, company_id uuid, month text /* 'YYYY-MM' */, fee_kobo bigint, subsidy_kobo bigint, total_kobo bigint,
  paid_from_prepaid_kobo bigint, amount_due_kobo bigint, status text check (status in ('open','paid','void')), issued_at, due_at, paid_at,
  unique (company_id, month))                                        -- RLS as above
start_company_payment(p_admin uuid, p_kind text, p_amount bigint, p_invoice uuid, p_reference text, p_now timestamptz) returns uuid
confirm_company_payment(p_reference text, p_paid bigint, p_now timestamptz) returns text
  -- topup: debit paystack_cash (company_payment_id) / credit company_prepaid
  -- invoice: debit paystack_cash / credit company_receivable; invoice 'paid'
issue_invoice(p_company uuid, p_month text, p_now timestamptz) returns uuid
  -- idempotent per (company, month)
  -- fee: invoice mode → debit company_receivable / credit platform_fees
  --      prepaid → debit company_prepaid up to its balance, remainder to company_receivable
  -- subsidy_kobo = Σ subsidy_released_kobo of bookings released in that month (informational: already posted at release)
  -- amount_due = company_receivable balance at issue
admin_mark_invoice_paid(p_admin uuid, p_invoice uuid, p_note text, p_now timestamptz) returns void  -- debit paystack_cash (company_payment row kind 'invoice', provider 'manual') / credit company_receivable; audit
```

```ts
export async function startTopUp(deps, adminId: string, amountKobo: number): Promise<{ ok: true; checkoutUrl: string } | { ok: false; message: string }>;
export async function startInvoicePayment(deps, adminId: string, invoiceId: string): Promise<{ ok: true; checkoutUrl: string } | { ok: false; message: string }>;
export const invoicesJob: Job;   // on/after the 1st (Lagos), issue last month's invoice for every active company; notify company admins "Your SeatShare invoice for November 2026 is ready"
export const lowBalanceJob: Job; // prepaid companies with available < 1,000,000 kobo, not warned in 24 h → notify admins "Your company ride balance is low (₦X left)"
```

- **Messages:** "Top up at least ₦10,000." / "This invoice is already paid."

- [ ] **Step 1: Failing tests:**
  - A top-up of ₦50,000 through the fake checkout → `company_prepaid` +5,000,000, and `company_prepaid_available` reflects it.
  - A top-up below the minimum → message.
  - `invoicesJob` on 2026-12-01 for an invoice company with ₦50,000 fee and ₦3,250 released subsidy in November:
    - the invoice for '2026-11' has total 5,325,000 and amount due 5,325,000;
    - running it again → no new invoice;
    - company admins get a notification.
  - Prepaid company with a balance of ₦20,000 and a fee of ₦50,000 → `paid_from_prepaid` 2,000,000 and amount due 3,000,000.
  - Paying the invoice through the fake checkout → invoice `paid`, `company_receivable` back to 0.
  - Admin "Mark paid" → paid, with an audit row.
  - `lowBalanceJob` warns once and not again within 24 h.
  - The ledger balances throughout.
  - pgTAP: staff can't read company payments or invoices. Company admins can read their own company's only.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement.** Relax the `paystack_cash` check to accept `company_payment_id`.
- [ ] **Step 4: Run → PASS**, then the full gate.
- [ ] **Step 5: Commit:** `feat: company top-ups, monthly invoices and invoice payment`

---

### Task 7: Company portal — usage, rides by staff, invoices, CSV

**Files:**
- Create:
  - `src/features/companies/reports.ts`
  - `src/app/company/{rides,usage}/page.tsx`
  - `src/app/company/export/route.ts` (CSV)
  - `tests/integration/company-reports.test.ts`
- Modify: `/company` home (summary cards: staff count; this month's rides, subsidy and fee; balance or amount due).

**Interfaces — Produces:**

```ts
export type CompanyRide = { bookingId: string; staffName: string; date: Date; route: string; seatKobo: number; subsidyKobo: number;
  staffPaidKobo: number; status: string };
export async function listCompanyRides(db, companyId: string, month: string /* 'YYYY-MM' */): Promise<CompanyRide[]>; // bookings with company_id, by departure month
export async function subsidyUsageByStaff(db, companyId: string, month: string): Promise<Array<{ staffName: string; rides: number; subsidyKobo: number; capKobo: number | null }>>;
export function ridesCsv(rows: CompanyRide[]): string;   // header: date,staff,route,status,seat_naira,company_paid_naira,staff_paid_naira
```

- **Privacy:** the CSV and pages show staff names as "First Last" (company admins know their staff), but never phone numbers, pickup times beyond the date, or any other user's data. The export route uses `requireCompanyAdmin` and returns 403 otherwise.

- [ ] **Step 1: Failing tests:**
  - With 3 Acme rides in November across 2 staff:
    - `listCompanyRides` returns 3, newest first;
    - `subsidyUsageByStaff` sums per person and shows the cap;
    - the `ridesCsv` header row matches exactly and amounts are in naira with 2 decimals;
    - a ride on a public trip (no `company_id`) is excluded.
  - Export route: a non-admin gets 403; a company admin gets `text/csv` with `Content-Disposition: attachment; filename="seatshare-acme-ltd-2026-11.csv"`.
  - A cell containing `=`, `+`, `-` or `@` at the start is prefixed with `'` (CSV injection).
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement.** All money totals come from SQL aggregates, not row-limited client reads (Phase 3 lesson).
- [ ] **Step 4: Run → PASS**, then the full gate.
- [ ] **Step 5: Commit:** `feat: company portal usage, rides and CSV export`

---

### Task 8: Phase 4 end-to-end, demo data and README

**Files:** Create `tests/e2e/phase4.spec.ts`. Modify `scripts/demo-seed.ts` (add "Acme Ltd" with domain `acme.ng`, prepaid ₦100,000, percent-50 subsidy, Tola as platform admin, Chidi as company admin, Ada as staff, and a group trip by Chidi), `README.md`.

- [ ] **Step 1: Write the e2e.** Phones `08000000004`–`06` as in Phase 3 (seed via the service client):
  1. The platform admin creates "Acme Ltd" (prepaid, ₦50,000 fee, domain `acme.ng`), sets a percent-50 subsidy and makes the driver the company admin.
  2. The company admin tops up ₦100,000 via the fake checkout. `/company/billing` shows the balance.
  3. The passenger joins with work email `ada@acme.ng`. The code is read from `fake_outbox` via the service client.
  4. The driver posts a group-only trip. The passenger finds it with "Company trips only". The checkout shows "Acme Ltd covers ₦X" and no booking fee. The passenger pays the rest.
  5. A logged-out context searching the same route does not see the trip.
  6. The trip runs (start → board → drop-off) as in Phase 3.
  7. `runJobs` at +3 h → the driver's earnings show the full seat price. `/company/rides` lists the ride. The CSV downloads with one row.
- [ ] **Step 2:** Run `pnpm db:reset && pnpm test:e2e --trace off` twice. All Phase 1–4 e2e must pass.
- [ ] **Step 3:** `pnpm db:reset && pnpm demo:seed` works, and the README documents company demo logins and the `/company` and `/join` pages.
- [ ] **Step 4:** Full check: `pnpm lint && pnpm typecheck && pnpm test && pnpm db:test && pnpm build` → green.
- [ ] **Step 5: Commit:** `test: phase 4 company groups end to end; demo company`

---

## Later (Phase 5, unchanged)

- **Real providers:** Paystack (including company top-ups and invoice payments, the verify-by-reference must-do), Termii SMS, an email provider for `Mailer`, Google Maps, web push.
- **Operations:** scheduled jobs, the admin settings UI, the credit wallet, corridor metrics, and deploy.
- **Carry-overs:** the Phase 3 must-do list in `2026-12-04-phase3-decisions.md`.
