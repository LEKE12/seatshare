# Phase 3 (trip day) — decisions and follow-ups

Plan: `docs/superpowers/plans/2026-12-04-phase3-trip-day.md`. Built task by task, with a review after each task, a whole-branch review and one fix wave. Final gate, run from `de2f5c2`:
- lint and typecheck clean
- 329/329 unit and integration tests (run twice)
- 183 pgTAP tests
- production build OK
- 7/7 Playwright journeys covering Phases 1–3

## Rulings made during the build (owner should check these)

Each ruling says what was decided, why, and what it costs if it is wrong.

### Accounts and removal
1. **Removing a user.** A removed user's account is anonymised, not deleted, whenever money records exist. Money rows cannot be deleted (restrict FKs).
   - **Driver application:** kept, with the plate replaced by `REMOVED-<id>` and the licence number cleared. The car and the bank details stay, for past bookings and outstanding payouts.
   - **Deleted:** documents, verification attempts, emergency contacts and notifications.
   - **Cost if wrong:** bank details are retained for removed drivers. Set an NDPA retention policy before launch.
2. **Removed driver's upcoming trips.** They are cancelled with full refunds, including the fee, and no strike or late fee. Passengers are notified.
3. **Account-status check fails closed.** If the check errors, the action is refused. Removing a user also clears their admin flag.

### Seats and bookings
4. **One live-seat rule everywhere.** A seat counts if the booking is requested, confirmed or boarded, or if it is pending payment with an unexpired hold. A passenger can hold only one live seat per trip day.
5. **Late-cancel fee posting.** The driver's late-cancel fee is posted against the driver only, not against any passenger's payment. The ledger's `payment_id` is required only for the cash, driver-payable and refund accounts.

### Approve-each-request trips
6. **Requests expire per day.** In a week or month booking, each day's request expires on its own (at the earlier of 60 min or 15 min before that day's departure). One approval still covers every day still waiting.
7. **15-minute cut-off.** Requests within 15 min of departure are refused at booking. If one slips through to payment, it is refunded automatically.
8. **Leftover requests at trip end.** Requests still waiting when a trip ends or is cancelled are expired with a full refund.

### Refund access
9. **Paused passengers keep access to their money.** A paused passenger can still answer "Did you ride?", report a problem with a ride, and file reports.

### Safety
10. **Share links show location only while the passenger is booked or riding.**
    - After drop-off the link shows "ended" with no location, and it stops working 1 h later.
    - Cancelled, no-show and similar bookings get no link at all.
    - An emergency on such a booking sends contacts a plain alert with no link.
11. **The emergency button never requires an active account.** Help is never blocked by a pause. Each alert message is sent independently, so one failure can't stop the others.

### Money movement
12. **Refunds and payouts are reserved before any money moves.** A row is claimed as "pending" first, and one payout runs per driver at a time.
    - **Stuck items:** a pending item older than 10 min is retried with the same reference.
    - **Destination:** a payout keeps the bank account it started with.
    - **Failed transfers:** after one fails, the driver is skipped until staff press Retry, which starts a new payout.
13. **Money totals are computed in the database.** Money pages show an error instead of zeros when loading fails.

### Staff
14. **Staff powers need an active account.** Staff means the admin flag and status 'active'.
    - Staff accounts cannot be changed in the app. Adding or demoting staff is done in the database, by the owner.
    - Pause, remove and reactivate each happen in a single all-or-nothing database step, with an audit row.

### Final review
15. **Lapsed trips.** A trip day nobody is booked on is closed once it is past departure plus 60 min. A late-cancel share kept by the driver is then paid out normally.
16. **Pausing a driver cancels their upcoming booked trips.** This applies to a third strike or a staff pause. Passengers get full refunds and are notified, and the driver gets no extra strike or fee.
    - A paused driver can still finish a trip already in progress, but can't start one.
    - The no-show job never penalises a driver who isn't active.
17. **Passengers can't cancel after departure.** If the driver doesn't show, the no-show job refunds them in full 60 min after departure.
18. **Fee back on driver-side failure.** A passenger who cancelled early also gets the ₦100 fee back if the driver later cancels, or is paused or removed.
    - Exception: a trip whose only bookings were passenger cancellations simply lapses when the driver is paused. The driver keeps the late-cancel share.
19. **Parked race at pause time.** A booking made at the very moment staff pause a driver may miss the cancel-on-pause step. The no-show job still refunds it in full, 60 min after departure.

## Must do before Phase 5 (real providers)
- **Paystack refund retries.** Paystack's refund API takes no client reference. Before a stuck refund is retried, check with Paystack whether the first attempt went through. Do the same for transfers.
- **Emergency SMS rate limit.** Required before a real SMS provider.
- **Job error handling.** One failing row should not stop a job's whole run (per-row error handling).
- **Failed refunds.** Cap the retries and show failed refunds to staff (today they retry hourly forever).
- **Fake provider tables.** The fake provider tables (`fake_*`) live in migrations and must be kept out of production.
- **Scheduled jobs.** Run `pnpm jobs:run` on a schedule. It works locally (`--conditions react-server`).

## Deferred minors (fine to leave)
- Confirmation dialogs on "End trip", "Cancel this day" and "Stop this trip".
- Copy and wording nits, the N+1 query on an admin page, a duplicated name helper and active-admin rule, test-depth gaps, and wake lock.
- No component test for the passenger page's live-update wiring. The e2e covers the journey.
- The e2e runs the jobs through a helper rather than the real `pnpm jobs:run` command.
- A half-cancelled passenger is not notified of the extra refund when their driver is removed.
- Report de-duplication, and whether removed users may still report.
