# UI Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give all 36 SeatShare pages one finished, phone-first look: green and danfo-yellow identity, an app bar, a bottom menu, cards, a route line and trust badges. Also add a "Save ₦X vs bus" figure.

**Architecture:**
- A small set of shared components in `src/components/ui/` and an app shell in `src/components/shell/`, built on Tailwind v4 theme tokens.
- Each group of pages is then reworked to use them, with no behaviour change.
- The bus saving is one new `pricing_settings` column plus a pure function. It is carried on `SearchResult` and `Quote`.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Tailwind v4, Vitest (`renderToStaticMarkup` for component tests), Playwright, Supabase local.

**Spec:** `docs/superpowers/specs/2026-12-03-ui-refresh-design.md`. The visual reference is `design/mockups.png` (source: `design/mockups.html`).

## Global Constraints

### Look
- Theme tokens are defined in `src/app/globals.css` `@theme`. Pages use the token names, never raw hex:

  | Token | Value | Use |
  | --- | --- | --- |
  | `--color-brand` | `#0E5E4A` | |
  | `--color-brand-soft` | `#E7F3EE` | |
  | `--color-accent` | `#FFC72C` | |
  | `--color-accent-soft` | `#FFF6D6` | |
  | `--color-accent-ink` | `#8A6100` | text on accent-soft |
  | `--color-ink` | `#16201C` | |
  | `--color-muted` | `#5D6B66` | |
  | `--color-line` | `#E3E8E6` | |
  | `--color-danger` | `#D92D20` | |
  | `--color-page` | `#F6F8F7` | page background |
  | `--color-women` | `#A1246B` | women-only chip text |
  | `--color-women-soft` | `#FBEAF3` | women-only chip background |

- The body font is Geist (`var(--font-geist-sans)`). Remove the Arial override. Light only: delete the dark-mode block.
- `danger` is used only for Emergency and destructive actions (cancel, remove, stop trip, pause/remove user).
- Content column: `max-w-md` for all non-admin pages, `max-w-3xl` for admin pages. Layouts must hold at a 360 px wide viewport.

### What must not change
- No new npm dependencies. Icons are inline SVG with `aria-hidden="true"`.
- No behaviour change: same server actions, guards, queries, form field `name`s, redirects and URL shapes.
- Every accessible name that tests use stays identical: labels, button text and link text, e.g. "Send code", "Log in", "Search", "Post trip", "Pay …", "Emergency", "Share live trip". If wording must change, update the test in the same commit.

### Formatting and copy
- Money: always `formatNaira` from `@/lib/money`. Times: `lagosTime` / `lagosDate` from `@/lib/time/lagos`.
- Saving copy is exactly `Save ${formatNaira(x)} vs bus`, shown in a yellow (accent) chip.

### Bus fare
- Saving threshold: show the chip only when the saving is ≥ 10000 kobo. Default `bus_fare_per_km_kobo` = 6000.
- New migration file: `supabase/migrations/20261225000001_bus_fare.sql`. Phase 4 starts at `20261230…`, so it stays after this one.

### Navigation
- **Bottom nav** (phones, `md:hidden`):
  - Tabs and targets: Find → `/search`, Offer → `/drive`, My trips → `/bookings`, Messages → `/messages`, Profile → `/profile`.
  - It is a `<nav aria-label="Main">`.
  - On `md+`, the same links show in the app bar.
- **Pages without the bottom nav:** `/login`, `/onboarding/*`, `/share/*` and `/dev/*` show only the minimal app bar (logo). Signed-out visitors on any page see the app bar with a **link** "Log in" and no bottom nav. The link is hidden on `/login`.

### Commits
Use `git -c user.name=Claude -c user.email=noreply@anthropic.com commit`. Each message ends with:

```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
Claude-Session: https://claude.ai/code/session_01UJMBynABkjAnMCFK7iUdHg
```

### Environment and checking your work
- **Environment:**
  - `export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`.
  - If `docker ps` fails: `(nohup dockerd > /tmp/claude-0/dockerd.log 2>&1 &)`, then `pnpm db:start && pnpm db:env`.
  - Wait for `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:54321/auth/v1/health` to print 200 before integration or e2e tests.
  - Run heavy commands one at a time, never chained into one giant command.
  - Playwright: never run `playwright install`, and always pass `--trace off`.
