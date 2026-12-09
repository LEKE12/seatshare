# Pilot Ready Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the owner supply and demand numbers per Lagos route, an installable app (so iPhone push works), a `pnpm phone` command for real-phone testing, and the two owner decisions built in.

**Architecture:**
- **Searches:** each passenger search writes an anonymous row (`search_events`): from-area, to-area and the outcome. Repeat searches are suppressed in memory.
- **Areas:** a fixed TS list maps a point to a named area. The same function serves searches (at write time) and trips (at report time).
- **`/admin/routes`:** aggregates per-instance supply rows from a SQL function together with `search_events` in TS, and has a CSV route.
- **PWA:** the manifest, icons and an iOS-only install card.
- **`pnpm phone`:** a Node script that runs two Cloudflare quick tunnels and `next dev` with the browser-facing URLs overridden.

**Tech Stack:** Next.js 16.4.6 (App Router), React 19, TypeScript, Supabase local (Postgres, pgTAP), Vitest, Playwright, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-09-pilot-ready-design.md` (parent: `docs/superpowers/specs/2026-12-01-lagos-rideshare-design.md`).

## Global Constraints

**Next.js:**
- Read the relevant guide in `node_modules/next/dist/docs/` before writing code (AGENTS.md).
- For this plan that means: `01-app/02-guides/progressive-web-apps.md`, `01-app/03-api-reference/05-config/01-next-config-js/allowedDevOrigins.md`, and the `metadata/manifest` file-convention doc.

**Database:**
- Every new or redefined SQL function is `security definer`, `set search_path = ''`, and `revoke all … from public, anon, authenticated; grant execute … to service_role`.
- Each function gets a pgTAP privilege assert in `supabase/tests/pilot_test.sql`.
- Redefine a function only from its latest body, and name that file in a comment.
- New tables have RLS enabled, with no policies; access is service role only.

**Environment:**
- Before any `supabase` command, run `export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`.
- Run `pnpm db:reset` before each e2e spec.
- Playwright: Chromium is preinstalled. Never run `playwright install`, and pass `--trace off`.

**Privacy:** `search_events` never stores a user id, phone, IP, coordinates or free text (spec §4, §7.2).

**Times:** all buckets use Lagos time (UTC+1, no daylight saving). Use the helpers in `src/lib/time/lagos.ts`.

**Fixed values:**

| Rule | Value |
|---|---|
| Area match radius | 4 km; otherwise the area is `"Other"` |
| Repeat window | 10 minutes |
| Retention | 6 months |
| Morning rush | 05:00–10:00 (hour 5 ≤ h < 10) |
| Evening rush | 15:00–20:00 (hour 15 ≤ h < 20) |
| Default period | last 7 days |
| Install card hidden after dismissing | 30 days |

**Booked seats** are bookings in status `confirmed`, `boarded`, `not_boarded`, `completed` or `no_show`, with one booking per seat. Cancelled instances (`status = 'cancelled'`) are excluded from supply.

**Commits:** run `git -c user.name=Claude -c user.email=noreply@anthropic.com commit`. The message ends with:
```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01UJMBynABkjAnMCFK7iUdHg
```

**Gate per task:** `pnpm lint`, `pnpm typecheck`, and the task's tests pass.

## Review Focus

1. **A failed write must not break search.** When the `search_events` insert errors, or `recordSearch` throws, `/search` still renders results. Pinned in Task 2.
2. **The search page re-renders on refresh, back and prefetch.** The same viewer and the same from-area, to-area and hour within 10 minutes must write exactly one row. A different hour or route writes a new row. Pinned in Task 2.
3. **Seats left at 0 are "full", not "found".** With matching trips that are all full, no result card shows (as today) and the outcome is `full`. Pinned in Task 2.
4. **Empty or odd periods on `/admin/routes`.** A `since` date in the future, an invalid date, or no data must give an empty table with "No data for this period", not a crash. Full % with 0 seats offered shows "—". Pinned in Task 3.
5. **The install card shows only to iPhone or iPad Safari** when not opened from the Home Screen, and never to desktop or Android. Pinned in Task 5.

---

### Task 1: Areas, search record table, and supply query

**Files:**
- Create: `src/features/metrics/areas.ts`
- Create: `supabase/migrations/20270201000001_pilot_metrics.sql`
- Create: `supabase/tests/pilot_test.sql`
- Modify: `src/lib/supabase/database.types.ts` (regenerate, or add the new table and functions by hand to match)
- Test: `tests/unit/areas.test.ts`

**Interfaces:**
- Produces:
  - `export type Area = { id: string; name: string; lat: number; lng: number }`
  - `export const AREAS: readonly Area[]`
  - `export const OTHER_AREA = 'Other'`
  - `export const AREA_RADIUS_M = 4000`
  - `export function areaFor(lat: number, lng: number): string`, which returns the nearest area's `name` within 4 km, else `'Other'`
- Produces in SQL:
  - table `public.search_events (id bigint generated always as identity primary key, searched_at timestamptz not null, from_area text not null, to_area text not null, wanted_hour int check (wanted_hour between 0 and 23), outcome text not null check (outcome in ('found','full','none')), company_only boolean not null default false)`
    - Index on `searched_at`.
    - `wanted_hour` is null when no time was searched.
  - `public.route_supply(p_from timestamptz, p_to timestamptz)` returns table `(instance_id uuid, departure_at timestamptz, seats_offered int, seats_booked int, first_lat float8, first_lng float8, last_lat float8, last_lng float8)`
    - Covers instances with `departure_at >= p_from and departure_at < p_to and status <> 'cancelled'`.
    - First stop = min `position`, last stop = max `position`; coordinates come from `extensions.st_y/st_x` of `location::geometry`.
  - `public.purge_search_events(p_now timestamptz) returns int`: deletes rows with `searched_at < p_now - interval '6 months'` and returns the count.
  - `public.search_trips`, redefined from its latest body in `20261230000003_group_trips.sql`. The only change is removing the `and i.seats_offered - live.n > 0` filter, so full instances are returned with `seats_left = 0`. Its signature is unchanged.

- [ ] **Step 1: Write the failing unit test** `tests/unit/areas.test.ts`:
  - `areaFor` on each of the 15 points in `LAGOS_PLACES` (`src/features/maps/places.ts`) returns a name other than `'Other'`.
  - `areaFor(6.556, 3.388)` is `'Gbagada'`.
  - `areaFor(6.4517, 3.3896)` is `'Marina'`.
  - `areaFor(6.43, 3.421)` is `'Victoria Island'`.
  - `areaFor(7.3775, 3.947)` (Ibadan) is `'Other'`.
  - A point 3.9 km due north of an area centre maps to that area; at 4.1 km it is `'Other'`, provided no other centre is within 4 km.
  - `AREAS` has between 15 and 22 entries with unique names.

- [ ] **Step 2: Run it.** `pnpm vitest run tests/unit/areas.test.ts`. Expected: FAIL, the module is not found.

- [ ] **Step 3: Implement `areas.ts`.**
  - Area names, exactly: Ikeja, Maryland, Gbagada, Oshodi, Yaba, Surulere, Obalende, Marina, Ikoyi, Victoria Island, Lekki Phase 1, Ajah, Ikorodu, Festac, Magodo, Ojota, Ketu, Lekki–Chevron, Apapa.
  - Centres: use the matching `LAGOS_PLACES` coordinates where they exist, and well-known centres for the rest.
  - Distance: haversine. On a tie, the first match in the list wins.

- [ ] **Step 4: Run it.** Expected: PASS.

- [ ] **Step 5: Write the migration and pgTAP tests** in `supabase/tests/pilot_test.sql`:
  - Privilege asserts for `route_supply`, `purge_search_events` and `search_trips`.
  - `search_events` has RLS on, and anon/authenticated can neither select nor insert.
  - `route_supply` returns a seeded instance with its booked count, and excludes a cancelled instance.
  - `purge_search_events` deletes a row dated 6 months and 1 day back, keeps one dated 5 months back, and returns 1.
  - `search_trips` returns a seeded full instance with `seats_left = 0`.
  - Seed inside the test transaction, following the `phase5_test.sql` style.

- [ ] **Step 6: Apply and test.** Run `pnpm db:reset && pnpm db:test`. Expected: all pass. Then run `pnpm vitest run tests/integration/search.test.ts`. Expected: it fails only where a full trip is now returned; leave that for Task 2 and note it in the report.

- [ ] **Step 7: Commit:** `feat: lagos areas, search_events table, route supply query`

### Task 2: Search outcome, anonymous recording, retention job

**Files:**
- Modify: `src/features/search/search.ts`
- Create: `src/features/metrics/record-search.ts`
- Create: `src/features/jobs/purge-search-events.ts`
- Modify: `src/features/jobs/run.ts` (append the job to the end of `JOBS`)
- Modify: `src/app/search/page.tsx`
- Test: `tests/integration/search.test.ts` (extend), `tests/integration/record-search.test.ts`

**Interfaces:**
- Consumes: `areaFor`, `search_events`, `purge_search_events`, and `search_trips` returning full rows (Task 1).
- Produces:
  - `searchTrips(...)` now resolves `{ ok: true; results: SearchResult[]; outcome: 'found' | 'full' | 'none'; from: { lat: number; lng: number }; to: { lat: number; lng: number } } | { ok: false; message: string }`.
    - `results` keeps only rows with `seatsLeft > 0`.
    - `outcome` is `found` if any result remains, `full` if rows came back but all had 0 seats, and `none` if no rows came back.
  - `recordSearch(deps: { db: SupabaseClient; now?: () => Date }, e: { viewerKey: string; from: { lat: number; lng: number }; to: { lat: number; lng: number }; date: string; time?: string; outcome: 'found' | 'full' | 'none'; companyOnly: boolean }): Promise<void>`. It never throws.
    - The repeat key is `viewerKey|fromArea|toArea|date|wantedHour`, held in a module-level `Map` with a 10-minute expiry. It is pruned on each call and capped at 10 000 entries.
    - `wanted_hour` = the hour of `time`, or null when there is no time.
    - Errors are logged with `console.error` and swallowed.
  - `export function resetSearchRepeatsForTests(): void`
  - `purgeSearchEventsJob: Job` (name `'purge-search-events'`). It calls `purge_search_events` and returns the count.
- On `/search`, the page calls `recordSearch` only when `outcome.ok`. `viewerKey` is `viewerId ?? the first x-forwarded-for address ?? 'anon'`. It is used only in memory and never written.

- [ ] **Step 1: Write the failing tests.**
  - In `search.test.ts`: with an instance whose seats are all booked, `searchTrips` returns `results: []` and `outcome: 'full'`. With no instances, it returns `'none'`. With one with seats, it returns `'found'`. Existing assertions keep passing.
  - In `record-search.test.ts`, calling `resetSearchRepeatsForTests()` in `beforeEach`:
    - Two calls with the same key 9 minutes apart (injected `now`) write 1 row. At 11 minutes apart they write 2.
    - A different `time` hour writes a new row.
    - The row has `from_area 'Gbagada'`, `to_area 'Marina'`, `wanted_hour 7` for `time '07:30'`, and `null` for no time.
    - A db stub whose insert returns an error resolves without throwing.
    - No column of the written row contains the `viewerKey` string.
  - Job test: `purgeSearchEventsJob.run` deletes an 7-month-old row and returns 1.

- [ ] **Step 2: Run.** `pnpm vitest run tests/integration/search.test.ts tests/integration/record-search.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** `searchTrips` outcome, `recordSearch`, the job, and the page wiring. The page's `EmptyState` copy stays "No rides found" for both `full` and `none`.

