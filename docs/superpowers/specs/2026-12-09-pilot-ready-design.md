# Pilot Ready — Design

**Date:** 2026-12-09
**Parent spec:** `docs/superpowers/specs/2026-12-01-lagos-rideshare-design.md`. This phase covers §8.12 "basic metrics per route/corridor" and the §10 step 5 "pilot readiness" items the earlier phases left open.

## 1. Intent and why

SeatShare is about to run a small pilot on one or two Lagos corridors (for example Lekki ↔ VI and Gbagada/Ikeja ↔ Marina). Before that, the owner needs four things:

1. **To see where drivers and passengers meet, and where they don't.** This is the cold-start problem from the parent spec. The owner recruits drivers where demand is unmet, so the numbers must show passenger demand (searches), not only driver supply.
2. **Phone alerts that work on iPhones.** iOS delivers web push only to a site added to the Home Screen, which needs a web app manifest. The app has none today.
3. **A way to try the app on their own phone while it's being built.** The owner is non-technical, uses a MacBook, and has just learned to run the app locally.
4. **The two Phase 4 questions settled.**

## 2. Goals

- An admin **Routes** page with supply and demand per route, filterable by period and time of day, sorted by unmet demand, with a CSV export.
- An anonymous **search record** that feeds the demand side.
- An **installable app**: manifest, icons, standalone display, theme colour, and an "Add to Home Screen" guide for iPhone Safari users, so iPhone push works.
- A **`pnpm phone`** command that makes the locally running app usable on a real phone over https, on any network, by scanning a QR code.
- The **owner decisions** below, built in.

## 3. Non-goals

- Charts, maps of demand, and per-stop or per-driver breakdowns. A table is enough for a pilot.
- Admin-editable areas. The list is fixed in code for now.
- Funnels: search → view → booking conversion.
- A hosted test copy (Vercel plus hosted Supabase). That is the test-key run in `docs/deploy.md`, done separately.
- Offline mode, or caching app pages in the service worker.
- App store apps.

## 4. Anti-goals (failure even if it "works")

- **Search records identify people.** No user id, phone, IP or exact coordinates may be stored in the search record.
- **Fidgety users inflate demand.** The same person repeating a search must not count many times.
- **Recording breaks search.** If the search record fails to write, search must still return results.
- **`pnpm phone` exposes anything beyond local test data**, or leaves the tunnel running after the command stops.
- **Installing changes behaviour on non-iPhone browsers.** For example, the install guide nagging desktop users, or the service worker starting to cache pages.

## 5. Constraints

- **Stack:** Next.js 16.4.6, React 19, Supabase local, Vitest, pgTAP and Playwright.
  - Read `node_modules/next/dist/docs/` before coding: `progressive-web-apps.md`, `metadata/manifest`, and `allowedDevOrigins`.
- **Existing database patterns:**
  - SQL functions are security definer with `search_path = ''`, executable by service_role only, each with a pgTAP privilege assert.
  - Writes go through server actions using the service role.
  - Redefine a function only from its latest body.
- **Admin page conventions:** admin pages sit under `src/app/admin`, guarded by the admin layout. The new page is added to its `LINKS` as **Routes**.
- **Times:** Lagos time (Africa/Lagos, UTC+1, no daylight saving) for every period and time-of-day bucket.
- **Owner's machine:** macOS. `pnpm phone` must work there with at most one install step, which is written in the README.

## 6. Approaches considered

**Phone testing.** The owner picked **A**.

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | Cloudflare quick tunnel (`cloudflared`): free, no account, a random `https://…trycloudflare.com` address. | Works on Wi-Fi or mobile data, real https, nothing to install on the phone. The address changes on each run and it only works while the Mac runs the command. |
| B | Same Wi-Fi with a self-made certificate. | Each phone must install and trust a certificate profile, which is fiddly on iPhone. Breaks when the network changes. |
| C | A hosted test copy. | Realistic, but every change must be published before it can be seen, and it needs the owner's accounts first. Saved for the go-live test run. |

**Grouping trips into routes.** This was the builder's call, proposed and not objected to.

| Approach | Why it was or wasn't chosen |
|---|---|
| **Fixed list of Lagos areas; each stop goes to its nearest area (chosen)** | Stable names. Works with real Google place ids, where one corner gets many names. |
| Exact first-stop → last-stop names | Rejected: with real Google places, the same corridor fragments into dozens of rows. |
| Admin-drawn zones | Rejected: more UI than a pilot needs. |