- **Screenshots (every restyle task, Tasks 3–7):**
  - Do this after `pnpm db:reset && pnpm demo:seed` and `pnpm dev`.
  - Capture each page you changed with Playwright at viewport 375×780, `deviceScaleFactor: 1`, logged in as the demo user who sees it. Use `scripts/ui-screens.mjs` from Task 3.
  - Save the files to the report directory you were given, not the repo, and list the paths in your report. The reviewer looks at them.

## Review Focus
1. **Duplicate accessible names.** The nav or app bar adds names like "Messages", "Log in", "Profile" or "Report", which collide with Playwright strict-mode locators in `tests/e2e/*.spec.ts`. Expected: every e2e spec still passes unchanged, or with a scoped locator in the same commit (Task 3 runs all of e2e; Task 8 again).
2. **Long content at 360 px.** Long place names, driver names, 5-stop routes and ₦100,000+ prices must wrap inside cards, not overflow sideways. Expected: no horizontal scroll. Task 8's screenshot test asserts `scrollWidth <= clientWidth` on every page.
3. **Missing data.**
   - A driver with no photo shows initials.
   - No rating shows "New driver".
   - An empty car string is hidden.
   - A null bus saving shows no chip.

   Tasks 1 and 2 unit-test these.
4. **Sticky bars covering content.** The bottom nav or the trip page's sticky book bar must not cover the last item on the page: Emergency, Pay, Report a problem. Expected: the page reserves bottom padding. Task 8 asserts that the Emergency button and "Pay" are fully visible after scrolling to the bottom.
5. **Signed-out visitors.** On `/`, `/search`, `/trips/[id]` and `/share/[token]`, the shell must not redirect or crash. Expected: those pages render with the "Log in" link. Task 3 unit-tests `navMode`, and Task 8 e2e visits them logged out.

---

### Task 1: Theme tokens and UI kit

**Files:**
- Modify: `src/app/globals.css`, `src/app/layout.tsx` (body classes `bg-page text-ink`)
- Create, in `src/components/ui/`: `button.tsx`, `card.tsx`, `chip.tsx`, `field.tsx`, `avatar.tsx`, `route-line.tsx`, `empty-state.tsx`, `page-header.tsx`, `logo.tsx`, `icons.tsx`, `index.ts` (re-exports)
- Test: `tests/unit/ui-kit.test.tsx`

**Interfaces:**
- Produces:
  - `Button(props: { variant?: 'primary'|'outline'|'accent'|'danger'|'ghost'; href?: string; full?: boolean } & ButtonHTMLAttributes)`. It renders a `next/link` `Link` when `href` is set, otherwise `<button>`. The default `type` is `"button"` unless `type` is passed; forms pass `type="submit"`.
  - `buttonClass(variant, full?): string`, for places that must keep a raw element.
  - `Card({ className?, children, as? })`.
  - `Chip({ tone?: 'brand'|'accent'|'women'|'muted'|'danger', children })`.
  - `fieldClass: string` (input/select/textarea classes) and `labelClass: string`.
  - `Avatar({ name: string; photoUrl?: string | null; size?: 'sm'|'md'|'lg' })`. With no photo, it shows initials: the first letters of the first two words, upper-cased.
  - `RouteLine({ stops: Array<{ name: string; time?: string; role?: 'pickup'|'dropoff'|'start'|'end'; dim?: boolean }> })`.
  - `EmptyState({ title: string; children?: ReactNode; action?: ReactNode })`.
  - `PageHeader({ title: string; back?: { href: string; label: string }; children? })`.
  - `Logo({ compact?: boolean })`.
  - Icons: `IconSearch`, `IconPlus`, `IconTicket`, `IconChat`, `IconUser`, `IconCar`, `IconShield`, `IconAlert`, `IconPin`, `IconCheck`, `IconStar`, `IconArrowLeft`.

