# SeatShare UI refresh — design

Date: 2026-12-03. Owner approved the look from `design/mockups.png` (home, search results, trip page, trip day) and asked to include the bus-fare saving.

## Intent

SeatShare works end to end, but every screen is plain black and white, with no menu and no identity. The owner wants it to look and feel like a finished, trustworthy app, using Poparide as the benchmark. The model is a clean, friendly, phone-first layout: a search-led home, clear ride cards, trust badges and a simple menu. The design should also show off what SeatShare does differently: a Lagos feel, a visible saving against the bus, verified people, and safety on trip day.

## Goals
- One consistent visual identity on all 36 pages:
  - Deep Lagos green as the main colour; danfo yellow as the accent.
  - Red is only for emergency and destructive actions.
  - White rounded cards on a soft grey background, using the Geist font.
- Easy movement around the app:
  - Signed-in people get an app bar with the logo and their avatar.
  - A bottom menu (Find, Offer, My trips, Messages, Profile) shows on phones. On wide screens the same links sit in the top bar.
  - Admin pages keep their own admin menu, restyled.
- Screens that follow the mockups:
  - **Home:** a hero, a search card and "Your next ride" when signed in.
  - **Search results:** ride cards showing the times, a stop line, the price, seats left, badges and a driver row with a Verified badge and rating.
  - **Trip page:** a stop timeline with pickup and drop-off highlighted, a driver card, preference chips, a price breakdown with the saving, and a sticky book bar.
  - **Trip day:** a status chip, a large boarding code, the pickup card, Share live trip, and a big red Emergency button with a line saying who it alerts.
- **Bus-fare saving.** A new pricing setting, `bus_fare_per_km_kobo`, holds the bus fare per km.
  - Default: 6000 kobo (₦60/km), my call; staff can change it in the database.
  - Bus fare for a segment = `seatPriceKobo(segmentM, busFarePerKm, settings)`. This reuses the existing rounding, so prices and fares round the same way.
  - Saving = bus fare − (seat price + booking fee), meaning what the passenger actually pays.
  - Show "Save ₦X vs bus" (yellow chip) only when the saving is ₦100 or more. Otherwise show nothing.
  - It appears on search results, the trip page and checkout.
- The other new features also get designed treatment:
  - A women-only badge (pink).
  - Instant vs "Driver approves" chips.
  - Status chips for bookings (Confirmed, Requested, Cancelled and so on).
  - A driver earnings summary card.
  - An empty-state message on every list.

## Non-goals
- No change to behaviour, rules, money or permissions. Every action, guard and query stays as it is. This is a presentation change, plus one read-only pricing figure.
- No real map. A map arrives with the real maps provider in Phase 5. The trip-day screen keeps its existing live status and location text, styled as a card.
- No "0.8 km from you" distance: search doesn't compute it.
- Bus fare doesn't cap the driver's price. The existing rate band stays the only rule.
- No dark mode for now. Light only.
- No photos or illustrations that need outside assets.

## Anti-goals (failure even if it looks nice)
- Breaking any feature or test. All existing labels, button names and form field names that tests or server actions depend on keep the same accessible names. Where wording must change, the tests change with it, in the same commit.
- Copying Poparide's brand. SeatShare keeps its own name, logo, colours and wording.
- A half-done feel. Driver, admin, trip-day and error screens are restyled too, not just the passenger path.
- Emergency, cancel and money actions becoming harder to find or easier to hit by mistake.

## Approaches considered
1. **Own style kit, then every screen (chosen).** A few shared Tailwind-based building blocks, then each page reworked to use them. This adds no new dependencies, keeps the existing tests as a safety net, and gives a consistent result.
2. **A ready-made component library (e.g. shadcn/Radix).** It is more polished out of the box, but it brings new dependencies and a larger rewrite, so there's more risk of breaking working flows.
3. **Restyle only the main passenger screens.** This is faster, but the driver, admin and trip-day screens would stay plain: a half-done feel.

The owner went with my pick, option 1.

## Decided parts of the how
- **Theme:** Tailwind v4 `@theme` tokens in `globals.css`:

  | Token | Value |
  | --- | --- |
  | brand | `#0E5E4A` |
  | brand-soft | `#E7F3EE` |
  | accent | `#FFC72C` |
  | accent-soft | `#FFF6D6` |
  | ink | `#16201C` |
  | muted | `#5D6B66` |
  | line | `#E3E8E6` |
  | danger | `#D92D20` |
  | page background | `#F6F8F7` |

  The body uses Geist, replacing the current Arial override.
- **Shared UI components in `src/components/ui/`:**
  - Button: primary, secondary/outline, accent and danger variants. Renders a `<button>` or a `Link`.
  - Card, Chip/Badge (with tones), Field (label + input/select/textarea styling), Avatar (photo or initials), RouteLine (stops with times and highlighted pickup/drop-off) and EmptyState.
  - PageHeader (title, optional back link).
  - Logo (inline SVG: a yellow tile with a car, plus "Seat**Share**").
  - Icons as small inline SVGs, with no icon library.
- **App shell:** `src/components/shell/`, with an app bar and a bottom nav. The active tab comes from the current path. Signed-out visitors see a "Log in" button in the app bar instead of the avatar and bottom nav. The shell is applied through the root layout, or a route-group layout, so every signed-in page gets it. Admin pages get the shell plus the restyled admin menu. Public pages (`/share/[token]`, `/login`, onboarding) get a minimal top bar and no bottom nav.
- **Bus-fare saving:**
  - A migration adds `bus_fare_per_km_kobo int not null default 6000 check (> 0)` to `pricing_settings`.
  - `PricingSettings` gains `busFarePerKmKobo`.
  - A pure function `busSavingKobo(segmentM, seatPriceKobo, bookingFeeKobo, settings): number | null` returns the saving, or null when it is under 10000 kobo.
  - Search results and trip detail carry `busSavingKobo`. Both SQL functions already return `segment_m`, so the saving is computed in TypeScript with no SQL function change.
- **Mockups:** `design/mockups.html` / `.png` are the visual reference.

## Left to the builder
- Exact spacing and type sizes, beyond matching the mockups.
- How to group pages into tasks.
- Icon drawings.
- The wording of empty states. It should be plain, friendly English.
- Whether the shell lives in the root layout or a route group, as long as the public pages above stay without the bottom nav.
