# Pilot Ready: decisions and follow-ups

- **Plan:** `docs/superpowers/plans/2026-12-09-pilot-ready.md`.
- **Spec:** `docs/superpowers/specs/2026-12-09-pilot-ready-design.md`.
- **Process:**
  - 6 tasks, each reviewed;
  - Task 1 needed one fix round and Task 6 needed two;
  - then a whole-branch review, one fix wave and a scoped re-review.

## Gate (final run on a fresh database)
- lint and typecheck clean
- 732 unit and integration tests
- 362 pgTAP tests on a fresh `db:reset`
- production build OK
- Playwright `phase1`–`phase4`, `ui`, `admin-settings` and `pilot` each pass on a fresh `db:reset`
- **Known:** `pilot_test.sql` test 15 fails if pgTAP runs straight after the other tests without a reset. Its purge count includes search rows those tests left behind. The purge itself is correct. Same precedent as `phase2_rls_test`: run `pnpm db:reset` before `pnpm db:test`. Fix later by counting only the test's own rows.

## Owner decisions
1. **Suspended companies get no monthly-fee invoice.** This was already how it worked; a test now pins it.
2. **A refund before release frees the monthly limit (Claude's call; the owner said "make the call").** A dispute refund made before the driver's earnings are released no longer counts against the staff member's monthly subsidy limit, because the company paid nothing.
   - A refund after release still counts, as the Phase 4 ruling says.
   - Built with a `refunded_before_release` flag on the booking. Existing refunded bookings were backfilled.

## Rulings made during the build (owner should check these)
1. **Areas:** 19 fixed Lagos areas. A stop more than 4 km from every area centre counts as "Other".
   - The centres for Ojota, Ketu, Lekki–Chevron and Apapa are approximate.
   - Cost if wrong: a few stops land in a neighbouring area.
2. **A trip's route is its first area → last area.** Supply columns are approximate for mid-route searches. The "No car" column is exact.
3. **"No car" = all full + no trip at all.** The CSV shows the two separately.
4. **Booked seats** count confirmed, boarded, not boarded, completed and no-show bookings. Requests and unpaid holds are not counted.
   - The search page's "seats left" still reserves seats for requests and unpaid holds. That's intended: seats being held aren't free to book.
5. **Repeated searches:** the same browser searching the same route, date and departure hour within 10 minutes counts once.
   - A different date counts again, so someone flipping between days counts once per day.
   - The record keeps the departure hour, not the date.
   - Repeats are suppressed in each server's memory, so a second phone or a second server counts again.
   - Cost if wrong: demand slightly over-counted.
6. **Search speed:** the search record is written while the search page loads, which adds one small database write per search. It can be moved off the page later.
7. **Where the iPhone install card shows:** on Profile, and on the page a passenger lands on after paying (`/bookings/return`), when the booking is confirmed.
8. **`pnpm phone` gives full access to the local database.** While it runs, anyone with the link can see and change everything in the local test database. The README says so.
   - Fine for test data. A per-run secret key was not added.
   - Cost if wrong: someone holding the link during a run could change your local test data.
9. **Untested on a real Mac.** The tunnel and QR code could not be tried here, because this container can't reach Cloudflare. The owner's first run is the real test.
10. **Approved as built** (process rulings, no owner action):
    - Task 1 kept search working when full trips started coming back.
    - The extra tests and regression fixes were folded into the fix rounds.

## Parked minors (fine to leave)
- **Icon corners:** the "any" icons (192 and 512 px) have white corners outside the rounded square. The maskable icon, which phones use, is full-bleed.
- **Dismissed install card:** a future-dated dismissal saved in the browser would hide the card indefinitely.
- **Failed search write:** the repeat marker is set before the write, so a failed write won't be retried for 10 minutes.
- **Logged-out visitors locally:** logged-out visitors with no forwarding address share one repeat key. Only on local; Vercel always sends the address.
- **Routes CSV errors:** the CSV route returns a bare error on a database failure.
- **Untested `pnpm phone` wiring:** only its decision helpers are unit-tested.
- **`pnpm phone` exit code:** if the dev server fails (for example port 3000 already in use), it stops but exits with code 0.
- **Routes queries:** each paged read makes one extra empty-page request.
- **Cap tests:**
  - the backfill was checked by reading, not by a test;
  - there's no database constraint tying the new refund flag to `released_at` (only `resolve_dispute` sets it);
  - the pgTAP after-release case is built by hand; the integration test covers the ledger path.

## Still open for the owner
- Run `pnpm phone` once on the Mac and say if the QR link opens the app and login works.