**Demand.** The owner said yes to recording searches, including searches that find no car.

## 7. The design

### 7.1 Areas

- **The list:** a code module holds about 15–20 named Lagos areas with centre points. It covers at least the 15 places in `src/features/maps/places.ts` and the pilot corridors: Ikeja, Maryland, Gbagada, Oshodi, Yaba, Surulere, Obalende, Marina/CMS, Ikoyi, Victoria Island, Lekki Phase 1, Ajah, Ikorodu, Festac, Magodo, plus a few gaps such as Ojota, Ketu, Lekki–Chevron and Apapa.
- **Matching a point:** a point maps to the nearest area centre within **4 km**, or to "Other" otherwise.
- **One function for both sides:** a single function maps a point to an area. Trips (supply) and searches (demand) must use the same one, so the two columns line up.

### 7.2 Search record (demand)

- **What is written:** every passenger search writes one row:
  - from-area, to-area;
  - the departure time searched for (Lagos time) and the time of the search;
  - what the search returned: `found`, `full` or `none` (see §7.7);
  - whether the "Company trips only" filter was on.
- **Who is counted:** both signed-in and logged-out searches.
- **No identity is stored.** No user id, phone, IP, coordinates or free text.
- **Repeated searches:** the same browser repeating the same from-area → to-area and the same departure hour within **10 minutes** counts once.
  - The check uses a short-lived marker that is never stored with the row, such as a cookie or an in-memory key.
  - Exact method left to the builder.
- **Failures:** a write failure is logged and ignored; search still returns results.
- **Retention:** rows older than **6 months** are deleted by the existing jobs run.

### 7.3 Routes page (`/admin/routes`)

**Rows.** One row per route, "from-area → to-area". A trip's route is its first stop's area → last stop's area. Searches use their own from-area → to-area.

**Columns:**

| Column | What it counts |
|---|---|
| Trips | Trip instances departing in the period. Cancelled instances are not counted. |
| Seats offered | Seats offered on those instances. |
| Seats booked | Seats on bookings that are confirmed, completed or riding. The existing booking statuses decide this; the builder maps them. |
| Full % | Seats booked ÷ seats offered. Shows "—" when no seats were offered. |
| Searches | Searches on this route, counted once each per the rule in §7.2. |
| No car | Searches that returned no bookable trip. |

**Filters:**
- Period: **Last 7 days** (default), **Last 30 days**, or **Since** a chosen date.
- Time of day, by departure hour in Lagos time: **Morning rush 05:00–10:00**, **Evening rush 15:00–20:00**, or **All day** (default).

**Sorting and summary:**
- Rows are sorted by **No car**, highest first, then by Searches.
- A summary line on top gives the totals.

**Export.** "Download CSV" exports the same rows and filters, in the same style as the company report export.

**Access.** Admin only, through the existing guard. The page is read-only.

Sketch:

```
Routes          [Last 7 days ▾]  [Morning rush ▾]        Download CSV

Route                 Trips  Seats  Booked  Full   Searches  No car
Ikorodu → Marina        2      6      6    100%      41       33
Gbagada → Marina        9     27     19     70%      30        4
Lekki Phase 1 → VI     12     36     11     31%      14        0
```

### 7.4 Installable app

- **Manifest** via `src/app/manifest.ts`:
  - name "SeatShare", short name "SeatShare";
  - `start_url` "/search" and `display` "standalone";
  - theme and background colours from the existing brand tokens.
- **Icons**, based on the existing logo (yellow rounded square with the car):
  - 192 px and 512 px;
  - a maskable 512 px;
  - an Apple touch icon at 180 px;
  - the existing favicon kept.
  - The icons are committed as files.
- **Install guide**, only for iPhone/iPad Safari when the app is not already open from the Home Screen:
  - A small dismissible card on `/profile`, next to the existing phone-alerts card, and on the booking-confirmed screen.
  - Wording: "Get trip alerts on your iPhone: tap Share, then 'Add to Home Screen', then open SeatShare from your Home Screen."
  - Dismissing it hides it for **30 days**.
- **Other browsers:**
  - Android Chrome and desktop show nothing new; the browser's own install prompt is enough.
  - The existing push opt-in card behaves as today, and on iPhone it works once the app is opened from the Home Screen.
