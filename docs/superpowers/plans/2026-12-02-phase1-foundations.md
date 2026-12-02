# SeatShare Phase 1 — Foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People can sign up with their phone, verify identity (NIN + selfie), apply to be a driver (licence, own vehicle, documents, payout bank account), and the owner's team can approve or reject drivers in an admin queue.

**Architecture:** One Next.js (App Router) web app, mobile-first, with Supabase (Postgres, Auth, Storage) as backend. All writes to verification-related data go through server actions using the service-role client after checking the session; row-level security stops clients reading other people's data. External services (identity checks, bank account lookup) sit behind small interfaces with fake implementations used in development and tests; real adapters come in Phase 5.

**Tech Stack:** Next.js (latest, App Router, TypeScript strict), Tailwind CSS, pnpm, Supabase CLI (local stack in Docker), `@supabase/supabase-js` v2 + `@supabase/ssr`, Zod, Vitest, pgTAP (`supabase test db`), Playwright (Chromium pre-installed; do not run `playwright install`).

**Spec:** `docs/superpowers/specs/2026-12-01-lagos-rideshare-design.md` — this plan implements §8.1, §8.2, the admin verification queue part of §8.12, and the data-protection constraint in §5.

## Global Constraints

- Project root: `/home/user/lagos-rideshare`. Product placeholder name in UI copy: **SeatShare**.
- Local Supabase images must come from Docker Hub: export `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io` before any `supabase` command (public.ecr.aws is blocked here). Start Docker with `dockerd` if `docker ps` fails.
- Phone numbers stored and compared in E.164 form `+234XXXXXXXXXX` only.
- NIN is never stored in full: store `nin_hash` (HMAC-SHA256 with `NIN_HASH_SECRET`) and `nin_last4` only. Name, date of birth and gender come from the NIN record, never from user input.
- Driver must own the car and drive it themselves; no hired drivers, no family/company cars (spec §8.2 item 5).
- Identity-check costs are absorbed by the business; cap failed identity attempts at **5 per user per rolling 24 hours** to limit cost (Claude's call).
- Consent (Nigeria Data Protection Act 2023) must be recorded before any identity check: `consent_at` + `consent_version = 'v1-2026-12'`.
- Users may browse without verifying; becoming a driver requires a verified identity.
- Minimum age 18 for all users (Claude's call).
- Mobile-first pages; no page may ship more than the default Next.js client bundle plus Supabase browser client (keep it light for 3G/4G).
- Every task ends with `pnpm lint && pnpm typecheck && pnpm test` green before commit.

## Review Focus

1. **Phone typed in local formats** (`0803 123 4567`, `+234 803…`, `2348031234567`) must all log into the same account → `normalizeNigerianPhone` tests in Task 2.
2. **Second account reuses a NIN** → rejected with "This NIN is already linked to another account", no second verified profile → test in Task 5.
3. **Bank account name in different order/case or with a middle name** (`OKAFOR ADAEZE CHIOMA` for NIN name Adaeze Okafor) → matches; a different person's name → rejected → `namesMatch` tests in Task 6.
4. **Plate typed with lowercase, spaces or dashes** (`kja-123 ab`) → stored as `KJA123AB`; nonsense rejected → `normalizePlate` tests in Task 6.
5. **Identity provider down or timing out** → user sees "We couldn't reach the ID service, please try again", profile is not marked failed, attempt logged as `error` and not counted toward the 5-failure cap → test in Task 5.

---

## File Structure

```
lagos-rideshare/
  supabase/
    config.toml                     # local stack; phone auth + test OTPs
    migrations/20261202000001_foundations.sql
    tests/rls_test.sql              # pgTAP
    seed.sql                        # nothing user-specific; banks are in code
  src/
    middleware.ts                   # refresh Supabase session cookie
    lib/
      phone.ts                      # normalizeNigerianPhone
      env.ts                        # typed env access (zod)
      supabase/server.ts            # cookie-based server client
      supabase/browser.ts           # browser client
      supabase/admin.ts             # service-role client (server only)
      auth/guards.ts                # requireUser, requireVerified, requireAdmin
    features/
      identity/
        provider.ts                 # IdentityProvider interface + result types
        fake-provider.ts            # deterministic fake
        get-provider.ts             # picks provider from env
        nin.ts                      # isValidNin, hashNin
        verify-person.ts            # orchestration (consent, cap, duplicate, save)
        actions.ts                  # server actions: recordConsent, submitVerification
      driver/
        validation.ts               # normalizePlate, licence/vehicle schemas
        names.ts                    # namesMatch
        banks.ts                    # NIGERIAN_BANKS
        bank-resolver.ts            # BankResolver interface + fake
        application.ts              # orchestration for driver application steps
        actions.ts                  # server actions
      admin/
        review.ts                   # listPendingApplications, approve, reject
        actions.ts
    app/
      page.tsx                      # landing (browse placeholder)
      login/page.tsx                # phone → code
      onboarding/consent/page.tsx
      onboarding/verify/page.tsx
      profile/page.tsx
      driver/apply/page.tsx         # steps: licence, vehicle, documents, bank, submit
      driver/status/page.tsx
      admin/drivers/page.tsx
      admin/drivers/[id]/page.tsx
  scripts/grant-admin.ts
  tests/
    unit/…                          # Vitest, pure logic
    integration/…                   # Vitest against local Supabase
    e2e/phase1.spec.ts              # Playwright
```

Integration tests read `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` from `.env.test`, generated by `pnpm db:env` (`supabase status -o env` mapped to these names).

---

### Task 1: Project scaffold and local stack

**Files:**
- Create: whole Next.js project in `/home/user/lagos-rideshare` (keep existing `docs/`), `supabase/config.toml`, `.env.example`, `README.md`, `vitest.config.ts`, `playwright.config.ts`, `src/lib/env.ts`, `src/lib/supabase/{server,browser,admin}.ts`, `src/middleware.ts`, `tests/unit/smoke.test.ts`

**Interfaces:**
- Produces:
  - `createServerSupabase(): Promise<SupabaseClient>` (cookie session, `src/lib/supabase/server.ts`)
  - `createBrowserSupabase(): SupabaseClient` (`src/lib/supabase/browser.ts`)
  - `createAdminSupabase(): SupabaseClient` (service role; file starts with `import 'server-only'`)
  - `env` object from `src/lib/env.ts` with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NIN_HASH_SECRET`, `IDENTITY_PROVIDER` (`'fake'` only for now), `BANK_RESOLVER` (`'fake'`)
  - package scripts: `dev`, `build`, `lint`, `typecheck` (`tsc --noEmit`), `test` (vitest unit+integration), `test:e2e`, `db:start`, `db:reset`, `db:test` (`supabase test db`), `db:env`

- [ ] **Step 1:** `git init`; scaffold with `pnpm create next-app@latest . --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-pnpm` (move `docs/` aside and back if the tool refuses a non-empty dir). Add deps: `@supabase/supabase-js @supabase/ssr zod server-only`; dev: `supabase vitest @vitejs/plugin-react @playwright/test tsx`.
- [ ] **Step 2:** `pnpm supabase init`; in `supabase/config.toml` set `[auth.sms] enable_signup = true`, `enable_confirmations = true`, and `[auth.sms.test_otp]` with `2348000000001 = "123456"`, `2348000000002 = "123456"`, `2348000000003 = "123456"`. If phone sign-in errors with an unsupported-provider message, enable `[auth.sms.twilio]` with dummy values (test numbers never send).
- [ ] **Step 3:** `export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io && pnpm db:start`. Expected: prints API URL and keys. Write `pnpm db:env` to produce `.env.local` and `.env.test`. Add `.env*` (except `.env.example`) to `.gitignore`.
- [ ] **Step 4:** Write `tests/unit/smoke.test.ts` asserting `env.IDENTITY_PROVIDER === 'fake'` under test env. Run `pnpm test` → PASS. Run `pnpm build` → succeeds.
- [ ] **Step 5:** README: prerequisites, the registry export, `pnpm db:start`, `pnpm db:env`, `pnpm dev`, test commands.
- [ ] **Step 6: Commit** — `git add -A && git commit -m "chore: scaffold Next.js + Supabase project"`

---

### Task 2: Phone login

**Files:**
- Create: `src/lib/phone.ts`, `src/app/login/page.tsx`, `src/lib/auth/guards.ts` (only `requireUser` now), `tests/unit/phone.test.ts`, `tests/e2e/phase1.spec.ts` (login scenario)

**Interfaces:**
- Produces:
  - `normalizeNigerianPhone(input: string): string | null` — returns `+234XXXXXXXXXX` or `null`
  - `requireUser(): Promise<{ userId: string }>` — redirects to `/login?next=<path>` if no session

- [ ] **Step 1: Write the failing test**

```ts
describe('normalizeNigerianPhone', () => {
  it.each([
    ['08031234567', '+2348031234567'],
    ['0803 123 4567', '+2348031234567'],
    ['+234 803 123 4567', '+2348031234567'],
    ['2348031234567', '+2348031234567'],
    ['8031234567', '+2348031234567'],
    ['0703-123-4567', '+2347031234567'],
    ['09131234567', '+2349131234567'],
  ])('%s -> %s', (raw, out) => expect(normalizeNigerianPhone(raw)).toBe(out));
  it.each(['0803123456', '05031234567', '+14165551234', 'abc', ''])(
    'rejects %s', (raw) => expect(normalizeNigerianPhone(raw)).toBeNull());
});
```

- [ ] **Step 2:** `pnpm vitest run tests/unit/phone.test.ts` → FAIL (module not found).
- [ ] **Step 3:** Implement `normalizeNigerianPhone`: strip spaces/dashes/brackets, accept leading `+234`, `234`, `0`, or none; national part must match `/^[789][01]\d{8}$/`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Login page: phone field → `signInWithOtp({ phone })` → 6-digit code field → `verifyOtp({ phone, token, type: 'sms' })` → redirect to `next` or `/profile`. Invalid phone shows "Enter a Nigerian mobile number, e.g. 0803 123 4567". Implement `requireUser`.
- [ ] **Step 6:** E2E: test number `08000000001` (normalises to `+2348000000001`), code `123456`, lands on `/profile`. Run `pnpm test:e2e --trace off` → PASS.
- [ ] **Step 7: Commit** — `feat: phone login with Nigerian number normalisation`

---

### Task 3: Database schema, RLS and storage

**Files:**
- Create: `supabase/migrations/20261202000001_foundations.sql`, `supabase/tests/rls_test.sql`

**Interfaces:**
- Produces (Postgres, schema `public`):
  - enums: `verification_status ('unverified','verified','failed')`, `account_status ('active','paused','removed')`, `gender ('male','female')`, `application_status ('draft','submitted','approved','rejected')`, `attempt_kind ('nin_selfie','drivers_licence','bank_account')`, `attempt_result ('passed','failed','error')`, `document_kind ('vehicle_front','vehicle_back','vehicle_interior','vehicle_papers','insurance')`
  - `profiles(id uuid pk references auth.users on delete cascade, phone text not null unique, first_name text, last_name text, date_of_birth date, gender gender, photo_path text, verification_status verification_status not null default 'unverified', nin_hash text unique, nin_last4 text, consent_at timestamptz, consent_version text, is_admin boolean not null default false, status account_status not null default 'active', verified_at timestamptz, created_at timestamptz not null default now())`
  - trigger on `auth.users` insert → insert `profiles(id, phone)` with `'+' || new.phone`
  - `verification_attempts(id uuid pk default gen_random_uuid(), user_id uuid not null references profiles, kind attempt_kind not null, provider text not null, result attempt_result not null, reason text, created_at timestamptz not null default now())`
  - `driver_applications(id uuid pk default gen_random_uuid(), user_id uuid not null unique references profiles, status application_status not null default 'draft', licence_number text, licence_expiry date, licence_verified_at timestamptz, plate text unique, make text, model text, colour text, year int, seats int check (seats between 4 and 8), bank_code text, bank_account_number text, bank_account_name text, bank_verified_at timestamptz, submitted_at timestamptz, reviewed_by uuid references profiles, reviewed_at timestamptz, rejection_reason text, created_at timestamptz not null default now(), updated_at timestamptz not null default now())`
  - `driver_documents(id uuid pk default gen_random_uuid(), application_id uuid not null references driver_applications on delete cascade, kind document_kind not null, storage_path text not null, created_at timestamptz not null default now(), unique(application_id, kind))`
  - `admin_audit_log(id uuid pk default gen_random_uuid(), admin_id uuid not null references profiles, action text not null, target_id uuid not null, details jsonb, created_at timestamptz not null default now())`
  - function `public.is_admin() returns boolean` (security definer, reads `profiles.is_admin` for `auth.uid()`)
  - Storage buckets (private): `avatars`, `driver-docs`; object path convention `<user_id>/<name>`

RLS (enable on every table):
- `profiles`: select own row or `is_admin()`; no insert/update/delete for `authenticated` (server actions use service role).
- `verification_attempts`: select own; admin select all; no client writes.
- `driver_applications`, `driver_documents`: select own (documents via application ownership) or admin; no client writes.
- `admin_audit_log`: admin select only.
- Storage `driver-docs`: authenticated insert/select where first path segment = `auth.uid()::text`; admin select all. `avatars`: owner select; admin select (public exposure of driver photos is Phase 2).

- [ ] **Step 1: Write the failing pgTAP test** (`supabase/tests/rls_test.sql`), using two users A, B and admin C created via `auth.users` inserts, then `set local role authenticated; set local request.jwt.claims = '{"sub":"<id>"}'`:

```sql
select plan(7);
-- profile auto-created with E.164 phone
select is((select phone from profiles where id = :A), '+2348000000001');
-- A sees own profile only
select results_eq($$select count(*)::int from profiles$$, array[1]);   -- as A
-- A cannot update own verification_status
select is((with u as (update profiles set verification_status='verified' where id = auth.uid() returning 1) select count(*)::int from u), 0);  -- as A: no rows updated
-- A cannot see B's driver application
select is((select count(*)::int from driver_applications where user_id = :B), 0);
-- admin C sees both applications
select is((select count(*)::int from driver_applications), 2);
-- A cannot read admin_audit_log
select is((select count(*)::int from admin_audit_log), 0);
-- nin_hash unique
select throws_ok($$update profiles set nin_hash='x' where id in (:A,:B)$$, '23505');  -- as postgres
select * from finish();
```

(Exact psql variable wiring is the implementer's; the seven assertions above are required.)

- [ ] **Step 2:** `pnpm db:test` → FAIL (tables missing).
- [ ] **Step 3:** Write the migration as specified.
- [ ] **Step 4:** `pnpm db:reset && pnpm db:test` → all 7 pass. Generate types: `pnpm supabase gen types typescript --local > src/lib/supabase/database.types.ts`; use them in the three clients.
- [ ] **Step 5: Commit** — `feat: foundations schema with RLS and storage buckets`

---

### Task 4: Identity provider interface, fake provider, NIN helpers

**Files:**
- Create: `src/features/identity/{provider,fake-provider,get-provider,nin}.ts`, `tests/unit/identity.test.ts`

**Interfaces:**
- Produces:

```ts
export type Gender = 'male' | 'female';
export type NinResult =
  | { ok: true; firstName: string; lastName: string; dateOfBirth: string /* YYYY-MM-DD */; gender: Gender; photoMatchScore: number /* 0-100 */ }
  | { ok: false; reason: 'not_found' | 'selfie_mismatch' | 'provider_error' };
export type LicenceResult =
  | { ok: true; firstName: string; lastName: string; dateOfBirth: string; expiryDate: string }
  | { ok: false; reason: 'not_found' | 'provider_error' };
export interface IdentityProvider {
  readonly name: string;
  verifyNinWithSelfie(input: { nin: string; selfie: Uint8Array }): Promise<NinResult>;
  verifyDriversLicence(input: { licenceNumber: string; dateOfBirth: string }): Promise<LicenceResult>;
}
export function getIdentityProvider(): IdentityProvider;       // get-provider.ts
export function isValidNin(nin: string): boolean;               // nin.ts — exactly 11 digits
export function hashNin(nin: string, secret: string): string;   // nin.ts — hex HMAC-SHA256
```

Fake provider fixtures (exact):
- NIN `12345678901` → Adaeze Okafor, 1994-03-12, female, score 92
- NIN `12345678902` → Tunde Bakare, 1988-07-30, male, score 88
- NIN `12345678903` → Kemi Adeyemi, 2010-01-05, female, score 90 (under 18)
- NIN `00000000000` → `not_found`; `11111111111` → `selfie_mismatch`; `99999999999` → `provider_error`
- any other valid NIN → `not_found`
- Licence `ABC12345678` → Tunde Bakare, 1988-07-30, expiry 2028-06-30; `EXP12345678` → Tunde Bakare, 1988-07-30, expiry 2024-01-31; `NAM12345678` → Chidi Eze, 1994-03-12, expiry 2028-06-30 (same DOB as Adaeze, different name); `ERR…` prefix → `provider_error`; anything else → `not_found`. A fixture is returned only when the input `dateOfBirth` equals the fixture's DOB; otherwise `not_found`.

- [ ] **Step 1: Write failing tests**: `isValidNin('12345678901')` true; `'1234567890'`, `'1234567890a'` false; `hashNin` deterministic for same secret, different for different secret, never contains the NIN; each fake fixture above returns exactly the listed result.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement (use `node:crypto` `createHmac`).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: identity provider interface with fake provider`

---

### Task 5: Consent and personal verification (NIN + selfie)

**Files:**
- Create: `src/features/identity/verify-person.ts`, `src/features/identity/actions.ts`, `src/app/onboarding/consent/page.tsx`, `src/app/onboarding/verify/page.tsx`, `src/app/profile/page.tsx`, `tests/integration/verify-person.test.ts`
- Modify: `src/lib/auth/guards.ts` (add `requireVerified`)

**Interfaces:**
- Consumes: Task 3 tables, Task 4 `IdentityProvider`, `hashNin`, `isValidNin`
- Produces:

```ts
export const CONSENT_VERSION = 'v1-2026-12';
export const MAX_FAILED_ATTEMPTS_24H = 5;
export const MIN_SELFIE_BYTES = 10_000;   // reject blank/accidental files
export const MAX_SELFIE_BYTES = 5_000_000;
export type VerifyPersonOutcome =
  | { status: 'verified' }
  | { status: 'rejected'; message: string }   // counts toward cap
  | { status: 'retry'; message: string };     // provider error / bad input; does not count
export async function recordConsent(db: SupabaseClient, userId: string): Promise<void>;
export async function verifyPerson(
  deps: { db: SupabaseClient; provider: IdentityProvider; ninSecret: string; now?: () => Date },
  input: { userId: string; nin: string; selfie: Uint8Array; selfieContentType: string },
): Promise<VerifyPersonOutcome>;
export async function requireVerified(): Promise<{ userId: string }>; // guards.ts; unverified → redirect /onboarding/consent (or /onboarding/verify if consented)
```

`verifyPerson` order (first failing check wins):
1. no consent recorded → `retry` "Please accept the privacy notice first."
2. already verified → `verified` (idempotent, no provider call)
3. ≥5 `failed` attempts in last 24h → `rejected` "Too many attempts. Try again in 24 hours." (no provider call, no new attempt row)
4. invalid NIN format → `retry` "NIN must be 11 digits."
5. selfie size outside bounds or not `image/jpeg|png|webp` → `retry` "Please take a clear selfie."
6. `nin_hash` already on another profile → `rejected` "This NIN is already linked to another account." (logged `failed`, reason `duplicate_nin`; no provider call)
7. provider call: `provider_error` or thrown/timeout (10 s) → log `error`, `retry` "We couldn't reach the ID service, please try again."; `not_found` → log `failed`, `rejected` "We couldn't find that NIN."; `selfie_mismatch` or score < 80 → log `failed`, `rejected` "Your selfie didn't match your NIN photo."
8. age from NIN DOB < 18 → log `failed` reason `under_18`, `rejected` "You must be 18 or older to use SeatShare."
9. success → upload selfie to `avatars/<userId>/profile.<ext>`, update profile (first/last name, DOB, gender, `photo_path`, `nin_hash`, `nin_last4`, `verification_status='verified'`, `verified_at`), log `passed`.

- [ ] **Step 1: Write failing integration tests** (create users via admin API with test phones, use the fake provider):
  - `verifies Adaeze and stores names from NIN, not input` → profile first_name `Adaeze`, gender `female`, `nin_last4` `8901`, `nin_hash` ≠ NIN, verification_status `verified`
  - `requires consent first` → `retry`, no attempt row
  - `rejects duplicate NIN on second account` → second user gets the exact duplicate message; still `unverified`
  - `provider error is retry and not counted` → NIN `99999999999` ×6 then `12345678901` succeeds; attempts with result `error` = 6
  - `caps failures at 5 per 24h` → 5 × `00000000000` then `12345678901` → `rejected` "Too many attempts…"; with `now` + 25h → `verified`
  - `rejects under-18` → NIN `12345678903` → under-18 message
  - `rejects selfie mismatch` → `11111111111`
  - `rejects tiny selfie` → 100-byte buffer → `retry` "Please take a clear selfie."
- [ ] **Step 2:** `pnpm vitest run tests/integration/verify-person.test.ts` → FAIL.
- [ ] **Step 3:** Implement `recordConsent`, `verifyPerson`, `requireVerified`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Pages. Consent page shows the privacy notice (what is collected: NIN check result, name, DOB, gender, selfie used as profile photo; why; that the full NIN is not stored; contact for deletion) and an "I agree" button → `recordConsent`. Verify page: NIN field + selfie via `<input type="file" accept="image/*" capture="user">`, resized client-side to ≤1024px JPEG before upload, shows outcome message. Profile page: name, photo, verified badge, "Become a driver" link (→ `/driver/apply`).
- [ ] **Step 6:** Extend e2e: login → consent → verify with `12345678901` + fixture image `tests/e2e/fixtures/selfie.jpg` (≥10 KB) → profile shows "Adaeze Okafor" and "Verified". Run → PASS.
- [ ] **Step 7: Commit** — `feat: consent and NIN + selfie verification`

---

### Task 6: Driver validation helpers and bank lookup

**Files:**
- Create: `src/features/driver/{validation,names,banks,bank-resolver}.ts`, `tests/unit/driver-validation.test.ts`

**Interfaces:**
- Produces:

```ts
export function normalizePlate(input: string): string | null;  // /^[A-Z]{3}\d{3}[A-Z]{2}$/ after uppercasing and removing spaces/dashes
export function namesMatch(person: { firstName: string; lastName: string }, accountName: string): boolean;
export const vehicleSchema: z.ZodObject<…>; // { plate, make, model, colour, year, seats }
export const licenceSchema: z.ZodObject<…>; // { licenceNumber: 11-12 alphanumerics, uppercased }
export function isLicenceCurrent(expiryDate: string, today: Date): boolean; // expiry >= today
export const NIGERIAN_BANKS: ReadonlyArray<{ code: string; name: string }>;
export type ResolveResult = { ok: true; accountName: string } | { ok: false; reason: 'not_found' | 'provider_error' };
export interface BankResolver { resolve(bankCode: string, accountNumber: string): Promise<ResolveResult>; }
export function getBankResolver(): BankResolver;
```

Values:
- `vehicleSchema`: make/model/colour 1–40 chars trimmed; `year` integer from 1995 to current year + 1 (Claude's call: admin judges condition from photos); `seats` 4–8.
- `NIGERIAN_BANKS` (Paystack codes; re-check against Paystack `/bank` in Phase 3): Access 044, Ecobank 050, Fidelity 070, First Bank 011, FCMB 214, GTBank 058, Kuda 50211, Moniepoint 50515, OPay 999992, PalmPay 999991, Stanbic IBTC 221, Sterling 232, UBA 033, Union 032, Wema 035, Zenith 057.
- `namesMatch`: compare case-insensitively after removing punctuation; true iff both first and last name tokens appear among the account name's tokens, in any order.
- Fake resolver: `0123456789` → `OKAFOR ADAEZE CHIOMA`; `0234567890` → `BAKARE TUNDE`; `0345678901` → `JOHN DOE`; `0999999999` → `provider_error`; otherwise `not_found`. Account number must be 10 digits (NUBAN) else `not_found`.

- [ ] **Step 1: Write failing tests:**

```ts
expect(normalizePlate('kja-123 ab')).toBe('KJA123AB');
expect(normalizePlate('LSD 456 XY')).toBe('LSD456XY');
expect(normalizePlate('KJA12AB')).toBeNull();
expect(normalizePlate('123-KJA-AB')).toBeNull();
expect(namesMatch({ firstName: 'Adaeze', lastName: 'Okafor' }, 'OKAFOR ADAEZE CHIOMA')).toBe(true);
expect(namesMatch({ firstName: 'Tunde', lastName: 'Bakare' }, 'Bakare, Tunde')).toBe(true);
expect(namesMatch({ firstName: 'Adaeze', lastName: 'Okafor' }, 'JOHN DOE')).toBe(false);
expect(namesMatch({ firstName: 'Ada', lastName: 'Okafor' }, 'OKAFOR ADAEZE')).toBe(false);
expect(isLicenceCurrent('2028-06-30', new Date('2026-12-02'))).toBe(true);
expect(isLicenceCurrent('2024-01-31', new Date('2026-12-02'))).toBe(false);
expect(vehicleSchema.safeParse({ ...valid, seats: 3 }).success).toBe(false);
// fake resolver fixtures as listed
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: driver validation helpers and bank resolver`

---

### Task 7: Driver application flow

**Files:**
- Create: `src/features/driver/application.ts`, `src/features/driver/actions.ts`, `src/app/driver/apply/page.tsx`, `src/app/driver/status/page.tsx`, `tests/integration/driver-application.test.ts`

**Interfaces:**
- Consumes: Task 4 `IdentityProvider.verifyDriversLicence`, Task 5 `requireVerified`, Task 6 helpers
- Produces:

```ts
export type StepResult = { ok: true } | { ok: false; message: string };
type Deps = { db: SupabaseClient; provider: IdentityProvider; banks: BankResolver; now?: () => Date };
export async function saveLicence(deps: Deps, userId: string, input: { licenceNumber: string }): Promise<StepResult>;
export async function saveVehicle(deps: Deps, userId: string, input: unknown): Promise<StepResult>;
export async function saveDocument(deps: Deps, userId: string, kind: DocumentKind, file: { bytes: Uint8Array; contentType: string }): Promise<StepResult>;
export async function saveBankAccount(deps: Deps, userId: string, input: { bankCode: string; accountNumber: string }): Promise<StepResult>;
export async function submitApplication(deps: Deps, userId: string): Promise<StepResult>;
export async function getApplication(db: SupabaseClient, userId: string): Promise<DriverApplicationView | null>;
```

Rules:
- All steps require a verified profile; each creates the `draft` application if missing. Steps are editable only while status is `draft` or `rejected` (editing a rejected one sets it back to `draft`); otherwise "Your application is under review."
- `saveLicence`: provider called with the profile's DOB; `not_found` → "We couldn't verify that licence."; licence name must `namesMatch` profile name else "This licence is not in your name."; expired → "Your licence has expired."; `provider_error` → "We couldn't reach the ID service, please try again." Log every call in `verification_attempts` (kind `drivers_licence`). Success stores number, expiry, `licence_verified_at`.
- `saveVehicle`: `vehicleSchema`; plate already used on another application → "This vehicle is already registered."
- `saveDocument`: jpeg/png/webp or pdf (pdf only for `vehicle_papers`, `insurance`), max 8 MB; stored at `driver-docs/<userId>/<kind>-<uuid>.<ext>`; replaces the previous file of that kind.
- `saveBankAccount`: bank code must be in `NIGERIAN_BANKS`; resolver `not_found` → "We couldn't find that account."; account name must `namesMatch` profile name else "The account must be in your own name."; stores code, number, name, `bank_verified_at`; logs attempt kind `bank_account`.
- `submitApplication`: requires licence verified, vehicle saved, all five documents, bank verified; else message listing what's missing (e.g. "Still needed: insurance, bank account"). Sets `submitted`, `submitted_at`.
- UI copy on vehicle step: "You must own this car and drive it yourself. The owner name on your vehicle papers must match your NIN name."

- [ ] **Step 1: Write failing integration tests:** unverified user → "verify" error; Tunde (NIN 12345678902) full happy path ends `submitted`; licence `EXP12345678` → expired message; Adaeze with licence `NAM12345678` → "not in your name"; Adaeze with `ABC12345678` (DOB mismatch) → "We couldn't verify that licence."; bank `0345678901` → "own name"; duplicate plate on a second driver → "already registered"; submit with missing insurance → "Still needed: insurance"; editing after submit → "under review"; PDF rejected for `vehicle_front`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement `application.ts` and thin server actions. **Step 4:** Run → PASS.
- [ ] **Step 5:** Pages: `/driver/apply` as one page with five sections showing done/not-done and a Submit button; `/driver/status` shows status and, if rejected, the reason and an "Edit and resubmit" link.
- [ ] **Step 6: Commit** — `feat: driver application with licence, vehicle, documents and bank checks`

---

### Task 8: Admin driver review queue

**Files:**
- Create: `src/features/admin/review.ts`, `src/features/admin/actions.ts`, `src/app/admin/drivers/page.tsx`, `src/app/admin/drivers/[id]/page.tsx`, `scripts/grant-admin.ts`, `tests/integration/admin-review.test.ts`
- Modify: `src/lib/auth/guards.ts` (add `requireAdmin`), `package.json` (`"admin:grant": "tsx scripts/grant-admin.ts"`)

**Interfaces:**
- Consumes: Task 3 tables, Task 7 application data
- Produces:

```ts
export class NotAdminError extends Error {}
export async function assertAdmin(db: SupabaseClient, userId: string): Promise<void>; // review.ts; throws NotAdminError
export async function requireAdmin(): Promise<{ userId: string }>;   // guards.ts; uses assertAdmin; non-admin → notFound() (404)
export async function listPendingApplications(db: SupabaseClient): Promise<PendingApplicationRow[]>; // status 'submitted', oldest first
export async function getApplicationForReview(db: SupabaseClient, id: string): Promise<ReviewView>; // includes 10-minute signed URLs for docs + avatar
export async function approveApplication(db: SupabaseClient, adminId: string, id: string): Promise<StepResult>;
export async function rejectApplication(db: SupabaseClient, adminId: string, id: string, reason: string): Promise<StepResult>;
```

Rules:
- Approve/reject only when status is `submitted`; else "Already reviewed."
- Approve requires all three checklist boxes ticked in the UI (server validates `checks: { ownerNameMatches, insuranceValid, photosMatchPlate }` all true): "Owner name on vehicle papers matches NIN name", "Insurance certificate is current", "Photos show the same car and plate".
- Reject requires a reason of 10–500 chars; shown to the driver.
- Both write `admin_audit_log` (`driver_approved` / `driver_rejected`, details include checks or reason) and set `reviewed_by`, `reviewed_at`.
- Admin ages the queue: list shows days waiting.
- `pnpm admin:grant 0800 000 0003` normalises the phone and sets `is_admin = true` (service role).

- [ ] **Step 1: Write failing integration tests:** list returns only `submitted`, oldest first; approve with a false check → error, status unchanged; approve → `approved` + audit row; reject with 5-char reason → error; reject → `rejected` with reason; second approve → "Already reviewed."; `assertAdmin` for a non-admin user throws `NotAdminError` (the 404 page itself is covered by the Task 9 e2e).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Pages: queue table (name, plate, car, submitted, days waiting); detail page with NIN name/gender/DOB, avatar, licence number/expiry, bank account name, vehicle details, document thumbnails/links, checklist, approve, reject-with-reason.
- [ ] **Step 6: Commit** — `feat: admin driver review queue`

---

### Task 9: End-to-end Phase 1 journey

**Files:**
- Modify: `tests/e2e/phase1.spec.ts`; add fixtures `tests/e2e/fixtures/{car.jpg,papers.pdf}`

- [ ] **Step 1: Write the scenario:** user `08000000002` logs in, consents, verifies with NIN `12345678902`, completes the driver application (licence `ABC12345678`, plate `kja-123 ab`, 5 documents, GTBank `058` / `0234567890`), submits → status "Under review". Admin `08000000003` (granted via `pnpm admin:grant`) opens `/admin/drivers`, sees Tunde Bakare / `KJA123AB`, ticks the three checks, approves. Driver reloads `/driver/status` → "Approved". A non-admin visiting `/admin/drivers` gets 404.
- [ ] **Step 2:** `pnpm db:reset && pnpm test:e2e --trace off` → PASS.
- [ ] **Step 3:** Full check: `pnpm lint && pnpm typecheck && pnpm test && pnpm db:test && pnpm build` → all green.
- [ ] **Step 4: Commit** — `test: phase 1 end-to-end journey`

---

## Later phases (separate plans)

- Phase 2 — trips and booking: posting one-off/repeating trips with pickup points, pricing (₦40/km per seat, band ₦28–₦48, ₦100 booking fee — spec §8.4), search/matching, booking day/week/month, Paystack payment, chat with masking, women-only filter.
- Phase 3 — trip day: boarding codes, live tracking, share link, emergency button, ledger, payouts after 2 h, ratings, cancellations/strikes.
- Phase 4 — company groups and portal, subsidies, billing.
- Phase 5 — pilot readiness: real Prembly/Smile ID, Paystack, Google Maps, SMS adapters; admin metrics/settings; deploy.
