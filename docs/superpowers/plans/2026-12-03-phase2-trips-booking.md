# SeatShare Phase 2 — Trips and Booking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Approved drivers post one-off or repeating trips with named pickup points and a capped per-km price; verified passengers search, book a seat for a day, 1 week or 1 month, pay in the app (fake Paystack), and chat with the driver with phone numbers and account details masked.

**Architecture:** Builds on Phase 1 (Next.js 16 App Router + Supabase). New external services (maps, payments) sit behind interfaces with fakes, like identity in Phase 1; real Google Maps and Paystack adapters are Phase 5. Anything that must be atomic (seat holds, payment confirmation + ledger) is a Postgres function called with the service role; clients only ever `select` through RLS. Money is integer kobo end to end.

**Tech Stack:** as Phase 1, plus PostGIS (`extensions.postgis` in the Supabase image) and Supabase Realtime for chat.

**Spec:** `docs/superpowers/specs/2026-12-01-lagos-rideshare-design.md` — this plan implements §8.3, §8.4, §8.5, §8.6 (collection side; payouts are Phase 3), §8.9, and the women-only parts of §8.3/§8.5. Phase 1 decisions: `docs/superpowers/plans/2026-12-02-phase1-decisions.md`.

## Global Constraints

- Project root `/home/user/lagos-rideshare`, branch `phase2-trips-booking` off `master`. Supabase config is `supabase/config.jsonc`; export `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`; start `dockerd` if `docker ps` fails. Next 16 uses `src/proxy.ts`.
- **Money:** integer kobo (`bigint` in SQL, `number` in TS) everywhere; display with `formatNaira(kobo)` → `₦1,100` (no decimals).
- **Time:** Lagos is `Africa/Lagos`, UTC+1, no daylight saving. Store `timestamptz`; driver inputs (date `YYYY-MM-DD`, time `HH:MM`) are Lagos local; display in Lagos time.
- **Pricing (spec §8.4, owner-confirmed starting values):** rate ₦40/km per seat (4000 kobo); driver band 70%–120% → ₦28–₦48/km (2800–4800 kobo); ₦48 is a hard cap enforced server-side; seat price rounded to nearest ₦50 (5000 kobo), minimum ₦50; booking fee ₦100 (10000 kobo) per seat per ride on public rides; driver always receives the full seat price. Values live in a `pricing_settings` row, not in code constants.
- **Seats:** one seat per booking (the verified passenger rides); a booked seat counts for the whole trip instance regardless of segment (Claude's call: simpler, safe; cost = some partial-overlap seats unsold).
- **Who can do what:** posting requires verified identity + approved driver application + `profiles.status = 'active'`; booking and chat require verified identity; searching is open to anyone (browse without verifying). Drivers never see or book their own trips in search.
- **Women only:** a trip with `women_only = true` is visible and bookable only by verified female passengers, and only female drivers may set it. A verified female passenger may switch on the "Women drivers only" filter. Gender always comes from `profiles.gender` (NIN record).
- **Privacy:** other users are shown as first name + last initial (e.g. "Tunde B.") and a signed photo URL (10 min); phone numbers are never shown to other users.
- **Outcome messages in URLs are fixed codes only** (pattern: `src/features/driver/messages.ts`); never render text from the URL.
- **External services behind interfaces with fakes:** `MAPS_PROVIDER` (`'fake'`), `PAYMENT_PROVIDER` (`'fake'`), selected in `src/lib/env.ts`; new env vars `PAYMENT_SECRET_KEY` (random dev value written by `pnpm db:env`) and `APP_URL` (default `http://localhost:3000`).
- **Writes:** only server actions / route handlers using `createAdminSupabase()` after a guard; RLS on every new table, select-only for clients; atomic operations are SQL functions with `execute` revoked from `public, anon, authenticated`.
- No cash, no "approve each request" booking mode (Claude's call: deferred to Phase 3 with refunds/cancellations; every trip is instant booking).
- Every task ends with `pnpm lint && pnpm typecheck && pnpm test && pnpm db:test` green before commit; tasks touching pages also `pnpm build`.

## Review Focus

1. **Two passengers take the last seat at the same moment** → exactly one hold succeeds, the other gets "This ride just filled up." → concurrent test in Task 6.
2. **Paystack webhook delivered twice, or webhook + browser return both confirm** → bookings confirmed once, ledger posted once → idempotency test in Task 7.
3. **Payment completes after the 15-minute hold expired and the seat was taken** → booking becomes `refund_due` (money recorded as owed back), never an overbooked car → test in Task 7.
4. **Repeating trip at 06:45 Lagos across a month boundary** → instances at 05:45 UTC on the right weekdays, none duplicated when generation reruns → tests in Task 4.
5. **Phone number typed with spaces, dashes or one digit at a time** (`0803 123 4567`, `0-8-0-3-1-2-3-4-5-6-7`, `+234 803…`) → masked in chat → tests in Task 8.

---

## File Structure

```
supabase/migrations/
  20261210000001_trips.sql        # postgis, pricing_settings, trips, trip_stops, trip_instances (+RLS)
  20261210000002_search.sql       # search_trips() function
  20261210000003_bookings.sql     # payments, bookings, ledger_entries, fake_payment_charges,
                                  # create_booking_hold(), confirm_payment()
  20261210000004_chat.sql         # conversations, messages (+RLS, realtime publication)
supabase/tests/phase2_rls_test.sql
src/lib/money.ts                  # formatNaira
src/lib/time/lagos.ts             # Lagos date/time helpers
src/features/maps/{provider,fake-provider,places,get-provider}.ts
src/features/pricing/{pricing,settings}.ts
src/features/trips/{schedule,post-trip,queries,actions,messages}.ts
src/features/search/search.ts
src/features/booking/{quote,start-booking,confirm-payment,actions,messages}.ts
src/features/booking/payments/{provider,fake-provider,get-provider,signature}.ts
src/features/chat/{mask,chat,actions}.ts
src/app/drive/page.tsx, drive/new/page.tsx (+ client form), drive/trips/[id]/page.tsx
src/app/search/page.tsx, trips/[instanceId]/page.tsx
src/app/checkout/page.tsx, dev/pay/[reference]/page.tsx, bookings/page.tsx, bookings/return/page.tsx
src/app/api/payments/webhook/route.ts
src/app/messages/page.tsx, messages/[id]/page.tsx (+ client thread), admin/chat-flags/page.tsx
scripts/generate-instances.ts     # pnpm trips:generate
tests/unit/{money,lagos-time,maps,pricing,schedule,mask,signature,booking-messages}.test.ts
tests/integration/{post-trip,search,booking,payment,chat}.test.ts
tests/e2e/phase2.spec.ts
```

---

### Task 1: Selfie size cap matches avatar bucket

Carried over from Phase 1's final review: `MAX_SELFIE_BYTES` (5 MB) exceeds the `avatars` bucket limit (2 MiB), so an oversized selfie spends a paid provider call and then fails on upload.

**Files:** Modify `src/features/identity/verify-person.ts:11`; Test `tests/integration/verify-person.test.ts`

- [ ] **Step 1: Failing test** `rejects selfie over 2 MiB before calling the provider`: a valid JPEG header followed by padding to `2 * 1024 * 1024 + 1` bytes → `{ status: 'retry', message: 'Please take a clear selfie.' }`, provider call count 0, no attempt row.
- [ ] **Step 2:** `pnpm vitest run tests/integration/verify-person.test.ts` → FAIL.
- [ ] **Step 3:** Set `MAX_SELFIE_BYTES = 2 * 1024 * 1024`.
- [ ] **Step 4:** Run → PASS; full `pnpm test`.
- [ ] **Step 5: Commit** — `fix: cap selfie size at the avatar bucket limit`

---

### Task 2: Money, Lagos time, and the maps provider

**Files:** Create `src/lib/money.ts`, `src/lib/time/lagos.ts`, `src/features/maps/{provider,fake-provider,places,get-provider}.ts`; Modify `src/lib/env.ts` (`MAPS_PROVIDER: z.enum(['fake']).default('fake')`); Tests `tests/unit/{money,lagos-time,maps}.test.ts`

**Interfaces — Produces:**

```ts
// money.ts
export function formatNaira(kobo: number): string;               // 110000 → '₦1,100'; 5000 → '₦50'
// time/lagos.ts
export const LAGOS_OFFSET_MINUTES = 60;
export function lagosLocalToUtc(date: string, time: string): Date; // ('2026-12-07','06:45') → 2026-12-07T05:45:00Z
export function lagosDate(at: Date): string;                       // 'YYYY-MM-DD' in Lagos
export function lagosTime(at: Date): string;                       // 'HH:MM' in Lagos
export function isoWeekday(date: string): number;                  // Mon=1 … Sun=7
export function addDays(date: string, days: number): string;
// maps/provider.ts
export type Place = { id: string; name: string; lat: number; lng: number };
export type Leg = { distanceM: number; durationS: number };
export interface MapsProvider {
  readonly name: string;
  searchPlaces(query: string): Promise<Place[]>;           // case-insensitive substring, max 8
  getPlace(id: string): Promise<Place | null>;
  route(points: Array<{ lat: number; lng: number }>): Promise<Leg[]>; // one Leg per consecutive pair
}
export function getMapsProvider(): MapsProvider;           // get-provider.ts
```

Fake (exact): `LAGOS_PLACES` fixture in `places.ts` with ids/names/coords:
`ikeja` Ikeja (Allen Roundabout) 6.6018,3.3515 · `maryland` Maryland 6.5711,3.3672 · `gbagada-2` Gbagada Phase 2 6.5560,3.3880 · `oshodi` Oshodi 6.5530,3.3434 · `yaba` Yaba (Sabo) 6.5095,3.3711 · `surulere` Surulere (National Stadium) 6.4983,3.3653 · `obalende` Obalende 6.4500,3.4067 · `marina` Marina (CMS) 6.4517,3.3896 · `ikoyi` Ikoyi (Falomo) 6.4441,3.4316 · `vi` Victoria Island (Adeola Odeku) 6.4300,3.4210 · `lekki-1` Lekki Phase 1 Gate 6.4474,3.4720 · `ajah` Ajah 6.4672,3.5704 · `ikorodu` Ikorodu Garage 6.6194,3.5105 · `festac` Festac 6.4667,3.2833 · `magodo` Magodo 6.6158,3.3833.
Fake `route`: haversine distance × 1.3 road factor, rounded to whole metres; duration at 20 km/h, rounded to whole seconds.

- [ ] **Step 1: Failing tests:** `formatNaira(110000) === '₦1,100'`, `formatNaira(5000) === '₦50'`, `formatNaira(123456700) === '₦1,234,567'`; `lagosLocalToUtc('2026-12-07','06:45').toISOString() === '2026-12-07T05:45:00.000Z'`; `lagosLocalToUtc('2026-12-01','00:30')` → `'2026-11-30T23:30:00.000Z'`; `lagosDate(new Date('2026-11-30T23:30:00Z')) === '2026-12-01'`; `isoWeekday('2026-12-07') === 1`, `isoWeekday('2026-12-13') === 7`; `addDays('2026-12-31', 1) === '2027-01-01'`; fake `searchPlaces('gba')` returns `gbagada-2` only; `searchPlaces('')` returns `[]`; `getPlace('nope')` null; `route([ikeja, obalende])` returns one leg with `distanceM` between 22_000 and 25_000 and `durationS === Math.round(distanceM / (20000/3600))`; `route` with 3 points returns 2 legs.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (UTC arithmetic with the fixed offset; no timezone library). **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** — `feat: money and Lagos time helpers, maps provider with Lagos fixtures`

---

### Task 3: Pricing settings and pricing rules

**Files:** Create `supabase/migrations/20261210000001_trips.sql` (this task adds only `create extension if not exists postgis with schema extensions;` and `pricing_settings`; Task 4 appends trips tables to the same file — ruling: one migration file per phase area, edited until merged), `src/features/pricing/{pricing,settings}.ts`; Tests `tests/unit/pricing.test.ts`, `supabase/tests/phase2_rls_test.sql`

**Interfaces — Produces:**

```sql
pricing_settings(id int primary key default 1 check (id = 1),
  rate_per_km_kobo int not null, band_min_pct int not null, band_max_pct int not null,
  rounding_kobo int not null, min_seat_price_kobo int not null, booking_fee_kobo int not null,
  search_radius_m int not null, hold_minutes int not null, updated_at timestamptz not null default now())
-- seeded: (1, 4000, 70, 120, 5000, 5000, 10000, 2000, 15)
-- RLS: select for anon + authenticated; no client writes
```

```ts
export type PricingSettings = { ratePerKmKobo: number; bandMinPct: number; bandMaxPct: number; roundingKobo: number;
  minSeatPriceKobo: number; bookingFeeKobo: number; searchRadiusM: number; holdMinutes: number };
export async function getPricingSettings(db: SupabaseClient): Promise<PricingSettings>; // settings.ts; throws if missing
export function rateBand(s: PricingSettings): { minKobo: number; maxKobo: number };   // floor(rate*min/100), floor(rate*max/100)
export function isRateAllowed(rateKobo: number, s: PricingSettings): boolean;          // integer, within band inclusive
export function seatPriceKobo(segmentM: number, rateKobo: number, s: PricingSettings): number;
```

`seatPriceKobo` = `max(min_seat_price, round_half_up(segmentM / 1000 × rateKobo / roundingKobo) × roundingKobo)`.

- [ ] **Step 1: Failing tests** with `S` = seeded values: `rateBand(S)` → `{ minKobo: 2800, maxKobo: 4800 }`; `isRateAllowed(4800,S)` true, `4801` false, `2799` false, `4000.5` false; `seatPriceKobo(20000,4000,S) === 80000`; `seatPriceKobo(9000,4000,S) === 35000`; `seatPriceKobo(9375,4000,S) === 40000` (37 500 rounds half up); `seatPriceKobo(500,4000,S) === 5000` (minimum); `seatPriceKobo(20000,4800,S) === 95000`. pgTAP: settings row exists with the seeded values; `authenticated` cannot update it (0 rows); `anon` can select it.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `pnpm db:reset && pnpm db:test && pnpm vitest run tests/unit/pricing.test.ts` → PASS. Regenerate `database.types.ts`.
- [ ] **Step 5: Commit** — `feat: pricing settings and per-km seat pricing with cap`

---

### Task 4: Posting trips

**Files:** Modify `supabase/migrations/20261210000001_trips.sql`; Create `src/features/trips/{schedule,post-trip,queries,actions,messages}.ts`, `src/app/drive/page.tsx`, `src/app/drive/new/page.tsx` + `new-trip-form.tsx`, `scripts/generate-instances.ts` (`"trips:generate": "tsx scripts/generate-instances.ts"`); Modify `src/app/profile/page.tsx` (link "Drive" for approved drivers); Tests `tests/unit/schedule.test.ts`, `tests/integration/post-trip.test.ts`, pgTAP additions

**Interfaces — Produces:**

```sql
trips(id uuid pk default gen_random_uuid(), driver_id uuid not null references profiles on delete cascade,
  kind text not null check (kind in ('one_off','repeating')), departure_time time not null,
  one_off_date date, days_of_week int[], start_date date, end_date date,
  seats_offered int not null check (seats_offered between 1 and 7), rate_per_km_kobo int not null,
  women_only boolean not null default false, no_smoking boolean not null default false,
  has_ac boolean not null default false, quiet_ride boolean not null default false,
  visibility text not null default 'public' check (visibility in ('public')),   -- groups: Phase 4
  status text not null default 'active' check (status in ('active','stopped')),
  created_at timestamptz not null default now())
trip_stops(trip_id uuid references trips on delete cascade, position int not null, place_id text not null,
  name text not null, location extensions.geography(Point,4326) not null, km_from_start_m int not null,
  minutes_from_start int not null, primary key (trip_id, position))
trip_instances(id uuid pk default gen_random_uuid(), trip_id uuid not null references trips on delete cascade,
  departure_at timestamptz not null, seats_offered int not null,
  status text not null default 'scheduled' check (status in ('scheduled','cancelled','completed')),
  unique (trip_id, departure_at))
-- indexes: trip_stops using gist(location); trip_instances(departure_at)
-- RLS select: trips/trip_stops/trip_instances readable by anon+authenticated when trip.status='active'
--   and trip.women_only = false; women_only trips readable by the driver and by authenticated users whose
--   profile gender='female' and verification_status='verified'. Driver can always read own trips.
```

```ts
// schedule.ts (pure)
export const GENERATE_DAYS_AHEAD = 35;
export function departuresFor(trip: { kind: 'one_off' | 'repeating'; departureTime: string; oneOffDate?: string;
  daysOfWeek?: number[]; startDate?: string; endDate?: string | null }, fromDate: string, days: number): Date[]; // UTC instants, Lagos-local schedule, from fromDate inclusive
// post-trip.ts
export type NewTripInput = { kind: 'one_off' | 'repeating'; placeIds: string[]; departureTime: string; oneOffDate?: string;
  daysOfWeek?: number[]; startDate?: string; endDate?: string | null; seatsOffered: number; ratePerKmKobo: number;
  womenOnly: boolean; noSmoking: boolean; hasAc: boolean; quietRide: boolean };
export type PostTripResult = { ok: true; tripId: string } | { ok: false; message: string };
export async function postTrip(deps: { db: SupabaseClient; maps: MapsProvider; now?: () => Date }, driverId: string, input: NewTripInput): Promise<PostTripResult>;
export async function generateInstances(db: SupabaseClient, now?: Date): Promise<number>; // all active trips, next 35 days, idempotent; returns rows inserted
// queries.ts
export async function listDriverTrips(db: SupabaseClient, driverId: string): Promise<DriverTripSummary[]>;
export async function canPostTrips(db: SupabaseClient, userId: string): Promise<{ ok: true; vehicleSeats: number; gender: 'male'|'female' } | { ok: false; message: string }>;
```

`postTrip` rules (first failure wins; exact messages):
1. not verified/approved/active → "Only approved drivers can post trips."
2. 2–6 place ids, all known to `maps.getPlace`, no repeats → "Choose 2 to 6 different stops."
3. time `HH:MM` 00:00–23:59 → "Enter a departure time like 06:45."
4. one_off: date from today (Lagos) to today+60 → "Choose a date within the next 60 days."; repeating: non-empty `daysOfWeek` ⊆ 1..7 → "Choose at least one day."; `startDate` ≥ today; `endDate` null or ≥ startDate → "End date must be after the start date."
5. `1 ≤ seatsOffered ≤ vehicleSeats − 1` → "You can offer at most {n} seats."
6. `isRateAllowed` → "Price must be between ₦28 and ₦48 per km." (numbers from `rateBand` via `formatNaira(kobo)`)
7. `womenOnly` only if driver gender female → "Only women drivers can offer women-only rides."
8. compute legs via `maps.route` → cumulative `km_from_start_m`, `minutes_from_start` (round); insert trip + stops; `generateInstances` for this trip. If the insert fails, nothing partial remains (insert trip, stops, instances via one SQL function `post_trip(jsonb)` or delete the trip on later failure — implementer's call, must be tested).

Form (`new-trip-form.tsx`, client): place search inputs calling a server action `searchPlacesAction(query)`; ordered stop list (add/remove/move up); time; one-off date or weekday checkboxes + start/end date; seats; rate per km shown as ₦ with the band and the suggested ₦40 pre-filled; live "Example: {first}→{last} ≈ {formatNaira(seatPriceKobo(...))} per seat"; women-only checkbox only for female drivers; flags. Outcomes via fixed codes (`trips/messages.ts`). `/drive` lists the driver's trips (stops, time, days, seats, ₦/km, next departure) with "Post a trip".

- [ ] **Step 1: Failing unit tests (schedule):** repeating Mon–Fri 06:45 from `2026-11-27` (Fri) for 7 days → 5 instants: `2026-11-27T05:45Z, 11-30, 12-01, 12-02, 12-03` (all `T05:45:00.000Z`); repeating with `endDate '2026-12-01'` stops there; `startDate` after `fromDate` respected; one_off `2026-12-05` 18:30 → `[2026-12-05T17:30Z]` and `[]` when outside the window; time `00:15` Lagos on `2026-12-01` → `2026-11-30T23:15Z`.
- [ ] **Step 2: Failing integration tests (post-trip):** approved female driver posts repeating Gbagada Phase 2 → Yaba → Marina, Mon–Fri 06:45, 3 seats, 4000 → ok; 3 stops with `km_from_start_m` 0 then increasing; instances = weekdays in next 35 days; running `generateInstances` again inserts 0. Rejections with exact messages for: non-approved user; 1 stop; duplicate stop; seats = vehicle seats; rate 4900; rate 2700; male driver women-only; past one-off date. Failure mid-insert leaves no trip (force by an unknown place id passing step 2 via a stub maps provider whose `route` throws → no `trips` row for the driver). pgTAP: anon sees an active public trip; anon and a verified male do not see a women-only trip; a verified female does; the driver sees own women-only trip; authenticated cannot insert into trips.
- [ ] **Step 3:** Run → FAIL. **Step 4:** Implement migration, schedule, postTrip, generateInstances, script, pages. **Step 5:** Run → PASS; `pnpm build`.
- [ ] **Step 6: Commit** — `feat: drivers post one-off and repeating trips with pickup points`

---

### Task 5: Search

**Files:** Create `supabase/migrations/20261210000002_search.sql`, `src/features/search/search.ts`, `src/app/search/page.tsx`, `src/app/trips/[instanceId]/page.tsx`; Modify `/profile` (link "Find a ride"); Tests `tests/integration/search.test.ts`

**Interfaces — Produces:**

```sql
-- security definer, search_path '', execute granted to service_role only
search_trips(p_from_lat float8, p_from_lng float8, p_to_lat float8, p_to_lng float8,
  p_window_start timestamptz, p_window_end timestamptz, p_radius_m int,
  p_viewer uuid, p_viewer_is_verified_female boolean, p_women_drivers_only boolean, p_now timestamptz)
returns table (instance_id uuid, trip_id uuid, driver_id uuid, departure_at timestamptz,
  pickup_position int, pickup_name text, pickup_at timestamptz, dropoff_position int, dropoff_name text,
  segment_m int, seats_left int, rate_per_km_kobo int, women_only boolean,
  no_smoking boolean, has_ac boolean, quiet_ride boolean)
```

Rules: instance `scheduled`, trip `active`, driver profile `active`; pickup = nearest stop within `p_radius_m` of from; dropoff = nearest stop with greater position within radius of to; `pickup_at = departure_at + minutes_from_start` within the window; `seats_left = seats_offered − count(bookings confirmed, or pending_payment with hold_expires_at > p_now)` > 0 (`bookings` doesn't exist yet: in this task `seats_left = seats_offered`; Task 6 redefines the function with the live count); exclude `driver_id = p_viewer`; exclude `women_only` trips unless `p_viewer_is_verified_female`; when `p_women_drivers_only`, only drivers with gender female. Order by `pickup_at`.

```ts
export type SearchInput = { fromPlaceId: string; toPlaceId: string; date: string; time?: string; womenDriversOnly?: boolean };
export type SearchResult = { instanceId: string; driverName: string /* 'Tunde B.' */; driverPhotoUrl: string | null;
  car: string /* 'Toyota Corolla, silver' */; pickupName: string; pickupAt: Date; dropoffName: string;
  seatsLeft: number; seatPriceKobo: number; bookingFeeKobo: number; womenOnly: boolean; flags: string[]; rating: null };
export async function searchTrips(deps: { db: SupabaseClient; maps: MapsProvider; now?: () => Date },
  viewerId: string | null, input: SearchInput): Promise<{ ok: true; results: SearchResult[] } | { ok: false; message: string }>;
export async function getInstanceDetail(deps, viewerId: string | null, instanceId: string,
  pickupPosition: number, dropoffPosition: number): Promise<InstanceDetail | null>; // same visibility rules; null if not visible
```

Window (Claude's call): with `time`, Lagos `date time` −90 min to +90 min; without, the whole Lagos day. Unknown place → "Choose places from the list."; `womenDriversOnly` honoured only for verified female viewers (ignored otherwise). Results show `rating: null` ("New") until Phase 3. `/search`: from/to place search (server action), date (default today), optional time, "Women drivers only" toggle shown only to verified women; results as cards; each links to `/trips/{instanceId}?p={pickup}&d={dropoff}`. The trip page shows the full card, all stops with times, and booking buttons (Task 6), or "Log in to book" / "Verify your identity to book".

- [ ] **Step 1: Failing integration tests** (seed via service role: approved drivers with trips through `postTrip`, passengers verified directly): Gbagada Phase 2 → Marina at 06:45 finds the trip with pickup "Gbagada Phase 2", dropoff "Marina (CMS)", `seatPriceKobo` = `seatPriceKobo(segment, 4000)`; searching Marina → Gbagada (reverse direction) finds nothing; Yaba → Marina finds it with the shorter segment and lower price; time 09:00 (outside ±90) finds nothing, no time finds it; a stop 3 km away from `from` (Oshodi when the trip has no Oshodi stop) finds nothing; women-only trip invisible to anon and to a verified man, visible to a verified woman; `womenDriversOnly` excludes male drivers for a verified woman and is ignored for a man; the driver does not see own trip; stopped trip / cancelled instance not returned; `getInstanceDetail` returns null for an invisible women-only instance.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `pnpm build`.
- [ ] **Step 5: Commit** — `feat: search rides by pickup and drop-off with women-only rules`

---

### Task 6: Booking holds (day, 1 week, 1 month)

**Files:** Create `supabase/migrations/20261210000003_bookings.sql` (payments, bookings, `create_booking_hold`; replace `search_trips` seat count), `src/features/booking/{quote,start-booking,messages}.ts`, `src/app/checkout/page.tsx`; Modify `src/app/trips/[instanceId]/page.tsx` (buttons); Tests `tests/integration/booking.test.ts`, pgTAP additions

**Interfaces — Produces:**

```sql
payments(id uuid pk default gen_random_uuid(), reference text not null unique, passenger_id uuid not null references profiles on delete cascade,
  amount_kobo bigint not null check (amount_kobo > 0), provider text not null,
  status text not null default 'initialized' check (status in ('initialized','success','failed')),
  failure_reason text, created_at timestamptz not null default now(), paid_at timestamptz)
bookings(id uuid pk default gen_random_uuid(), payment_id uuid not null references payments on delete cascade,
  trip_instance_id uuid not null references trip_instances on delete cascade, passenger_id uuid not null references profiles on delete cascade,
  pickup_position int not null, dropoff_position int not null, segment_m int not null,
  seat_price_kobo bigint not null, booking_fee_kobo bigint not null,
  status text not null default 'pending_payment' check (status in ('pending_payment','confirmed','expired','payment_failed','refund_due')),
  hold_expires_at timestamptz not null, created_at timestamptz not null default now())
-- partial unique index: one live booking per passenger per instance:
--   unique (trip_instance_id, passenger_id) where status in ('pending_payment','confirmed')
-- RLS select: passenger sees own payments/bookings; driver sees bookings on own trips (via instance→trip)
create_booking_hold(p_reference text, p_passenger uuid, p_provider text, p_now timestamptz, p_hold_minutes int, p_items jsonb)
  returns uuid  -- payment id
-- p_items: [{instance_id, pickup_position, dropoff_position, segment_m, seat_price_kobo, booking_fee_kobo}]
-- locks the instance rows FOR UPDATE in instance_id order; for each: instance scheduled and departing after p_now,
-- live seat count (confirmed + pending_payment with hold_expires_at > p_now) < seats_offered,
-- passenger has no live booking on it; then inserts payment (amount = sum) + bookings with hold_expires_at = p_now + hold.
-- raises exception 'FULL' / 'ALREADY_BOOKED' / 'DEPARTED' on failure (whole call rolls back). service_role only.
```

```ts
export type BookingPeriod = 'day' | 'week' | 'month';           // week = next 7 days, month = next 30 days (Claude's call)
export type QuoteLine = { instanceId: string; departureAt: Date; pickupAt: Date; seatPriceKobo: number; bookingFeeKobo: number };
export type Quote = { tripId: string; pickupPosition: number; dropoffPosition: number; period: BookingPeriod;
  lines: QuoteLine[]; skipped: Array<{ departureAt: Date; reason: 'full' | 'already_booked' }>; totalKobo: number };
export async function quoteBooking(deps: { db; now?: () => Date }, passengerId: string,
  input: { instanceId: string; pickupPosition: number; dropoffPosition: number; period: BookingPeriod }): Promise<{ ok: true; quote: Quote } | { ok: false; message: string }>;
export async function startBooking(deps: { db; payments: PaymentProvider; now?: () => Date }, passengerId: string,
  input: { instanceId: string; pickupPosition: number; dropoffPosition: number; period: BookingPeriod; expectedTotalKobo: number })
  : Promise<{ ok: true; reference: string; authorizationUrl: string } | { ok: false; message: string }>;
```

Rules: passenger verified ("Verify your identity to book."); not the driver ("You can't book your own trip."); instance visible per women-only rules (else "This ride isn't available."); `day` = that instance only; `week`/`month` = all scheduled instances of the same trip departing from the chosen instance's departure through +7 / +30 days, minus full ones and ones already booked (listed in `skipped`); no bookable lines → "There are no seats left in that period."; prices recomputed server-side from stops and the trip's rate (never from the client); `startBooking` recomputes the quote and if `totalKobo !== expectedTotalKobo` → "Prices or seats changed. Please review again."; reference = `ss_` + 24 hex chars from `randomUUID`; calls `create_booking_hold` then `payments.initializeCharge`. Task 6 creates `src/features/booking/payments/provider.ts` with the full `PaymentProvider` interface shown in Task 7, and a fake whose `initializeCharge` returns `${APP_URL}/dev/pay/${reference}` (add `APP_URL` to env here); Task 7 adds `verifyCharge`, the signature helpers and the rest. DB errors map: `FULL` → "This ride just filled up.", `ALREADY_BOOKED` → "You already have a seat on this ride.", `DEPARTED` → "This ride has already left."

`/checkout?i=&p=&d=&period=` (requires verified): shows the quote — each date/time, seat price, ₦100 fee, total, and skipped dates with reason — and a "Pay {total}" form posting `startBooking`, redirecting to `authorizationUrl`. Trip page buttons: "Book this ride", and for repeating trips "Book 1 week", "Book 1 month".

- [ ] **Step 1: Failing integration tests:** day booking → payment `initialized` with amount = seat + 10000, one `pending_payment` booking with `hold_expires_at = now + 15 min`; week booking on a Mon–Fri trip from Monday → 5 lines, total = 5 × (seat + fee); month → lines for all scheduled instances in 30 days; one full day inside the week appears in `skipped` as `full` and is not charged; already-booked day appears as `already_booked`; price tampering: `expectedTotalKobo` off by 1 → "Prices or seats changed…"; **concurrency:** instance with 1 seat left, two passengers call `startBooking` via `Promise.all` → exactly one ok, the other "This ride just filled up."; expired hold (now + 16 min) frees the seat for another passenger; booking own trip rejected; unverified rejected; man booking a women-only trip → "This ride isn't available."; departed instance → "This ride has already left." pgTAP: passenger sees own bookings only; driver sees bookings on own trip; `authenticated` cannot execute `create_booking_hold`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (replace `search_trips` so `seats_left` uses live bookings; Task 5 tests must still pass). **Step 4:** Run → PASS; `pnpm build`.
- [ ] **Step 5: Commit** — `feat: seat holds for day, week and month bookings`

---

### Task 7: Payment, confirmation and ledger

**Files:** Modify `supabase/migrations/20261210000003_bookings.sql` (ledger, fake charges, `confirm_payment`); Create `src/features/booking/payments/{fake-provider,get-provider,signature}.ts` (complete), `src/features/booking/confirm-payment.ts`, `src/app/api/payments/webhook/route.ts`, `src/app/dev/pay/[reference]/page.tsx`, `src/app/bookings/return/page.tsx`, `src/app/bookings/page.tsx`; Modify `src/lib/env.ts` (`PAYMENT_PROVIDER: z.enum(['fake'])`, `PAYMENT_SECRET_KEY: z.string().min(16)`, `APP_URL: z.string().url().default('http://localhost:3000')`), `scripts/db-env.ts` (generate `PAYMENT_SECRET_KEY` once, keep on rerun); Tests `tests/unit/signature.test.ts`, `tests/integration/payment.test.ts`

**Interfaces — Produces:**

```ts
// payments/provider.ts
export type ChargeStatus = 'success' | 'failed' | 'pending';
export interface PaymentProvider {
  readonly name: string;
  initializeCharge(input: { reference: string; amountKobo: number; passengerId: string; callbackUrl: string }): Promise<{ authorizationUrl: string }>;
  verifyCharge(reference: string): Promise<{ status: ChargeStatus; amountKobo: number } | { status: 'not_found' }>;
}
export function getPaymentProvider(db: SupabaseClient): PaymentProvider;   // fake needs db for fake_payment_charges
// signature.ts — same scheme as Paystack: hex HMAC-SHA512 of the raw body with the secret key
export function signWebhook(rawBody: string, secret: string): string;
export function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string): boolean; // timing-safe
// confirm-payment.ts
export type ConfirmOutcome = { status: 'confirmed' | 'partially_refund_due' | 'refund_due' | 'failed' | 'pending' | 'already_processed' };
export async function confirmPayment(deps: { db: SupabaseClient; payments: PaymentProvider; now?: () => Date }, reference: string): Promise<ConfirmOutcome>;
```

```sql
fake_payment_charges(reference text primary key, amount_kobo bigint not null,
  status text not null check (status in ('success','failed')), created_at timestamptz not null default now())  -- no client access
ledger_entries(id uuid pk default gen_random_uuid(), txn_id uuid not null, account text not null
  check (account in ('paystack_cash','driver_payable','platform_fees','refund_payable')),
  driver_id uuid references profiles on delete set null, booking_id uuid references bookings on delete set null,
  payment_id uuid not null references payments on delete cascade,
  debit_kobo bigint not null default 0, credit_kobo bigint not null default 0,
  check (debit_kobo >= 0 and credit_kobo >= 0 and (debit_kobo = 0) <> (credit_kobo = 0)),
  created_at timestamptz not null default now())   -- no client access
confirm_payment(p_reference text, p_paid_amount_kobo bigint, p_now timestamptz) returns text
-- locks the payment row; if status <> 'initialized' → 'already_processed';
-- if p_paid_amount_kobo <> amount_kobo → status 'failed', failure_reason 'amount_mismatch', bookings 'payment_failed' → 'failed';
-- else status 'success', paid_at; for each pending booking (instance locked FOR UPDATE): if hold still valid, or a seat is free now
-- → 'confirmed', else → 'refund_due'; then posts ONE balanced txn: debit paystack_cash = amount;
-- per confirmed: credit driver_payable seat_price (driver_id set) + credit platform_fees booking_fee;
-- per refund_due: credit refund_payable seat_price + booking_fee. Returns 'confirmed' | 'partially_refund_due' | 'refund_due'.
-- asserts sum(debits) = sum(credits) for the txn before commit. service_role only.
mark_payment_failed(p_reference text) returns void   -- initialized → failed; bookings → payment_failed
```

`confirmPayment`: `verifyCharge` → `pending`/`not_found` → `{status:'pending'}` (no change); `failed` → `mark_payment_failed` → `failed`; `success` → `confirm_payment(reference, amountKobo)`.
Fake provider: `initializeCharge` → `${APP_URL}/dev/pay/${reference}`; `verifyCharge` reads `fake_payment_charges` (missing → `pending`).
`/dev/pay/[reference]` (404 unless `PAYMENT_PROVIDER === 'fake'`; requires the payment's own passenger): shows amount and "Pay (test)" / "Fail (test)". Pay → server action inserts `fake_payment_charges` success, builds `{"event":"charge.success","data":{"reference","amount","status":"success"}}`, POSTs it to `${APP_URL}/api/payments/webhook` with header `x-paystack-signature`, then redirects to `/bookings/return?reference=`. Fail → inserts failed charge + webhook `charge.failed`, redirect likewise.
Webhook route: raw text body; bad/missing signature → 401; valid → `confirmPayment(reference)` for `charge.success`/`charge.failed`, respond 200 (also 200 for unknown events/references, so the provider doesn't retry forever).
`/bookings/return?reference=` (requires the payment's passenger): calls `confirmPayment` (idempotent) then shows status from the database: confirmed rides list; "Payment failed — no money was taken." ; "Some rides filled up before your payment arrived; ₦X will be refunded." (refund processing is Phase 3); "Waiting for payment confirmation…" with a refresh link. `/bookings`: upcoming confirmed bookings (date/time Lagos, pickup → drop-off, driver "Tunde B.", car, price) and past ones; link "Message driver" (Task 8 adds the target).

- [ ] **Step 1: Failing unit tests:** `signWebhook` deterministic hex length 128; `verifyWebhookSignature` true for the right signature, false for tampered body, wrong secret, `null`, and a signature of different length (no throw).
- [ ] **Step 2: Failing integration tests:** happy path: hold → fake charge success → `confirmPayment` → `confirmed`; bookings confirmed; ledger for the txn: debit paystack_cash = total, credits driver_payable = Σseat, platform_fees = Σfee, Σdebit = Σcredit; **idempotency:** calling `confirmPayment` twice and in parallel (`Promise.all` ×3) → one `confirmed`, rest `already_processed`, exactly one ledger txn; **late payment, seat gone:** hold at t0, passenger B takes the last seat at t0+16min, A's payment confirmed at t0+17min → A's booking `refund_due`, outcome `refund_due`, ledger credits refund_payable; **late payment, seat still free** → `confirmed`; amount mismatch → `failed`, bookings `payment_failed`; fake failed charge → `failed`, seat released (another passenger can hold it); pending (no charge yet) → `pending`, nothing changes; webhook route via `fetch` against `pnpm dev`/route handler call: valid signature → 200 and booking confirmed; bad signature → 401 and nothing changes (call the route handler function directly with a `Request` if starting the server in tests is impractical — implementer's call, note it).
- [ ] **Step 3:** Run → FAIL. **Step 4:** Implement. **Step 5:** Run → PASS; `pnpm build`.
- [ ] **Step 6: Commit** — `feat: payment confirmation with webhook signature check and double-entry ledger`

---

### Task 8: Chat with masking

**Files:** Create `supabase/migrations/20261210000004_chat.sql`, `src/features/chat/{mask,chat,actions}.ts`, `src/app/messages/page.tsx`, `src/app/messages/[id]/page.tsx` + `thread.tsx` (client, realtime), `src/app/admin/chat-flags/page.tsx`; Modify the trip page ("Message driver"), `/bookings` ("Message driver" per booking), `/profile` (link "Messages"); the driver-side link is added by Task 9; Tests `tests/unit/mask.test.ts`, `tests/integration/chat.test.ts`, pgTAP additions

**Interfaces — Produces:**

```sql
conversations(id uuid pk default gen_random_uuid(), trip_id uuid not null references trips on delete cascade,
  passenger_id uuid not null references profiles on delete cascade, driver_id uuid not null references profiles on delete cascade,
  created_at timestamptz not null default now(), last_message_at timestamptz, unique (trip_id, passenger_id))
messages(id uuid pk default gen_random_uuid(), conversation_id uuid not null references conversations on delete cascade,
  sender_id uuid not null references profiles on delete cascade, body text not null check (char_length(body) between 1 and 1000),
  flagged boolean not null default false, flag_reasons text[] not null default '{}', created_at timestamptz not null default now())
-- RLS select: participants only (passenger_id or driver_id = auth.uid()); no client writes;
-- alter publication supabase_realtime add table messages;
```

```ts
// mask.ts (pure, no server-only)
export type MaskReason = 'phone_or_account' | 'email' | 'off_app';
export function maskMessage(text: string): { body: string; flagged: boolean; reasons: MaskReason[] };
export const OFF_APP_WARNING = 'For your safety, keep chat and payment in SeatShare. Phone numbers and account details are hidden, and refunds only cover rides booked here.';
// chat.ts
export async function openConversation(db, userId: string, tripId: string): Promise<{ ok: true; conversationId: string } | { ok: false; message: string }>;
export async function sendMessage(deps: { db; now?: () => Date }, userId: string, conversationId: string, text: string): Promise<{ ok: true; flagged: boolean } | { ok: false; message: string }>;
export async function listConversations(db, userId: string): Promise<ConversationSummary[]>;   // other party 'Tunde B.', trip route, last message, unread not needed
export async function listFlaggedSenders(db, now?: Date): Promise<Array<{ userId: string; name: string; count: number; lastAt: Date }>>; // ≥3 flagged in 7 days
```

Masking (exact): any run of ≥10 digits where digits may be separated by single spaces, dashes, dots, slashes or brackets, optionally starting with `+` (regex shape `\+?\d(?:[\s.\-\/()]?\d){9,}`) → `[number hidden]`, reason `phone_or_account`; emails → `[email hidden]`, reason `email`; case-insensitive phrases flag `off_app` without changing text: "pay me directly", "pay directly", "pay cash", "transfer to my account", "send to my account", "my account number", "call me", "whatsapp", "my number". `flagged` = any reason. Text trimmed; empty → "Type a message."; > 1000 chars → "Messages can be up to 1000 characters."
`openConversation`: user verified ("Verify your identity to chat."); trip visible to them (women-only rules) else "This ride isn't available."; the driver can't open one with themselves; returns existing or creates. `sendMessage`: sender is a participant; conversation open = trip `active` OR passenger has a booking on the trip whose instance departed less than 24 h ago (else "This chat has closed."); stores masked body; updates `last_message_at`. Thread page shows `OFF_APP_WARNING` once at the top and again under any of the viewer's own flagged messages; renders new messages via Supabase Realtime `postgres_changes` on `messages` filtered by `conversation_id` (falls back to page refresh after sending). `/admin/chat-flags` (requireAdmin): name, flagged count in 7 days, last flagged time.

- [ ] **Step 1: Failing unit tests (mask):** `'call me on 0803 123 4567'` → body `'call me on [number hidden]'`, reasons include `phone_or_account` and `off_app`; `'0-8-0-3-1-2-3-4-5-6-7'` → `'[number hidden]'`; `'+234 803 123 4567'` → `'[number hidden]'`; `'acct 0123456789 GTB'` → `'acct [number hidden] GTB'`; `'ada@example.com'` → `'[email hidden]'`; `'pay me directly'` unchanged text, flagged `off_app`; `'I will be at the gate in 5 minutes, bus stop 12'` unchanged, not flagged; `'Plate KJA 123 AB'` not flagged; `'WhatsApp me'` flagged.
- [ ] **Step 2: Failing integration tests:** passenger opens conversation on a trip and sends; driver replies; stored body masked and `flagged` true for a phone; unverified user can't open; a third user can't send into it ("This chat has closed." is not the message for that — non-participant → "This chat isn't available."); stopped trip with no recent booking → "This chat has closed."; stopped trip with a booking that departed 2 h ago → still open; `listFlaggedSenders` returns a sender with 3 flagged messages in 7 days and not one with 2. pgTAP: participant reads messages; non-participant reads 0; authenticated cannot insert messages.
- [ ] **Step 3:** Run → FAIL. **Step 4:** Implement. **Step 5:** Run → PASS; `pnpm build`.
- [ ] **Step 6: Commit** — `feat: in-app chat with phone, account and email masking`

---

### Task 9: Driver trip view and Phase 2 end-to-end

**Files:** Create `src/app/drive/trips/[id]/page.tsx`, `tests/e2e/phase2.spec.ts`; Modify `src/features/trips/queries.ts` (`getDriverTripDetail`), `tests/e2e/global-setup.ts` (reserve and clean `+2348000000005`, `+2348000000006`; delete their trips, bookings, payments, ledger rows, conversations via the delete-user core/cascades), `supabase/config.jsonc` (test_otp for 2348000000005 and 2348000000006 → `123456`), `README.md` (Phase 2 commands: `pnpm trips:generate`, fake checkout)

**Interfaces — Produces:**

```ts
export async function getDriverTripDetail(db, driverId: string, tripId: string): Promise<DriverTripDetail | null>;
// upcoming instances (next 14 days): departure (Lagos), seats offered/booked, confirmed passengers as 'Ada O.' with pickup → drop-off and a link to the conversation (if one exists)
```

- [ ] **Step 1: Write the e2e scenario** (`phase2.spec.ts`; setup seeds via service role, guarded local like global-setup): driver `08000000005` = verified approved female driver "Bisi Lawal" with a Honda Civic, 5 seats; passenger `08000000006` = verified female "Ada Okafor". Driver logs in → `/drive/new` → stops Gbagada Phase 2, Yaba (Sabo), Marina (CMS); repeating Mon–Fri 06:45; 3 seats; ₦40/km → `/drive` shows the trip. Passenger logs in → `/search` from Gbagada Phase 2 to Marina, next weekday, 06:45 → sees "Bisi L." with the price → opens the trip → "Book 1 week" → checkout shows 5 rides (or the remaining weekdays in 7 days) and the total → Pay → fake checkout "Pay (test)" → return page shows "confirmed" → `/bookings` lists the rides. Passenger messages the driver "Call me on 0803 123 4567" → thread shows "[number hidden]" and the safety warning. Driver opens `/drive/trips/{id}` → sees "Ada O." booked on the first instance and opens the conversation → sees the masked message.
- [ ] **Step 2:** `pnpm db:reset && pnpm test:e2e --trace off` → all Phase 1 and Phase 2 e2e pass; run `pnpm test:e2e --trace off` again → pass.
- [ ] **Step 3:** Full check: `pnpm lint && pnpm typecheck && pnpm test && pnpm db:test && pnpm build` → green.
- [ ] **Step 4: Commit** — `test: phase 2 end-to-end journey and driver trip view`

---

## Later phases (separate plans)

- Phase 3 — trip day: boarding codes, live tracking, share link, emergency button, payouts after 2 h from `driver_payable`, refunds (`refund_payable`, cancellations), ratings and reports, "approve each request" mode, push/SMS notifications.
- Phase 4 — company groups, subsidies, billing.
- Phase 5 — real Google Maps, Paystack, Prembly/Smile ID, SMS adapters; admin settings UI; scheduled `trips:generate`; deploy.
