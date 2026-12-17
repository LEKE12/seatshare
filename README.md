# SeatShare

**Share the ride to work across Lagos.** Car owners who already make a trip sell their empty seats. Passengers get a clean, verified car at about the cost of the bus.

> **SeatShare** is a working name until the owner picks the final one.

**Other documents:**

| You want to… | Read |
|---|---|
| Understand what SeatShare is and how it works | this page |
| Run the app on a new laptop, step by step | [docs/setup-new-laptop.md](docs/setup-new-laptop.md) |
| Look up developer commands, demo accounts and test tips | [docs/development.md](docs/development.md) |
| Put the app live with real payments, SMS and maps | [docs/deploy.md](docs/deploy.md) |
| Read the full design and every decision made | [docs/superpowers/](docs/superpowers/) (specs and plans) |

---

## 1. The idea

Getting to work in Lagos is hard. Buses and BRT are crowded and not always safe. Ride-hailing (Uber, Bolt) is too expensive to use every day. Meanwhile thousands of private cars make the same Mainland ↔ Island trip every morning with empty seats.

SeatShare connects the two, in the style of Poparide in Canada:

- **Drivers** are ordinary car owners already going to work. They post the trip they're making anyway and sell their empty seats. They **never change their route** for a passenger and **don't run a taxi business**; they share the running costs. The pitch to drivers: **"your commute pays for itself."**
- **Passengers** book a seat in a verified car at about bus cost, not a premium price.
- **Everyone is verified**, every trip can be tracked live, and **nobody ever sees anyone else's phone number**. Chat, payment and planning all stay in the app.

### Why this can work where others didn't

Earlier Lagos ride-share attempts (GoMyWay 2015–2017, Jekalo 2015) faded or shut down when funding stopped. SeatShare is designed to be **a profitable business from small numbers**:
- it earns a small fee on each seat and a monthly fee from companies;
- it starts on one or two busy routes, so drivers and passengers find each other.

The biggest known risk is the **cold start**: too few drivers or passengers on a route for either side to find a match. The admin **Routes** page exists to watch exactly that.

### What SeatShare must never become

- **Uber.** No drivers chasing passengers, no detours on request, no pricing for profit. That would also put drivers under commercial-transport rules.
- **Unverified.** Nobody rides or drives without ID checks.
- **Leaky.** Phone numbers and personal details are never shared.
- **Expensive.** Prices must stay close to bus/BRT plus a little.

---

## 2. Who uses it

One account can be both a passenger and a driver.

| Who | What they do |
|---|---|
| **Passenger** | Searches for a ride, books and pays in the app, rides, rates the driver. |
| **Driver** | Gets extra checks, posts trips, accepts passengers, is paid to their bank after each trip. |
| **Company admin** | Runs a private ride group for their staff, may pay part of staff fares, gets monthly invoices. |
| **Platform admin** (the SeatShare team) | Approves drivers, handles reports and emergencies, manages money, companies and settings, and watches route numbers. |

---

## 3. How it works

### Signing up and verification
1. **Phone login.** Enter a Nigerian phone number and type the 6-digit code sent by SMS.
2. **Identity check.** Everyone checks their **NIN** against the government record and takes a **live selfie**, which is matched to the NIN photo. Name, date of birth and gender come from the NIN record, not from typing.
3. Anyone can browse trips, but **only verified people can book or drive**.

Drivers also provide:
- a **driver's licence**, checked with FRSC;
- **car details and photos**;
- **vehicle papers and insurance**: the car must be theirs and in their own name;
- a **bank account** in their own name.

A SeatShare admin then approves the driver before their first trip.

### Posting a trip (driver)
- **The route:** pick where you start and finish, plus **2–6 named stops** along your usual way (for example "Gbagada Phase 2 bus stop"). Passengers can only get on and off at these stops, so you never detour.
- **When:** set the departure time. Make it a **one-off** trip, or **repeating** (for example every weekday).
- **Seats and price:** choose how many seats to offer. SeatShare suggests a price that you can adjust a little (see Pricing).
- **Options:**
  - women-only (for women drivers);
  - no smoking, AC, quiet ride;
  - **instant booking**, or **approve each request**.