- [ ] **Step 4: Run** those tests, then `pnpm test`. Expected: PASS. Run `pnpm db:reset && pnpm exec playwright test tests/e2e/phase2.spec.ts --trace off`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat: record anonymous search demand with outcome`

### Task 3: Admin Routes page and CSV

**Files:**
- Create: `src/features/metrics/routes-report.ts`
- Create: `src/app/admin/routes/page.tsx`
- Create: `src/app/admin/routes/export/route.ts`
- Modify: `src/app/admin/layout.tsx` (add `['/admin/routes', 'Routes']` to `LINKS` after `Money`)
- Test: `tests/unit/routes-report.test.ts`, `tests/integration/routes-report.test.ts`, `tests/e2e/pilot.spec.ts`

**Interfaces:**
- Consumes: `areaFor`, `OTHER_AREA`, `route_supply`, and the `search_events` rows (Tasks 1–2). From `src/features/companies/reports.ts` it uses `csvText` and `csvNaira`, plus its escaping style.
- Produces:
  - `export type Period = { kind: 'last7' } | { kind: 'last30' } | { kind: 'since'; date: string }`
  - `export type Band = 'all' | 'morning' | 'evening'`
  - `export type RouteRow = { route: string; fromArea: string; toArea: string; trips: number; seatsOffered: number; seatsBooked: number; fullPct: number | null; searches: number; noCar: number; full: number; none: number }`
  - `export function parseFilters(sp: { period?: string; since?: string; band?: string }, now: Date): { period: Period; band: Band; from: Date; to: Date }`
    - Invalid or missing input falls back to `last7`/`all`.
    - `since` must be a real date and not in the future, or it falls back to `last7`.
    - `to` = `now`.
    - `from` = `now` minus 7 or 30 days, or the Lagos midnight of `since`.
  - `export function inBand(hour: number | null, band: Band): boolean`. Null is true only for `'all'`.
  - `export function aggregateRoutes(supply: SupplyRow[], searches: SearchEventRow[], band: Band): RouteRow[]`
    - Trips use their Lagos departure hour for the band. Searches use `wanted_hour`.
    - `fullPct` = `Math.round(100 * booked / offered)`, or `null` when offered is 0.
    - Sort by `noCar` desc, then `searches` desc, then `route` asc.
    - Any row with `'Other'` on either side goes after all named rows, in the same order among themselves.
  - `export async function buildRoutesReport(db: SupabaseClient, f: ReturnType<typeof parseFilters>): Promise<RouteRow[]>`
    - Searches are selected by `searched_at` in `[from, to)`.
    - Supply comes from `route_supply(from, to)`.
  - `export const ROUTES_CSV_HEADER = 'route,trips,seats_offered,seats_booked,full_pct,searches,no_car,no_car_full,no_car_none'`
  - `export function routesCsv(rows: RouteRow[]): string`
  - `export function routesFilename(f: ReturnType<typeof parseFilters>, now: Date): string`, giving `seatshare-routes-<lagos date of from>-to-<lagos date of now>.csv`
- The page reads `period`, `since` and `band` from GET query params (a plain GET form like `/search`).
  - Period select: Last 7 days / Last 30 days / Since + date input.
  - Time-of-day select: All day / Morning rush (5–10am) / Evening rush (3–8pm).
  - A summary line: `Totals: <trips> trips · <offered> seats · <booked> booked · <searches> searches · <noCar> with no car`.
  - The table follows the spec §7.3 sketch, with route as `from → to`.
  - Full % shows `—` for null.
  - An empty state reads "No data for this period".
  - A "Download CSV" link goes to `/admin/routes/export?<same params>`.
- The export route uses the same guard as other admin data: non-admins get 403. Use the `requireAdmin` semantics from `src/lib/auth/guards`, returning a `Response`, not a redirect. Headers follow `src/app/company/export/route.ts`.

- [ ] **Step 1: Write the failing unit tests** (`routes-report.test.ts`):
  - `parseFilters({}, now)` → `last7`/`all`, with `from` = now − 7 days.
  - `{period:'since', since:'2099-01-01'}` → `last7`.
  - `{period:'since', since:'2026-02-30'}` → `last7`.
  - `{band:'bogus'}` → `all`.
  - `inBand(5,'morning')` true; `inBand(10,'morning')` false; `inBand(15,'evening')` true; `inBand(20,'evening')` false; `inBand(null,'morning')` false; `inBand(null,'all')` true.
  - `aggregateRoutes` merges a supply row and searches on the same route into one row. It counts `noCar = full + none`. It gives `fullPct` null with 0 offered. It sorts as specified, with `Other` rows last. With `'morning'`, it keeps an 08:00 Lagos departure (07:00Z) and drops an 11:00 Lagos departure.
  - `routesCsv` starts with `ROUTES_CSV_HEADER`, escapes a route containing a comma, and writes an empty `full_pct` for null.

- [ ] **Step 2: Write the failing integration test** (`tests/integration/routes-report.test.ts`):
  - Seed a trip Gbagada → Marina with 3 seats and 2 bookings, plus 2 `search_events` on that route (one `none`, one `found`).
  - `buildRoutesReport` returns a row with `trips 1, seatsOffered 3, seatsBooked 2, fullPct 67, searches 2, noCar 1`.

- [ ] **Step 3: Run both.** Expected: FAIL.

- [ ] **Step 4: Implement** `routes-report.ts`, the page, the export route and the nav link.

- [ ] **Step 5: Write the e2e test** `tests/e2e/pilot.spec.ts` "search shows on admin routes":
  1. Log in as `08000000006` (spare) and search from Gbagada to Marina for a date with no trips.
  2. Log in as admin `08000000004`. Seed the admin the way `admin-settings.spec.ts` does.
  3. Open `/admin/routes`. The row `Gbagada → Marina` shows `1` in No car.
  4. "Download CSV" responds 200 with `text/csv`.
  5. A non-admin requesting `/admin/routes/export` gets 403.

- [ ] **Step 6: Run.** `pnpm test`, then `pnpm db:reset && pnpm exec playwright test tests/e2e/pilot.spec.ts --trace off`. Expected: PASS.

- [ ] **Step 7: Commit:** `feat: admin routes page with supply and demand per route`

### Task 4: Owner decisions — cap freed by a refund before release; suspended companies not invoiced

**Files:**
- Create: `supabase/migrations/20270201000002_cap_refund_before_release.sql`
- Modify: `supabase/tests/pilot_test.sql`
- Test: `tests/integration/subsidy-release.test.ts` (extend), `tests/integration/billing.test.ts` (extend if the suspended case is not already covered)

**Interfaces:**
- Produces:
  - Column `public.bookings.refunded_before_release boolean not null default false`.
    - Backfill to true where `dispute_outcome in ('refund_seat','refund_all') and subsidy_released_kobo = 0 and released_at = dispute_resolved_at`. That is the marker the latest `resolve_dispute` leaves when it refunds an unreleased booking.
  - `public.resolve_dispute`, redefined from its latest body in `20261230000005_subsidy_release.sql`. The only change: the final `update public.bookings` also sets `refunded_before_release = (p_outcome <> 'release' and released_at is null)`. The right-hand side reads the pre-update row.
  - `public._subsidy_committed`, redefined from its latest body in `20261230000009_phase4_review_fixes.sql`. The only change is a new branch right after `subsidy_kobo <= 0`: `when p_b.refunded_before_release then 0`.
  - Update the INVARIANT comment block: "disputed and refunded before release → 0 (release never ran; the company paid nothing)".
  - Because `_subsidy_committed` takes `public.bookings`, adding the column needs no signature change. Check that `company_subsidy_used_at`, `company_prepaid_available_at` and `company_rides_report` still compile against it (pgTAP covers this).

- [ ] **Step 1: Write the failing tests.**
  - pgTAP: privilege asserts for the two redefined functions.
  - pgTAP: a subsidised booking disputed and resolved `refund_seat` before release has `refunded_before_release = true`, and `company_subsidy_used_at` for that month drops by its `subsidy_kobo`.
  - pgTAP: a booking released and then refunded via dispute keeps counting (`company_subsidy_used_at` unchanged). This is the Phase 4 ruling.
  - Integration (`billing.test.ts`): if no test already asserts it, the invoices job creates no monthly-fee invoice for a company with status `suspended`.

- [ ] **Step 2: Run.** `pnpm db:reset && pnpm db:test`, then `pnpm vitest run tests/integration/subsidy-release.test.ts tests/integration/billing.test.ts`. Expected: the new cap asserts FAIL. The suspended test passes; it pins today's behaviour.

- [ ] **Step 3: Write the migration.**

- [ ] **Step 4: Run** the same commands, then `pnpm test`. Expected: PASS. Then `pnpm db:reset && pnpm exec playwright test tests/e2e/phase4.spec.ts --trace off`. Expected: PASS.

- [ ] **Step 5: Commit:** `feat: refund before release frees the staff subsidy cap`

### Task 5: Installable app (manifest, icons, iPhone install card)

**Files:**
- Create: `src/app/manifest.ts`
- Create: `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png`, `public/icon-maskable-512.png`, `public/apple-touch-icon.png` (180×180)
- Modify: `src/app/layout.tsx` (metadata: `appleWebApp: { capable: true, title: 'SeatShare', statusBarStyle: 'default' }`, `icons.apple: '/apple-touch-icon.png'`; viewport `themeColor: '#0e5e4a'`)
- Create: `src/components/shell/install-hint.tsx`
- Modify: `src/app/profile/page.tsx` (render `<InstallHint />` right after `<PushOptIn …/>`)
- Modify: the booking-confirmed screen. Find it by `grep -rn "Booking confirmed\|confirmed" src/app/bookings src/app/checkout`, and render `<InstallHint />` under the confirmation card.
- Test: `tests/unit/install-hint.test.ts`, `tests/unit/manifest.test.ts`

**Interfaces:**
- Produces:
  - `manifest()` returns:
    - `name: 'SeatShare'`, `short_name: 'SeatShare'`, `description: 'Share rides to work across Lagos.'`;
    - `start_url: '/search'`, `display: 'standalone'`;
    - `background_color: '#f6f8f7'`, `theme_color: '#0e5e4a'`;
    - icons: 192 and 512 `purpose: 'any'`, and the maskable 512 `purpose: 'maskable'`, all `image/png`.
  - `export function shouldShowInstallHint(s: { userAgent: string; maxTouchPoints: number; standalone: boolean; dismissedAt: number | null; now: number }): boolean`
    - True only when all of these hold:
      - The device is iOS: `/iPhone|iPad|iPod/` in the UA, or the UA contains `Macintosh` and `maxTouchPoints > 1`.
      - It is Safari: the UA contains `Safari` and none of `CriOS|FxiOS|EdgiOS`.
      - `!standalone`.
      - `dismissedAt` is null or more than 30 days ago.
  - `export const INSTALL_HINT_KEY = 'seatshare.installHintDismissedAt'` (localStorage).
  - `InstallHint` is a client component. After mount it reads `navigator.standalone`, the `(display-mode: standalone)` media query, and localStorage, then renders a `Card`. Before mount it renders nothing, which avoids a hydration mismatch.
    - Title: "Get trip alerts on your iPhone".
    - Body: "Tap Share, then 'Add to Home Screen', then open SeatShare from your Home Screen."
    - A "Not now" button stores `Date.now()`.

- [ ] **Step 1: Write the failing tests.**
  - `manifest.test.ts`: `manifest()` has the values above, and every icon file exists in `public/` (`fs.existsSync`).
  - `install-hint.test.ts`, `shouldShowInstallHint`:
    - iPhone Safari UA, not standalone, never dismissed → true.
    - Same, but `standalone: true` → false.
    - iPhone Chrome (`CriOS`) → false.
    - Android Chrome → false.
    - Desktop Mac Safari with `maxTouchPoints 0` → false.
    - iPad desktop-mode UA (`Macintosh`, `maxTouchPoints 5`) → true.
    - Dismissed 29 days ago → false; dismissed 31 days ago → true.

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Implement.**
  - **Icons:** draw `public/icon.svg` from `src/components/ui/logo.tsx` (yellow `#ffc72c` rounded square, car glyph in `#16201c`).
    - The maskable variant puts the car inside the central 80% safe zone on a full-bleed yellow background.
  - **Rasterising:** use a throwaway Playwright script in the scratchpad (not committed): `chromium.launch()`, `setContent` of the SVG sized to each target, then `screenshot({ omitBackground: false })`. Commit only the PNGs and the SVG.
  - **Service worker:** do not touch `public/sw.js`.