- [ ] **Step 1: Write failing tests** in `tests/unit/ui-kit.test.tsx`, using `renderToStaticMarkup`:
  - `Avatar({name:'Bisi Lawal'})` contains `BL`. `Avatar({name:'Bisi L.'})` contains `BL`. `Avatar({name:''})` contains `?`. With `photoUrl`, it renders `<img` with `alt="Bisi Lawal photo"`.
  - `Button({children:'Go'})` renders `<button` with `type="button"`. `Button({href:'/x',children:'Go'})` renders `<a` with `href="/x"`. `Button({variant:'danger'})` markup contains `bg-danger`.
  - `RouteLine` with 3 stops where the middle one has `role:'pickup'`: the output contains the three names in order and the text `Your pickup`. A `role:'dropoff'` stop gets `Your drop-off`.
  - `Chip({tone:'accent', children:'Save ₦650 vs bus'})` contains `bg-accent-soft`.
  - `EmptyState({title:'No bookings yet'})` contains the title.
- [ ] **Step 2:** Run `pnpm vitest run tests/unit/ui-kit.test.tsx`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement the tokens and components to the interfaces above.**
  - Style: rounded-2xl white cards with `border-line`, and rounded-xl buttons with `font-semibold py-3`. Match `design/mockups.html` for sizes.
  - Fix the Geist font in `globals.css`.
- [ ] **Step 4:** Run the test (PASS), then `pnpm lint && pnpm typecheck`.
- [ ] **Step 5: Commit** with the message `feat(ui): theme tokens and shared UI kit`.

### Task 2: Bus-fare saving (data)

**Files:**
- Create: `supabase/migrations/20261225000001_bus_fare.sql`
- Modify:
  - `src/features/pricing/pricing.ts` (type and function)
  - `src/features/pricing/settings.ts`
  - `src/features/search/search.ts` (`SearchResult.busSavingKobo`)
  - `src/features/booking/quote.ts` (`Quote.busSavingKobo`)
  - every `PricingSettings` literal in tests (`grep -rn "holdMinutes" tests`)
- Test: `tests/unit/pricing.test.ts`; search and quote integration tests (extend the existing ones that assert result shape)

**Interfaces:**
- Produces:
  - `PricingSettings.busFarePerKmKobo: number`.
  - `busSavingKobo(segmentM: number, seatPriceKobo: number, bookingFeeKobo: number, s: PricingSettings): number | null`. It returns `seatPriceKobo(segmentM, s.busFarePerKmKobo, s) - (seatPriceKobo + bookingFeeKobo)` when that is ≥ 10000, else `null`.
  - `SearchResult.busSavingKobo: number | null`. This also flows into `InstanceDetail.result`.
  - `Quote.busSavingKobo: number | null`, the sum over lines of `busSavingKobo(segmentM, line.seatPriceKobo, line.bookingFeeKobo, s)`. It is `null` if the sum is 0 or any line gives null. Show it as the whole booking's saving.

- [ ] **Step 1: Write the failing unit tests** in `pricing.test.ts`. Add `busFarePerKmKobo: 6000` to `S`.
  - `busSavingKobo(20000, 80000, 10000, S)` → bus 120000 − 90000 = `30000`.
  - `busSavingKobo(3000, 15000, 10000, S)` → bus `seatPriceKobo(3000,6000,S)` = 20000; 20000 − 25000 < 10000 → `null`.
  - `busSavingKobo(20000, 100000, 10000, S)` → 120000 − 110000 = `10000` (the boundary is included).
  - `busSavingKobo(20000, 100500, 10000, S)` → `null`.