- **No change to `public/sw.js`.** No page caching.

### 7.5 `pnpm phone`

One command, for local development only. It refuses to run when `APP_ENV=production`.

**What it does:**
1. Checks that the local database is up. If not, it says to run `pnpm db:start`.
2. Starts two Cloudflare quick tunnels:
   - one to the app (port 3000);
   - one to local Supabase (port 54321), because the browser talks to Supabase directly for login, chat and live tracking.
3. Starts `next dev` with the browser-facing Supabase URL and `APP_URL` pointed at the tunnel addresses.
4. Prints the app address and a **QR code** in the terminal.
5. On Ctrl+C, stops both tunnels and the dev server.

**Requirements:**
- `allowedDevOrigins` must allow `*.trycloudflare.com` in development only.
- Server-side code may keep using `127.0.0.1` for Supabase.
- **Sign-in must keep working.** The Supabase auth cookie name is derived from the Supabase URL host. The server and the browser must therefore agree on the same storage key, or a login made on the phone won't be seen by the server. The builder pins this; see §8.
- **Installing `cloudflared`:** the README gets a "Test on your phone" section with the one install step (`brew install cloudflared`, or the npm package if that proves simpler). If the binary is missing, the command says how to install it.
- Login still uses the test numbers and code `123456`. Location and push need https, which the tunnel provides.

### 7.6 Owner decisions

- **Suspended companies:** no monthly-fee invoice while a company is suspended. This is today's behaviour. Record it in the decisions doc and keep it covered by a test.
- **Refunds before release (Claude's call; the owner said "make the call"):** a dispute refund made **before** the driver's earnings are released stops counting against the employee's monthly subsidy cap, because the company paid nothing.
  - This changes `company_subsidy_used_at`, from its latest body in `20261230000009_phase4_review_fixes.sql`.
  - It needs a pgTAP test.
  - Refunds **after** release are unchanged: they still count, per the Phase 4 ruling.

### 7.7 Counting rules (settled after the builder check; Claude's calls)

**Periods and times.** For searches, the period filter uses **when the search was made**. The time-of-day filter uses the **departure hour searched for**. A search with no departure time counts only under **All day**. For trips, both filters use the instance's departure time.

**What counts as a search:**
- One search is one results render where both places are filled in.
- Refreshes, back navigation and prefetches of the same query fall under the 10-minute repeat rule.
- A suppressed repeat writes **no row**.
- A second browser, or one with cleared cookies, counts again. This is accepted.

**What the search returned.** The record keeps one of three results:
- `found`: at least one trip the viewer could book;
- `full`: matching trips existed but none had a seat left;
- `none`: no matching trip at all.

**No car** = `full` + `none`. The CSV carries both counts separately.

"Matching" means what the search page itself shows to that viewer: the 90-minute window, visibility rules and the viewer's filters. In other words, did this person see a car they could book.

**Routes and areas:**
- A trip's route is its **first stop's area → last stop's area**, even for multi-stop trips. Supply columns are therefore approximate for mid-route searches.
- The No car column is exact, because it comes from what the search actually returned. That makes it the column to act on.
- Routes involving "Other" are shown at the bottom, below the named routes.
- A route from an area to the same area (A → A) is shown like any other.

**Cap change (§7.6).**
- "Before release" means the booking's earnings were not yet released (`released_at` null) when the refund was posted.
- The subsidy share refunded stops counting against the cap. For a partial refund, the cap is freed by the subsidy part of what was refunded.

**CSV.** Same escaping, number formatting and filename pattern as the existing company report export.

## 8. Left to the builder

- **Areas:** exact area coordinates, and any extra areas.
- **Search records:** the table name and how repeat searches are suppressed, within the constraints above.
- **Routes page:** query shape (SQL function vs view) and whether to cache.
- **`pnpm phone`:**
  - how the tunnel addresses are read and passed to `next dev`;
  - the cookie or storage-key pinning;
  - which QR code library to use.
- **Install guide:** how iOS Safari is detected (user agent plus `navigator.standalone`) and how the dismissal is stored.
- **Tests:** a unit test for area mapping; pgTAP tests for the search record privileges, retention and cap change; integration tests for the routes figures; and an e2e test that a search shows up on `/admin/routes`. `pnpm phone` gets a smoke check of its argument and env handling, not a live tunnel test.