- [ ] **Step 4: Run** the unit tests, `pnpm build`, and `pnpm db:reset && pnpm exec playwright test tests/e2e/ui.spec.ts --trace off`. Expected: PASS. Also check that `GET /manifest.webmanifest` returns JSON with `"display":"standalone"`, using `curl` against `pnpm dev`.

- [ ] **Step 5: Commit:** `feat: installable app with iPhone add-to-home-screen hint`

### Task 6: `pnpm phone` and README

**Files:**
- Create: `scripts/phone.ts`
- Create: `scripts/phone-core.ts` (pure helpers)
- Modify: `package.json`:
  - script `"phone": "tsx scripts/phone.ts"`;
  - devDependencies `cloudflared` (npm package, latest) and `qrcode-terminal`, plus `@types/qrcode-terminal` if needed.
- Modify: `next.config.ts`: `allowedDevOrigins: ['*.trycloudflare.com']`. Dev-only by nature, so a comment says so.
- Modify: `README.md`: add a "Test on your phone" section after "Demo data".
- Test: `tests/unit/phone-core.test.ts`

**Interfaces:**
- Produces in `phone-core.ts`:
  - `export function parseTunnelUrl(line: string): string | null`. It matches `https://[a-z0-9-]+\.trycloudflare\.com` and ignores `api.trycloudflare.com`.
  - `export function phoneEnv(base: NodeJS.ProcessEnv, appUrl: string, supabaseUrl: string): NodeJS.ProcessEnv`. It returns a copy with `APP_URL = appUrl` and `NEXT_PUBLIC_SUPABASE_URL = supabaseUrl`, everything else unchanged.
  - `export function refuseReason(env: NodeJS.ProcessEnv): string | null`. It returns a message when `APP_ENV === 'production'`, else null.