- [ ] **Step 2:** Run `pnpm vitest run tests/unit/pricing.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write the migration.**
  - `alter table public.pricing_settings add column bus_fare_per_km_kobo int not null default 6000 check (bus_fare_per_km_kobo > 0);`
  - Map the column in `getPricingSettings` and implement `busSavingKobo`.
  - Set `busSavingKobo` in `search.ts` `toResults`, using `r.segment_m`.
  - Set it in `quote.ts`, using the quote's `segmentM`.
- [ ] **Step 4: Add integration assertions.**
  - In the existing search integration test, a result's `busSavingKobo` equals `busSavingKobo(segment, seatPrice, fee, settings)` computed from the same inputs. It is a number for a long segment at the default rate.
  - In the quote test, `busSavingKobo` equals per-line × number of lines.
  - Run `pnpm db:reset`, wait for health, then run `pnpm test`. Expected: all pass.
- [ ] **Step 5: Commit** with the message `feat(pricing): bus fare per km and Save vs bus figure`.

### Task 3: App shell, navigation and home page

**Files:**
- Create:
  - `src/components/shell/nav-model.ts`: pure functions
  - `src/components/shell/app-bar.tsx`: server
  - `src/components/shell/bottom-nav.tsx`: client, uses `usePathname`
  - `src/components/shell/app-shell.tsx`
  - `scripts/ui-screens.mjs`: the screenshot helper
- Modify:
  - `src/app/layout.tsx`: wrap children in `AppShell`
  - `src/app/admin/layout.tsx`: restyled admin menu as a horizontally scrollable chip row
  - `src/app/page.tsx`: home
  - `src/app/error.tsx`
- Test: `tests/unit/nav-model.test.ts`

**Interfaces:**
- Consumes: Task 1 kit.
- Produces:
  - `navMode(pathname: string, signedIn: boolean): 'full' | 'minimal'`. It returns `'minimal'` for `/login`, `/onboarding…`, `/share…` and `/dev…`, or when not signed in; otherwise `'full'`.
  - `activeTab(pathname: string): 'find'|'offer'|'trips'|'messages'|'profile'|null`. Mapping:
    - `/search` and `/trips…` → find.
    - `/drive…` and `/driver…` → offer.
    - `/bookings…`, `/rides…`, `/checkout` and `/rate…` → trips.
    - `/messages…` → messages.
    - `/profile…` and `/notifications` → profile.
    - Anything else → null.
  - `TABS`: the five tabs `{ key, label, href }` with labels Find, Offer, My trips, Messages, Profile.
  - The shell reads the pathname for server parts from the `x-pathname` header set in `src/proxy.ts`. Check how proxy.ts builds its response first; if adding a request header there is awkward, make the whole nav-mode decision in the client `BottomNav`, and have the app bar render both states.
  - The shell gets the signed-in state and initials with `createServerSupabase().auth.getUser()` plus a profile lookup. It must not throw when signed out.
  - `scripts/ui-screens.mjs <outDir> <phone|-> <path>...`:
    - Logs in as the given demo phone (`-` = signed out) through the real `/login` form with code `123456`.
    - Screenshots each path at 375×780, `deviceScaleFactor: 1`, full page, into `<outDir>/<path-slug>.png`.
    - Prints `OVERFLOW <path>` when `document.documentElement.scrollWidth > clientWidth`.

- [ ] **Step 1: Failing tests** for `navMode` and `activeTab`. Cover:
  - each listed path;
  - `/` signed in → full; `/` signed out → minimal;
  - `/share/abc` signed in → minimal;
  - `/trips/x` → find; `/drive/trips/x/run` → offer; `/admin/users` → null.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3: Implement the shell.**
  - App bar: `Logo` on the left. On the right: the avatar linking to `/profile` when signed in; otherwise a `Link` with text "Log in" to `/login`, hidden on `/login`. On `md+`, the tab links go inline.
  - Bottom nav: fixed at the bottom with safe-area padding. The active tab is in `text-brand font-semibold` with `aria-current="page"`.
  - In `full` mode, main content gets `pb-24` so nothing sits under the nav.
- [ ] **Step 4: Home page**, per mockup screen 1:
  - A green hero with "Share the ride. Split the cost." and "Verified drivers and passengers going your way across Lagos."
  - A search card that submits GET to `/search`, reusing the `PlacePicker` from `src/app/search/place-picker.tsx`, plus a date input and a "Find a ride" submit button.
  - When signed in, a "Your next ride" card: the viewer's next booking with status confirmed or requested and pickup in the future, linking to `/rides/<id>`. Find the existing bookings query in `src/features/booking` and reuse it; don't write a new SQL function. If there is none, show nothing.
  - A "Why SeatShare" row with three cards: Everyone verified, Below bus fare, Live sharing and SOS.
  - Signed out: the same page, with the hero button "Log in / Sign up" kept as a link to `/login`. The phase1 e2e may use it; check.
- [ ] **Step 5: Restyle `error.tsx`** (Card, a friendly title, a "Try again" button) and the admin layout menu.
- [ ] **Step 6: Run everything.**
  - `pnpm lint && pnpm typecheck && pnpm test:unit`.
  - Then the full e2e, one spec at a time: `pnpm test:e2e tests/e2e/phase1.spec.ts --trace off`, then phase2, then phase3.
  - Fix any strict-mode locator clash by scoping the test locator (e.g. `page.getByRole('main').getByRole('link', { name: 'Messages' })`). Never rename the app's existing controls.
- [ ] **Step 7: Screenshots.** Capture `/` signed out and as `2348000000003`, `/search`, and `/admin/queue` as `2348000000004`. Check there's no OVERFLOW line.
- [ ] **Step 8: Commit** with the message `feat(ui): app shell, bottom navigation and new home page`.

### Task 4: Passenger booking path

**Files (modify):**
- Search: `src/app/search/page.tsx`, `src/app/search/result-card.tsx`, `src/app/search/place-picker.tsx`
- Trip and checkout: `src/app/trips/[instanceId]/page.tsx`, `src/app/checkout/page.tsx`, `src/app/dev/pay/[reference]/page.tsx`
- Bookings: `src/app/bookings/page.tsx`, `src/app/bookings/return/page.tsx`, `src/app/bookings/[id]/cancel/page.tsx`
- Any client components in those folders

**Interfaces:**
- Consumes: the Task 1 kit, `SearchResult.busSavingKobo` and `Quote.busSavingKobo` (Task 2), and `fieldClass`.
- Produces: `ResultCard({ r: SearchResult })`, keeping its name and prop.

- [ ] **Step 1: Add a test** to `tests/unit/ui-kit.test.tsx` or a new `tests/unit/result-card.test.tsx` for `ResultCard`. Use a fixture result with `busSavingKobo: 65000`, `rating: { avg: null, trips: 0 }`, `driverPhotoUrl: null`, `driverName: 'Bisi L.'`, `bookingMode: 'approve'` and `womenOnly: true`. It contains:
  - `Save ₦650 vs bus`
  - `New driver` (or whatever `reputationLabel` returns for no rating; assert that function's output)
  - initials `BL`
  - `Driver approves`
  - `Women only`

  With `busSavingKobo: null`, it does not contain `vs bus`.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3: Rework the screens** per mockups 2 and 3:
  - **Search form:** in a Card.
  - **Result card:**
    - Times: the pickup time, and the drop-off time if the data has it. Only `pickupAt` exists, so show the pickup time only.
    - Stop line: pickup → drop-off.
    - Price at the right with "N seats left".
    - Chips: saving, flags, instant vs approve.
    - A driver row with Avatar, name, a Verified chip and the reputation label, then the car.
    - The whole card is the link to the trip.
    - The existing link text that e2e clicks must keep its accessible name. Check `tests/e2e/phase2.spec.ts` for how a result is opened.
  - Footnote: "+ ₦100 booking fee at checkout", using the result's fee via `formatNaira`.
  - **Trip page:** a RouteLine of all stops with the pickup and drop-off roles, a driver card, preference chips, and a price breakdown (seat, booking fee, total, saving chip).
    - The existing booking form (period choice and submit) sits in a sticky bottom bar above the nav. Add `pb-40` so nothing is covered.
  - **Checkout:** a Card with lines, the total, the saving chip (from `Quote.busSavingKobo`) and the primary Pay button.
  - **Dev pay:** a plain Card with a "Test payment" note.
  - **Bookings:** a list of cards with a status Chip (confirmed=brand, requested=accent, cancelled/refunded=muted), and an EmptyState "No bookings yet" with a Find a ride button.
  - **Cancel:** the fee rules in a Card; the cancel button uses the `danger` variant.
- [ ] **Step 4: Run the checks.**
  - `pnpm lint && pnpm typecheck && pnpm test:unit`.
  - `pnpm test:e2e tests/e2e/phase2.spec.ts --trace off`, then phase3.
  - Expected: PASS.
- [ ] **Step 5: Screenshots.**
  - As `2348000000003`: `/search?from=ikeja&to=marina` with tomorrow's date, plus that trip's page, checkout, `/bookings`, and a booking's cancel page.
  - `/search` signed out.
  - Check there's no OVERFLOW line.
- [ ] **Step 6: Commit** with the message `feat(ui): passenger search, trip, checkout and bookings screens`.

### Task 5: Trip day, safety, messages and after-ride screens

**Files (modify):**
- Trip day: `src/app/rides/[bookingId]/{page,live,unconfirmed}.tsx`, `src/app/share/[token]/{page,live}.tsx`
- After the ride: `src/app/rate/[bookingId]/page.tsx`, `src/app/report/page.tsx`
- Messages and notifications: `src/app/notifications/page.tsx`, `src/app/messages/page.tsx`, `src/app/messages/[id]/*`
- Their client components

- [ ] **Step 1: Rework the ride page** per mockup 4:
  - A status Chip in the header ("Driver on the way", "On board", "Arrived" and so on, mapped from the existing status values the page already uses).
  - The boarding code in a large Card (`text-5xl tracking-[0.3em] text-brand font-extrabold`), or the "appears at" note.
  - A pickup card with the driver and car, and a chat link.
  - The location/freshness text styled as a card. There is no map.
  - **"Share live trip"** as an outline button.
  - **Emergency** as a full-width `danger` button with the line "Alerts your emergency contacts and our safety team with your location". If there are no contacts, the line ends at "our safety team".
  - The rate and report-a-problem forms in Cards.
  - The Emergency button's accessible name stays exactly as it is now.
- [ ] **Step 2: Share page.** Minimal shell, a Card with the driver, car, plate, route and freshness. Keep everything `tests/unit/share-view.test.tsx` asserts.
- [ ] **Step 3: Rate page.** Star choices as large tap targets (still radio inputs with the same names). **Report page:** a Card form.
- [ ] **Step 4: Messages.**
  - **List:** cards with an Avatar, name, last message preview and an unread dot if the data has one. EmptyState: "No messages yet".
  - **Thread:**
    - Bubbles. Mine are on the right in `bg-brand text-white`; theirs are on the left in a white card.
    - Quick-message chips.
    - A composer bar fixed above the bottom nav.
    - The masked-number notice as a muted Chip.
  - **Notifications:** cards with time, and an EmptyState.
- [ ] **Step 5: Run the checks.** `pnpm lint && pnpm typecheck && pnpm test:unit`, then `pnpm test:e2e tests/e2e/phase3.spec.ts --trace off`, then phase2 (chat is in phase2). Expected: PASS.
- [ ] **Step 6: Screenshots.**
  - Book Bisi's soon trip as Ada through the app.
  - Then capture `/rides/<id>`, a `/share/<token>` (signed out), `/messages`, a thread, `/notifications` and `/report`.
  - Check there's no OVERFLOW line, and that Emergency is fully visible in the full-page shot.
- [ ] **Step 7: Commit** with the message `feat(ui): trip day, sharing, messages and after-ride screens`.

### Task 6: Driver screens

**Files (modify):**
- Drive: `src/app/drive/page.tsx`, `src/app/drive/new/*`, `src/app/drive/trips/[id]/page.tsx`, `src/app/drive/trips/[id]/run/*`, `src/app/drive/requests/page.tsx`, `src/app/drive/earnings/page.tsx`
- Driver: `src/app/driver/apply/*`, `src/app/driver/status/page.tsx`

- [ ] **Step 1: `/drive`.** A header with a primary "Offer a ride" button to `/drive/new` (keep the existing link name if e2e uses it; check phase2). Trips as cards with a RouteLine (first → last stop), days/date, time, seats, and booking-mode chips. An EmptyState for no trips. If the viewer isn't an approved driver, show a Card that invites them to apply.
- [ ] **Step 2: Post-trip form.**
  - Grouped Cards: Route, When, Seats and price, Preferences.
  - Every label text stays the same.
  - The price-per-km helper shows the allowed band, as today.
- [ ] **Step 3: Trip detail and run screen.**
  - The passenger list as cards with Avatar and status Chip.
  - The run screen:
    - a big "Start trip" / "End trip" primary button;
    - a boarding-code entry field with large digits;
    - stop progress with a RouteLine (`dim` for passed stops);
    - "Cancel this day" / "Stop this trip" as `danger` outline buttons.
- [ ] **Step 4: Requests and earnings.**
  - Requests: cards with Approve (primary) and Decline (outline).
  - Earnings: a summary Card at the top with Available, Pending and Paid out totals (large figures), then the history list.
- [ ] **Step 5: Apply and status.** A stepper-style Card form with the same fields and labels. Status: a Chip and next steps.
- [ ] **Step 6: Run the checks.** `pnpm lint && pnpm typecheck && pnpm test:unit`, then `pnpm test:e2e tests/e2e/phase2.spec.ts --trace off`, then phase3, then phase1 (driver apply). Expected: PASS.
- [ ] **Step 7: Screenshots** as `2348000000001`: `/drive`, `/drive/new`, a trip page, its run page, `/drive/earnings`. As `2348000000002`: `/drive/requests`. As `2348000000005` (new user): `/driver/apply`. Check there's no OVERFLOW line.
- [ ] **Step 8: Commit** with the message `feat(ui): driver screens`.

### Task 7: Account, onboarding and admin screens

**Files (modify):**
- Account and onboarding: `src/app/login/*`, `src/app/onboarding/{consent,verify}/*`, `src/app/profile/page.tsx`, `src/app/profile/emergency-contacts/*`
- Admin: every `src/app/admin/**/page.tsx`

- [ ] **Step 1: Login.** A centered Card with a large Logo, the phone field, then the code step. The button and label names stay the same. The onboarding pages get Cards with a step indicator ("Step 1 of 2").
- [ ] **Step 2: Profile.**
  - A header Card with a large Avatar, name, and a Verified chip (or a verification status chip).
  - Then link rows to: Emergency contacts, Notifications, Driving (`/drive`, or `/driver/apply` when not a driver), and Admin (only when the page already shows it).
  - Log out at the bottom as an outline button.
  - Emergency contacts: a list of cards and an add form in a Card.
- [ ] **Step 3: Admin.** Tables become cards on phones (`md:` tables allowed). Status chips. Destructive actions (pause, remove) use the `danger` variant. Money totals sit in summary Cards on `/admin/money`. The alerts list puts open alerts first, with a `danger` Chip.
- [ ] **Step 4: Run the checks.** `pnpm lint && pnpm typecheck && pnpm test:unit`, then e2e phase1, then phase3. Expected: PASS.
- [ ] **Step 5: Screenshots.**
  - `/login` (signed out).
  - `/profile` and `/profile/emergency-contacts` as Ada.
  - As `2348000000004`: `/admin/queue`, `/admin/users`, `/admin/money`, `/admin/alerts`.
  - Check there's no OVERFLOW line.
- [ ] **Step 6: Commit** with the message `feat(ui): account, onboarding and admin screens`.

### Task 8: Whole-app check and screen gallery

**Files:**
- Create: `tests/e2e/ui.spec.ts`; `design/screens/*.png` (committed gallery)
- Modify: `README.md` (one line in the demo section: "Screens: see `design/screens/`")

- [ ] **Step 1: Write `tests/e2e/ui.spec.ts`.** It uses the existing e2e helpers for login and seeding; check `tests/e2e/helpers`.
  - **Overflow.** At viewport 360×740, for each of `/`, `/search`, `/login` signed out, and `/profile`, `/bookings`, `/messages`, `/drive` signed in, assert `scrollWidth <= clientWidth`.
  - **Signed-out pages.** `/`, `/search` and a seeded `/trips/<id>` render with `page.getByRole('link', { name: 'Log in' })` visible, and with no `nav[aria-label="Main"]`.
  - **Bottom nav.** On `/bookings` signed in, `nav[aria-label="Main"]` is visible, and its "My trips" link has `aria-current="page"`.
  - **Emergency visible.** On a confirmed ride page, after `window.scrollTo(0, document.body.scrollHeight)`, the Emergency button's bounding box lies fully above the nav's top edge.
  - **Pay visible.** The same check applies to the "Pay" button on checkout.
- [ ] **Step 2:** Run `pnpm test:e2e tests/e2e/ui.spec.ts --trace off`. Expected: PASS. Fix the page, not the test, if it fails.
- [ ] **Step 3: Full gate**, run one at a time: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm db:test`, `pnpm build`, then each e2e spec. Expected: all PASS.
- [ ] **Step 4: Gallery.**
  - Run `pnpm db:reset && pnpm demo:seed` and `pnpm dev`.
  - Run `scripts/ui-screens.mjs` with `deviceScaleFactor` 2 (add a `--scale` flag) into `design/screens/`, for the screens listed in Tasks 3–7.
  - Name files `NN-<screen>.png` in user-journey order.
- [ ] **Step 5: Commit** with the message `test(ui): layout checks and screen gallery`.
