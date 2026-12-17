# SeatShare: developer reference

Technical reference for SeatShare, the Lagos ride-sharing web app (Next.js + Supabase). For what the product is, see the [README](../README.md). To set up a new laptop step by step, see [setup-new-laptop.md](setup-new-laptop.md).

## Prerequisites

- Node 22+, pnpm 10+
- Docker (running daemon)

## Local setup

```bash
pnpm install
export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io   # only needed where public.ecr.aws is blocked (e.g. Claude's cloud container)
pnpm db:start     # starts local Supabase (auth, rest, db, storage, realtime, mail)
pnpm db:env       # writes .env.local and .env.test from the running stack
pnpm dev          # http://localhost:3000
```

### Demo data (to play around)

```bash
pnpm db:reset && pnpm demo:seed
```

This creates ready accounts (log in with code `123456`) and some Lagos trips:

| Phone | Who |
| --- | --- |
| `08000000001` | Bisi Lawal, driver: a trip leaving in about 20 minutes, plus weekdays 06:45 Ikeja → Marina |
| `08000000002` | Chidi Eze, driver: weekdays 07:15 Lekki → Victoria Island (approves each request), tomorrow 17:30 Marina → Festac. Also the **company admin** of Acme Ltd, with a tomorrow 08:00 Lekki → Victoria Island trip for Acme staff only |
| `08000000003` | Ada Okafor, passenger, with one emergency contact. **Acme Ltd staff** |
| `08000000004` | Tola Admin, staff (platform admin; `/admin/companies`) |
| `08000000005`, `08000000006` | spare: sign up as new users |

#### Company demo (Acme Ltd)

The seed also creates **Acme Ltd**: prepaid with a ₦100,000 balance (₦50,000 monthly fee), email domain `acme.ng`, and a 50% subsidy.

- **`/company`** (log in as Chidi, `08000000002`): the company portal with the monthly summary, staff and invites, `/company/billing` (balance, top-up through the fake checkout, invoices), `/company/rides`, `/company/usage` and the CSV export.
- **`/join`** (any verified user): join a company with its invite code (printed at the end of `pnpm demo:seed`, also on `/company`) or with a work email. For a work email at `acme.ng`, the 6-digit code is not sent anywhere in development: read it from the `body` of the newest `fake_outbox` row with `channel = 'email'`. Invite links look like `/join/<token>`, made on `/company/invites`.
- **Group trips:** as Ada, tick "Company trips only" on `/search` to find Chidi's Acme-only trip. Acme covers half the fare and the ₦100 booking fee is ₦0 for staff. A logged-out visitor or a non-member never sees it.
- **Platform admin** (Tola): `/admin/companies` creates companies, sets the subsidy rule and company admin, and marks invoices paid.

Use a normal window for one person and a private/incognito window for another. Run it again any time to start over (it wipes the local database).

Screens: see `design/screens/`.

Studio, analytics, edge runtime, imgproxy, vector and the pooler are disabled in `supabase/config.jsonc`.
Test phone numbers `08000000001` to `08000000006` (`+2348000000001`–`6`) accept OTP `123456` (no SMS is sent).

### Test on your phone

You can open the app running on your Mac from your real phone, over a secure link. You need Docker running, and the one-time `pnpm install` above. The first time you run `pnpm phone` it downloads the free Cloudflare tunnel tool, so that run takes a little longer. If the command says it could not get the tool, install it yourself:

```bash
brew install cloudflared
```

Start the database (if it is not already running):

```bash
pnpm db:start
```

Then start the phone link:

```bash
pnpm phone
```

After a few seconds it prints "Open on your phone" with a link and a QR code. Point your phone's camera at the QR code and open the link. Log in with one of the test numbers (`08000000001` to `08000000006`) and the code `123456`.

Good to know:

- The link is different every time you run `pnpm phone`, and it only works while the command is running. Press Ctrl+C to stop it.
- The link shows local test data only, never real accounts or money.
- While `pnpm phone` runs, anyone with the link can see and change everything in your local test database, so only share it with people you trust and never put real customer data in it.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm lint` / `pnpm typecheck` | ESLint / `tsc --noEmit` |
| `pnpm test` | Vitest: unit + integration (integration needs the local stack) |
| `pnpm test:unit` / `pnpm test:int` | Only `tests/unit` (no Docker) / only `tests/integration` |
| `pnpm admin:grant <phone>` | Make an existing user an admin (e.g. `pnpm admin:grant 08000000003`); prints the target Supabase URL |
| `pnpm user:delete <phone…>` | Delete users: their stored files, then the auth user (rows cascade); prints the target Supabase URL |
| `pnpm trips:generate` | Create upcoming trip instances (next 14 days) for repeating trips; safe to re-run |
| `pnpm check:env` | Validate the environment variables and the production guard; prints `OK` or the problems |
| `pnpm jobs:run` | Run the trip-day jobs once at the current time: expire requests, reminders, driver no-shows, auto-end, unconfirmed rides, release of earnings, refunds and payouts. Safe to re-run; each release, refund and payout is posted once |
| `pnpm test:e2e` | Playwright (uses preinstalled Chromium at `/opt/pw-browsers/chromium` if present) |
| `pnpm db:reset` | Re-apply migrations and seed |
| `pnpm db:test` | pgTAP tests (`supabase test db`) |
| `pnpm build` | Production build |

Payments use a fake checkout in development (`PAYMENT_PROVIDER=fake`): after "Pay" you land on `/dev/pay/<reference>`; "Pay (test)" posts a signed webhook to `APP_URL` (must match the app's URL, default `http://localhost:3000`).

## Trying trip day locally

- **Admin:** sign up the user in the app, then `pnpm admin:grant <phone>` (e.g. `08000000004`). Admins see `/admin/alerts` (emergency alerts) next to the Phase 1 and 2 admin pages. The e2e seeds `08000000004` as an active admin directly.
- **Start window:** a driver can start a trip only within 30 minutes of departure (`start_window_minutes`), so post a one-off trip departing 10 to 20 minutes from now. The passenger's boarding code appears shortly before then.
- **Payments:** book as usual; the fake checkout at `/dev/pay/<reference>` ("Pay (test)") confirms the booking.
- **Geolocation on a desktop browser:** the run screen and emergency button need location. Allow it in the browser prompt, and fake the position in Chrome DevTools: More tools, Sensors, Location, then pick "Other..." and enter a stop's coordinates (see `src/features/maps/places.ts`; check-in needs you within 200 m of the stop). Change the location to move the trip along.
- **Sharing:** "Share live trip" on `/rides/<bookingId>` gives a `/share/<token>` link that works logged out and refreshes about every 15 seconds.
- **Settlement:** earnings are released 2 hours after the trip ends and paid out once they reach `payout_min_kobo` (₦1,000). Run `pnpm jobs:run` after that time (or call `runJobs` with a later `now`, as `tests/e2e/phase3.spec.ts` does), then look at `/drive/earnings`. A driver needs a verified bank account on their approved application to be paid.

Environment variables are listed in `.env.example`. Never commit `.env.local` or `.env.test`.

## Going live

Follow [docs/deploy.md](deploy.md): accounts and keys, Vercel, webhooks, cron and a smoke-test checklist. Run `pnpm check:env` to validate your environment (it reads `.env.local` and the process environment, prints `OK` or lists the problems, and applies the production guard when `APP_ENV=production`).

## Data retention

Identity selfies and driver documents are personal data. Deleting a user (`pnpm user:delete`) removes their files and all their rows; audit log entries are kept with the admin reference cleared.
Documents of rejected or abandoned draft applications untouched for 90 days are to be deleted. For now this is manual, using the script above; it will be automated in Phase 5.

## Production

- `APP_ENV=production` turns on the production guard. Startup fails if any provider (`IDENTITY_PROVIDER`, `BANK_RESOLVER`, `MAPS_PROVIDER`, `PAYMENT_PROVIDER`, `NOTIFIER`, `MAILER`) is still `fake`. It defaults to `development`.
- `CRON_SECRET` (at least 32 characters) is required in production. Vercel Cron calls `GET /api/jobs/run` every 5 minutes (see `vercel.json`) with `Authorization: Bearer $CRON_SECRET`.
- The `fake_*` tables stay in the migrations but are unused in production.
- The `/dev` pages return 404 in production.