- **Who can see it:** for company staff, everyone, the company group only, or both.

### Finding and booking a ride (passenger)
1. Search **from**, **to**, a date and an optional time. SeatShare shows trips with a stop within about 2 km of where you start and finish, at around your time.
2. Each result shows the driver's first name and initial, photo, rating, verified badge, car, pickup stop and time, seats left and price. It also shows how much you save against the bus.
3. Book **one trip**, or a whole **week** or **month** of a repeating trip.
4. **Pay in the app** with Paystack (card, bank transfer or USSD). There's no cash.

### Trip day
- **Reminders** go out before departure.
- **Live tracking:** the driver taps **Start trip**, and their position is shared live with booked passengers.
- **Boarding code:** at the pickup stop the passenger shows a **4-digit code**, and the driver types it in. This proves the ride happened, which protects both sides.
- **Quick messages:** "I'm at the pickup", "2 minutes away", "Running 5 min late".
- **Share live trip:** a passenger can send family a link (WhatsApp or SMS) to follow the car live. No login is needed, and the link stops working after the trip.
- **Emergency button:** for both sides. One tap calls Lagos emergency numbers (112 / 767), texts your saved emergency contacts with your live location, and raises an urgent alert for the SeatShare team.
- **Ending the trip:** the driver taps **End trip**. If they forget, the trip ends automatically.

### Chat and privacy
- **In-app chat:** passengers and drivers chat about a booking, or before booking ("Is there space for a bag?").
- **Nothing personal is shown:** no phone numbers, emails or full surnames.
- **Contact details are masked:** if someone types a phone number, a bank account or "pay me directly", it's hidden, with a reminder that staying in the app keeps both sides safe and covered by refunds. Repeated attempts are flagged to the SeatShare team.
- **Report button:** on every chat and profile.

### After the trip
- **Ratings:** both sides rate each other from 1 to 5, with an optional comment.
- **Review queue:** low ratings and all reports go to the SeatShare team, who can warn, pause or remove users.

---

## 4. Money

### Pricing (starting values; admins can change them)
- **Suggested seat price** = distance between the passenger's pickup and drop-off × **₦40 per km**, rounded to the nearest ₦50. Passengers riding half the route pay about half.
- **Driver adjustment:** drivers can set from **70% to 120%** of the suggested price. The 120% ceiling is a hard limit, to keep it cost-sharing and not profit.
- **Booking fee:** **₦100 per seat** on public rides. This is how SeatShare earns. Company group rides have no booking fee.
- **Examples:**
  - Gbagada → Marina (about 15 km): about **₦700**;
  - Lekki Phase 1 → VI (about 9 km): about **₦450**;
  - plus the ₦100 fee on public rides.

### Where the money goes
1. **Booking:** the passenger pays when booking. SeatShare holds the money and records every naira in a double-entry ledger.
2. **Release:** **2 hours after the trip ends** (a window to report problems), the driver's share is released to them.
3. **Payout:** once a driver has at least **₦1,000**, it's paid **automatically to their bank** through Paystack.
4. **Full seat price:** drivers always get the whole seat price, whoever paid it (the passenger, the company, or both).

### Cancelling (starting values)

| Who cancels | When | What happens |
|---|---|---|
| Passenger | 12 h or more before | Full seat refund (the booking fee is kept) |
| Passenger | 1–12 h before | Half the seat price back; the driver gets the other half |
| Passenger | Under 1 h, or doesn't show | No refund; the driver gets the seat price |
| Driver | Any time | The passenger gets everything back, including the booking fee |
| Driver | Within 12 h | A strike. Within 1 h, or not turning up: a strike plus a ₦1,000 fee |
| Driver | 3 strikes in 30 days | The account is paused for review |

A driver can only mark a passenger as a no-show after waiting at least **5 minutes** at the stop.

---

## 5. Company groups