- **Design note:** the browser and the server both use the tunnel's Supabase URL during `pnpm phone`. That keeps the `@supabase/ssr` auth cookie name (derived from the URL host) the same on both sides, so no cookie pinning is needed. Next gives `process.env` precedence over `.env.local`.
- **`scripts/phone.ts` flow:**
  1. Run `refuseReason`. Check that `http://127.0.0.1:54321/auth/v1/health` answers 200; if not, print "Start the database first: pnpm db:start" and exit 1.
  2. Ensure the cloudflared binary, using the `cloudflared` package's `bin` and `install(bin)`. On failure, print "Install Cloudflare's tunnel: brew install cloudflared", then use `cloudflared` from PATH if present, else exit 1.
  3. Spawn `cloudflared tunnel --url http://localhost:3000` and `cloudflared tunnel --url http://127.0.0.1:54321`. Read stderr lines through `parseTunnelUrl` until both URLs are found. Time out after 60 s with a clear message.
  4. Spawn `pnpm dev` with `phoneEnv(...)` and inherited stdio.
  5. Print `Open on your phone: <appUrl>` and a QR code (`qrcode-terminal`, `{ small: true }`), plus "Log in with a test number (0800 000 0001–0006), code 123456. Press Ctrl+C to stop."
  6. On SIGINT, SIGTERM or any child exit, kill all children and exit.
