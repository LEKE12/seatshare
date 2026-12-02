# Lagos Ride-Sharing Web App — Design

Date: 2026-12-01
Status: Approved by owner 2026-12-01
Working name: **SeatShare** (placeholder until the owner picks a name)

Items marked **[Claude's call]** were not decided by the owner; they are proposals to check.
Items marked **[OPEN]** need the owner's answer before or during build.

---

## 1. Intent and why

A peer-to-peer ride-sharing service for Lagos, modelled on Poparide (Canada) but built for
everyday commuting inside the city — Mainland ↔ Island and within the Island.

Car owners already making a trip sell their empty seats. They do **not** change their route
for passengers and do **not** run a taxi business; they share running costs. The pitch to
drivers is **"your commute pays for itself."**

Passengers get a clean, working, verified car instead of a crowded, uncomfortable or unsafe
bus — at about bus-level cost, not a premium. Both sides are verified, every trip can be
tracked, and nobody shares phone numbers: chat, payment and planning stay in the app.

The owner has lived in Lagos 20+ years and knows the commute. Success means a **profitable
business that serves this purpose and avoids the mistakes of earlier attempts** (GoMyWay,
2015–2017, shut down when investors stopped funding; Jekalo, 2015, faded). The biggest
known risk is the cold start: not enough drivers and riders on a route for either side to
find a match.

## 2. Goals

- Drivers post one-off or repeating (weekday) trips with fixed pickup/drop-off points, a
  departure time, seats, and a distance-based price.
- Passengers find and book a seat for one day, a week, or a month.
- Strong identity verification for everyone, extra checks for drivers.
- All payment in-app; money held until the trip is done, then paid to the driver.
- Live trip tracking, shareable with family; emergency button.
- In-app chat; phone numbers never shown; off-app dealing discouraged.
- Cancellation rules with consequences for both sides.
- Ratings both ways.
- Company groups: private ride groups for a company's staff, with a monthly fee and
  optional subsidy of staff rides.
- An admin dashboard for the owner's team.

## 3. Non-goals (first version)

- Trips between cities (Lagos–Ibadan etc.) — later.
- Cities other than Lagos.
- App Store / Play Store apps — web app first (see §6.1 for the tracking limit this causes).
- In-app voice calling (masked calls) — later.
- Hired/chauffeur drivers, and cars the driver does not own — later.
- Cash payment.
- Demand-based / surge pricing.

## 4. Anti-goals (failure even if it "works")

- It turns into Uber: drivers chasing passengers, detouring on request, pricing for profit.
  This would also put drivers under commercial-transport rules (LASDRI card, vehicle
  registration as for Uber/Bolt drivers).
- Anyone rides or drives without verification.
- Phone numbers or personal details leak between users.
- Passenger prices drift above what a commuter pays for bus/BRT plus a little.
- Users routinely move off the app after meeting (kills safety guarantees and revenue).

## 5. Constraints

- **Legal: cost-sharing.** Prices are capped by distance so drivers recover costs rather
  than profit. The cap is a firm rule enforced by the system, not a suggestion. Legal
  review is deferred by the owner; not a blocker for the build.
- **Legal: holding money.** Collecting passenger money and paying drivers later must be
  done in a way Paystack and Nigerian rules allow (platform collects as a marketplace,
  pays out via Paystack Transfers). Legal review deferred by the owner; not a blocker.
- **Data protection.** NIN data and selfies are sensitive under the Nigeria Data
  Protection Act 2023: explicit consent at signup, store only what's needed (verification
  result, not raw ID documents where avoidable), restricted admin access, retention policy.
- **Devices and data.** Most users are on Android, many on mid/low-end phones and costly
  mobile data. Pages must be light and fast on 3G/4G.
- **Built by Claude with the owner, in this environment.** Third-party services run in
  test/sandbox mode during build; the owner creates real accounts (Paystack, identity
  check provider, Google Maps, Supabase, SMS provider, hosting) before launch.

## 6. Approaches considered