Companies can give their staff a private ride group:
- **Joining:** staff join with a **work email** (for example @acme.ng) or an **invite code**, and still do the full personal ID check.
- **Group trips:** only that company's staff can see them, with **no booking fee**.
- **Paying part of the fare (optional):** the company can pay a fixed amount, a percentage, or the whole fare, with an optional **monthly limit per staff member**.
- **How the company pays:**
  - a **monthly fee** plus what it paid towards rides;
  - either from a **prepaid balance** (topped up by Paystack) or by **monthly invoice**;
  - a suspended company is not invoiced.
- **Company portal:** staff list, invites, rides by person, usage against limits, invoices and a CSV export.

---

## 6. The admin dashboard (SeatShare team)

Admins open it at `/admin/queue`; there's no link from the normal app screens.

- **Queue:** driver approvals, with documents and check results.
- **Users:** search, view, warn, pause, remove.
- **Alerts:** emergency alerts, reports, low ratings, flagged chats.
- **Money:**
  - the ledger, payouts and refunds;
  - anything stuck or failed, with a **Retry** button.
- **Companies:** create companies, set subsidy rules, mark invoices paid.
- **Routes:** for each route (for example "Gbagada → Marina"), trips and seats offered against seats booked. Also how many people **searched** and how many **found no car**. This shows where to recruit drivers next. Searches are recorded anonymously.
- **Settings:** prices, fees, cancellation rules and timings, all without touching code.

---

## 7. On your phone

SeatShare is a **website that works like an app**. There's nothing to download from an app store:
- **Built for phones:** it's designed for phones first, including mid-range Android phones on mobile data.
- **Home Screen:** it can be added to the **Home Screen** and then opens full-screen with its own icon. On iPhone, **trip alerts only work after adding it to the Home Screen**; the app shows iPhone users how.
- **One limitation of being a website:** the driver's live location only updates while the trip screen is open. The trip screen keeps the phone awake, and passengers see "last seen X min ago" if updates stop. A store app for drivers may come later.

---

## 8. Where the project is

| Phase | What it added | Status |
|---|---|---|
| 1. Foundations | Phone login, NIN and selfie checks, profiles, driver applications, admin approval | ✅ Done |
| UI refresh | The current look and feel | ✅ Done |
| 2. Trips and booking | Posting trips, pricing, search, booking, payment, masked chat | ✅ Done |
| 3. Trip day | Boarding codes, live tracking, share link, emergency, cancellations, payouts, ratings | ✅ Done |
| 4. Company groups | Company portal, invites, group trips, subsidies, billing | ✅ Done |
| 5. Real providers | Paystack, Termii SMS, Resend email, Google Maps, Prembly ID checks, web push, deploy guide | ✅ Done |
| Pilot ready | Routes numbers, anonymous search demand, installable app, `pnpm phone` | ✅ Done |

**Next steps before launch:**
1. **Test-key run:** create the real accounts and run everything with test keys. Follow [docs/deploy.md](docs/deploy.md).
2. **Small pilot:** one or two routes (for example Lekki ↔ VI and Gbagada/Ikeja ↔ Marina) with the owner's network and one or two partner companies.

**Later (not in the first version):**
- trips between cities, such as Lagos ↔ Ibadan;
- other cities;
- app-store apps;
- masked phone calls;
- drivers using cars they don't own.

There's also no cash, and no surge pricing.

---

## 9. What it's built with

For the curious. The [developer reference](docs/development.md) has the detail.

| Part | Tool |
|---|---|
| Website / app | Next.js (React, TypeScript), Tailwind CSS |
| Database, login, live updates, file storage | Supabase (Postgres with PostGIS) |
| Payments and payouts | Paystack |
| ID checks | Prembly |
| Maps and place search | Google Maps Platform |
| SMS | Termii |
| Email | Resend |
| Phone alerts | Web push |
| Hosting | Vercel and Supabase |
| Tests | Vitest, pgTAP (database), Playwright (clicks through the app) |

While developing, every outside service has a **fake stand-in**. So the whole app runs on a laptop with no accounts or keys, using demo users who log in with the code `123456`. See [docs/setup-new-laptop.md](docs/setup-new-laptop.md).