- **README section,** in plain words for a non-technical Mac user:
  - the one-time `pnpm install` picks up the tunnel tool;
  - fallback `brew install cloudflared`;
  - start Docker and `pnpm db:start`, then `pnpm phone`;
  - scan the QR code;
  - the address changes each run and only works while the command runs;
  - the link shows local test data only.

- [ ] **Step 1: Write the failing test** `phone-core.test.ts`:
  - `parseTunnelUrl('… |  https://quiet-river-1234.trycloudflare.com  |')` → that URL.
  - `parseTunnelUrl('https://api.trycloudflare.com/tunnel')` → null.
  - `parseTunnelUrl('no url')` → null.
  - `phoneEnv({A:'1', APP_URL:'x'}, 'https://a.trycloudflare.com', 'https://b.trycloudflare.com')` sets both URLs, keeps `A`, and does not mutate the input.
  - `refuseReason({APP_ENV:'production'})` is non-null; `refuseReason({})` is null.

- [ ] **Step 2: Run.** Expected: FAIL.

- [ ] **Step 3: Implement** both files, the config change, the dependencies and the README.
  - If the `cloudflared` npm package cannot download its binary in this container (network policy), that is expected. Make sure step 2 of the flow degrades with the brew message, and note it in the report. Do not try to work around the proxy.

- [ ] **Step 4: Run** the unit test, `pnpm lint`, `pnpm typecheck` and `pnpm build`. Expected: PASS.
  - Smoke test: with the DB stopped or unreachable, `pnpm phone` prints the "Start the database first" message and exits 1.
  - Smoke test: with `APP_ENV=production pnpm phone`, it refuses.

- [ ] **Step 5: Commit:** `feat: pnpm phone — test the local app on a real phone over a secure tunnel`