| Approach | Trade-off | Decision |
|---|---|---|
| A. One cross-platform mobile app (React Native) + web admin | Full product, store presence, background location works; longer to build | Not chosen |
| B. Android-native app first | Best on cheap phones; build twice later | Not chosen |
| C. Small manual trial on one route before building | Cheapest test of demand; not a real product | Not chosen as the build; recommended to run alongside (owner's network + simple landing page) |
| **D. Web application (mobile-first, installable to home screen)** | One codebase for passengers, drivers, companies and admin; no store approval; fast to ship and change. Weaker background location and notifications on iPhone | **Chosen by owner** |

### 6.1 The web limit that matters: live tracking

A web page can only send the driver's location reliably while it is **open and on screen**.
If the driver switches to Google Maps or locks the phone, updates stop. On iPhone, push
notifications work only if the user adds the app to their home screen.

**[Claude's call]** Mitigations for v1:
- The driver's in-trip screen *is* the map (route, pickup points, next passenger), and keeps
  the screen awake (Wake Lock API). Commuters mostly know their route, so they rarely need
  separate navigation.
- If location stops updating, the passenger and their shared link show "last seen X min
  ago at …" rather than a frozen dot pretending to be live.
- Boarding and drop-off are confirmed by code/tap (below), so trip records don't depend on
  continuous GPS.
- Code is structured so the web app can later be wrapped as a store app (Capacitor) for
  drivers, giving true background location, without a rewrite.

## 7. Decided by the owner

- Lagos daily commuting first; both one-off and regular (week/month) bookings.
- Poparide-style pricing: suggested price per seat from trip distance; driver may adjust
  within a cap. Not more expensive than a bus in spirit.
- Driver framing: "your commute pays for itself."
- Users come from the owner's network, companies, and the public — all with strong ID
  checks on both sides.
- Cancellation timeline with charges/penalties on both sides.
- Encourage keeping everything on the app, for security and privacy.
- Revenue: **public rides** — booking fee per seat paid by the passenger; **company groups**
  — monthly fee per company, staff pay seat price only (no booking fee), and the company
  may subsidise staff rides depending on the agreement.
- Web application, built here by Claude with the owner.
- Driver money released 2 hours after the trip.
- Drivers must own and drive their own car; hired drivers and non-owned cars are out of
  scope for now.
- ID-check costs absorbed by the business during the trial.

## 8. The product

### 8.1 Users and roles

One account can be both passenger and driver. Roles: passenger, driver (after driver
verification), company admin, platform admin.

### 8.2 Verification

Everyone:
1. Phone number with SMS one-time code.
2. NIN checked against the government database via an identity-check provider, plus a live
   selfie matched to the NIN photo. Name, date of birth and gender come from the NIN
   record, not self-entry.
3. Can browse without verifying; cannot book or post until verified.

Drivers additionally:
4. Driver's licence checked with FRSC (via provider).
5. Vehicle: plate number, make/model/colour/year, photos (front, back, interior), vehicle
   papers and insurance certificate (upload). **The driver must own the car and drive it
   themselves**: the owner name on the vehicle papers must match the NIN name (checked by
   admin). Hired/chauffeur drivers and family- or company-owned cars are not supported in
   v1 (owner decision).
6. Payout bank account, name-matched to the NIN name (Paystack account resolve).
7. Manual approval by an admin before first trip. **[Claude's call]**

**[Claude's call]** Provider: Prembly (IdentityPass) or Smile ID — pick whichever covers NIN
+ selfie + FRSC licence at the better price when the owner opens accounts. Code goes behind
one interface so the provider can be swapped; a fake provider is used in development.

Per-check costs (NIN, licence lookups) are **absorbed by the business during the trial**;
a one-time verification fee may be considered later (owner decision).

### 8.3 Posting a trip (driver)

- Origin, destination, and **2–6 named pickup/drop-off points** along the way chosen on a
  map (e.g. "Gbagada Phase 2 bus stop"). Passengers can only board/leave at these points —
  the driver never detours. **[Claude's call]**
- Departure time from the first point; estimated times at later points from the route.
- Seats offered (max = vehicle seats − 1).
- One-off (a date) or repeating (days of week, start date, optional end date). Repeating
  trips generate daily instances ahead of time (e.g. 5 weeks).
- Visibility: public, company group only, or both.
- Booking mode: instant booking (default) or approve each request (request expires if
  not answered within a set time, payment released back). **[Claude's call]**
- Preferences: women-only passengers (women drivers only), plus simple flags (no smoking,
  AC, quiet ride).
- Price: see 8.4.

### 8.4 Pricing

- Distance per segment = driving distance between the passenger's pickup and drop-off
  points (Google Directions), so a passenger riding half the route pays about half.
- **Suggested seat price** = segment km × rate per km, rounded to the nearest ₦50.
- Driver may adjust within a band set by admin (e.g. −30% to +20% of suggested). The
  upper bound is the legal cost-sharing cap and is enforced server-side.
- Rate per km, band, and rounding are admin settings, tied to fuel cost and reviewed when
  fuel prices change.
- **Proposed starting values (researched 2026-12-02, owner to confirm):**
  - Rate formula: `rate per km per seat = petrol ₦/L ÷ 10 km/L × 1.3 (wear, tyres,
    servicing) ÷ 4 (driver + 3 passengers share)`. With Lagos petrol ≈ ₦1,300/L
    (NNPC Lagos pump ₦1,289; depots ₦1,175–1,282, Nov 2026) → ≈ ₦42 → **₦40/km per seat**.
  - Band: **₦28–₦48/km** (−30% / +20%). ₦48 is the hard cap.
  - Booking fee (public rides): **₦100 flat per seat per ride**. Company group rides: ₦0.
  - Sanity check vs bus (approx. road distances; BRI fares from LAMATA's March 2026 table):
    Ikeja → Obalende ~20 km: ₦800 + ₦100 = ₦900 (BRI standard ₦720, but often plus a
    second bus/keke). Gbagada → Marina ~15 km: ₦700. Lekki Phase 1 → VI ~9 km: ₦450.
    Ajah → VI ~25 km: ₦1,100 (Berger → Ajah standard ₦1,710 for comparison).
  - Driver check: Ikeja → Obalende with 3 passengers earns ₦2,400 vs ≈ ₦2,600 fuel —
    the commute nearly pays for itself, without becoming profit.
- Passenger pays: seat price + booking fee (public) — or seat price minus company subsidy
  (company group, no booking fee).
- Booking fee: admin setting, flat ₦ amount and/or percentage, with min/max.

### 8.5 Searching and booking (passenger)

- Search: from, to, date/time (or "weekdays").
- Results: trips whose pickup point is within ~2 km of the passenger's start and drop-off
  point within ~2 km of their destination, departing within a time window, in the right
  order along the route. Shows driver first name + initial, photo, rating, verified badge,
  car, pickup point, time, seats left, price.
- Filters: women only, company group, time.
- Book options: this trip; or for a repeating trip, **this week** or **this month**
  (all remaining instances in the period; skipped days the driver has cancelled are not
  charged).
- Pay in app via Paystack: card, bank transfer, USSD. Week/month bookings are paid upfront.

### 8.6 Payments and money flow

- On booking, the passenger's payment is collected to the platform's Paystack balance and
  recorded in an internal ledger (per booking instance).
- After the trip is completed and a **2-hour** problem window passes (owner decision), the
  driver's seat share is released to their in-app balance; payouts to bank via Paystack
  Transfers, automatically (e.g. daily) once above a minimum. **[Claude's call]**
- A problem reported after the window is still handled by admin; any refund owed is
  recovered from the driver's future earnings. **[Claude's call]**
- Drivers always receive the full seat price, whether the passenger, the company, or both
  paid it. Drivers are not told a ride was subsidised.
- Refunds go back to the original payment method or to an in-app credit balance (passenger
  chooses; credit is instant). **[Claude's call]**
- No cash. Ledger is double-entry so every naira is traceable.

### 8.7 Cancellations and no-shows

All cut-offs and amounts are admin settings. **[Claude's call] starting values:**

Passenger cancels:
- More than 12 h before departure: full seat refund; booking fee kept.
- 12 h to 1 h before: 50% seat refund; the other 50% goes to the driver.
- Less than 1 h, or no-show: no refund; the driver gets the seat price.

Driver cancels:
- Passenger always gets a full refund including booking fee.
- More than 12 h before: recorded, no penalty if rare.
- 12 h to 1 h before: a strike.
- Less than 1 h, or doesn't turn up: a strike plus a fee deducted from future earnings.
- 3 strikes in 30 days: account paused pending admin review. Strikes also lower the
  driver's position in search results.

Week/month bookings: cancelling applies the rules per remaining day.

No-show proof: a driver can only mark a passenger as no-show after waiting at least 5 min
at the pickup point with location near it.

### 8.8 Trip day

- Reminders before departure (push; SMS fallback for the first reminder).
- Driver taps **Start trip**; their location is shared live with booked passengers.
- At pickup, the passenger shows a **4-digit boarding code**; the driver enters it to
  confirm boarding. **[Claude's call]** (proves the ride happened; protects both sides in
  disputes.)
- Quick messages: "I'm at the pickup", "2 minutes away", "Running 5 min late".
- Passenger can share a **live trip link** (no login needed, expires after the trip) with
  family via WhatsApp/SMS: driver name, car, plate, live position.
- **Emergency button** (both sides): one tap to call Lagos emergency numbers (112 / 767),
  sends an SMS with live location to the user's saved emergency contacts, and raises an
  urgent alert in the admin dashboard.
- Drop-off confirmed by driver tap (or auto when trip ends). Trip ends when driver taps
  **End trip**, or automatically after the last drop-off.

### 8.9 Chat and privacy

- Chat per booking, open from booking until 24 h after the trip; also between a passenger
  and driver before booking ("Is there space for a bag?").
- Phone numbers, emails and full surnames are never shown.
- Messages are scanned for phone numbers, bank account numbers, and phrases like "pay me
  directly" / "call me": the number is masked and both users see a short reminder why
  staying on the app protects them (safety, privacy, refunds only cover booked trips).
- Repeated attempts are flagged to admin.
- Report button on every chat and profile.

### 8.10 Ratings and reports

- After each trip both sides rate 1–5 with optional comment and quick tags.
- Profiles show average rating and number of trips.
- Low ratings (≤2) and all reports go to an admin review queue. Admin can warn, pause, or
  remove users.

### 8.11 Company groups

- Admin creates a company with a plan. Company admins invite staff by **verified work
  email domain** and/or **invite code**. Staff still complete full personal verification.
- Staff can post or find group-only trips, and also use public trips (public rules apply).
- Group trips: no booking fee.
- Subsidy rules per company (set by platform admin as agreed with the company):
  none / fixed ₦ per ride / % of seat price / full — with optional monthly cap per staff
  member and allowed routes/days.
- Company pays: monthly fee + subsidies, either by monthly invoice or prepaid balance
  topped up via Paystack. If the prepaid balance runs out, staff pay full price until
  topped up (staff are told). **[Claude's call]**
- Company portal: staff list, invites, subsidy usage, rides by staff member, invoices,
  CSV export.

### 8.12 Admin dashboard (owner's team)

- Driver verification queue (documents, provider results, approve/reject with reason).
- Users: search, view, warn, pause, remove.
- Reports, low ratings, chat flags, emergency alerts.
- Bookings and trips: view, refund, resolve disputes.
- Companies: create, plans, subsidy rules, billing.
- Settings: rate per km, price band, booking fee, cancellation cut-offs and penalties,
  search radius.
- Money: ledger view, pending payouts, failed transfers.
- Basic metrics per route/corridor: trips posted, seats offered, seats booked, fill rate
  — to see where supply and demand meet (the cold-start problem).

## 9. How it's built [Claude's call unless noted]

- **Web app:** Next.js (React, TypeScript), mobile-first, installable (PWA). One codebase
  with areas for passenger/driver, company portal, and admin.
- **Backend/database:** Supabase — Postgres with PostGIS (location matching), auth,
  realtime (chat, live location), file storage (vehicle photos/documents), row-level
  security so users only see what they should.
- **Payments:** Paystack (collections: card/transfer/USSD; Transfers for payouts;
  webhooks for confirmation).
- **Identity:** Prembly or Smile ID behind an interface (8.2).
- **Maps:** Google Maps Platform (map display, place search, driving distance/route).
- **SMS:** a Nigerian-capable provider (e.g. Termii) for login codes and emergency SMS.
- **Notifications:** web push, SMS fallback for critical events.
- **Hosting:** Vercel (web) + Supabase (managed).
- **Tests:** automated tests for pricing, matching, cancellation/refund maths, ledger, and
  subsidy rules — the places where mistakes cost money or trust.

## 10. Build order

1. **Foundations:** accounts, phone login, NIN + selfie verification, profiles, driver
   onboarding, admin verification queue.
2. **Trips and booking:** post one-off and repeating trips, pricing, search/matching,
   booking (day/week/month), Paystack payment, chat with masking.
3. **Trip day:** start/boarding codes/end, live tracking, share link, emergency button,
   completion, ledger, payouts, ratings, cancellations/no-shows/strikes.
4. **Company groups:** company portal, invites, group trips, subsidies, billing.
5. **Pilot readiness:** admin metrics, settings, polish, real accounts.

Pilot: one or two corridors (e.g. Lekki ↔ VI, Gbagada/Ikeja ↔ Marina) with the owner's
network and 1–2 partner companies, before opening widely.

## 11. Left to the builder

Database schema details, screen layouts and visual design, exact matching algorithm
tuning, notification wording, choice of SMS provider and identity provider (by price),
library choices within the stack above.

## 12. Open questions for the owner

1. Final app name (placeholder: SeatShare).
2. Starting rate per km and booking fee (8.4) — Claude to propose figures from current
   Lagos fuel prices and bus fares.
