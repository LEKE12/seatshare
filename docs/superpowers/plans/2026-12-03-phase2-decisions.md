# Phase 2 — decisions made during the build

Rulings taken on the owner's behalf while executing the Phase 2 plan (trips and booking), in order, each with its cost if wrong. Deferred items to pick up are at the end.

## Rulings

- Ruling: work on branch in place, no worktree — nothing concurrent to isolate from — cost: none.
- T6→T7 PaymentProvider | T6 needs initializeCharge + env before T7 | Ruling: T6 adds PAYMENT_PROVIDER + APP_URL env and getPaymentProvider(db) with fake initializeCharge; verifyCharge stub returns {status:'pending'} until T7 completes it — cost: none
- T4 self | atomicity test is weak (route throws before any insert) | Ruling: implement trip+stops+instances insert as one SQL function post_trip(jsonb) so atomicity is structural; test that a DB-level failure (e.g. invalid stop data reaching SQL) leaves no trip — cost: none
- T7 self | fake pay page POSTs to APP_URL webhook | Ruling: APP_URL must match the dev/e2e server origin; implementer checks playwright baseURL/port and sets .env defaults accordingly — cost: none
- Ruling: trailer finding rejected — the session's attribution instruction fixes the trailer as "Claude Opus 5.5" for all commits; controller set it deliberately; reviewer assumed its own model — cost if wrong: one commit message line.
- Ruling: Task 3 seatPriceKobo uses integer round-half-up arithmetic; negative/non-finite segment throws — avoids float drift at .5 boundaries — cost if wrong: one helper rewrite
- Ruling: ⚠️ trips:generate has no scheduler — real but out of Phase 2 scope; Phase 5 (deploy) adds a daily cron; dev runs it manually — cost if wrong: one-offs >35 days out invisible until generator runs.
- Ruling: Task 5 minor "departed rides still listed" + missing pgTAP grant tests for search_trips/instance_detail folded into Task 6 (which redefines both functions): exclude pickup_at < p_now in both; pgTAP has_function_privilege asserts — user-visible stale results — cost if wrong: small SQL change
- Ruling: departed-vs-pickup mismatch → bookable only before the trip's departure: search_trips, instance_detail and quote exclude departure_at <= p_now (supersedes the pickup_at>=p_now ruling); DEPARTED stays as the race guard — passengers book before the driver sets off; simpler for drivers — cost if wrong: mid-route late bookings not possible (can relax later).
- Ruling: expired-hold flip kept; Task 7 brief amendment: confirm_payment treats the payment's bookings in ('pending_payment','expired') as candidates; marks refund_due when no seat is free OR passenger already has another live booking on that instance; Task 7 test "re-held after lapse, then pays old reference". Task 6 adds a test for the own-lapse re-book flip.
- Ruling: Task 7 — if initializeCharge throws, startBooking calls mark_payment_failed so the hold is released (Task 6 deferred minor, now owned by Task 7) — cost: none.
- Ruling: plan-mandated ledger gap overridden — captured money must always be recorded: on amount_mismatch and on success-after-failed, post a balanced txn debit paystack_cash = paid amount / credit refund_payable; return page shows "Your payment didn't match the booking; ₦X will be refunded." for those — spec §8.6 money integrity outranks plan text — cost if wrong: extra ledger rows for refunds Phase 3 must process anyway.
- Ruling: elevate Task 8 minors #1 (masked body can exceed 1000 → generic DB error) and #4 (sendMessageAction requireUser not requireVerified; global constraint) into fix round 1 — user-visible failure / stated constraint — cost: small.
- Ruling: ⚠️ realtime RLS token — implementer confirms browser client passes the user session to realtime (setAuth/ssr default) in fix round; Task 9 e2e exercises thread live view.
- Ruling: elevate Task 9 minor #5 (no automated test of getDriverTripDetail ownership/booked/held) into fix round 1 — ownership is a security rule — cost: small.
- Ruling: I2 (on delete cascade across payments/bookings/ledger/trips; user:delete wipes money records) deferred to Phase 3 and MUST land before Phase 5 real payments: restrict on money chain + delete-user refuses/anonymises when money rows exist — only the fake provider exists, no real money at risk; fix needs a delete policy and test-cleanup rework — cost if wrong: deleting a test user in dev loses fake ledger history.
- Ruling: fix wave scope = I1 (separator runs {0,3} + 4 bypass tests) + ISO date/time not treated as a phone number (M2) + align trips_select and can_view_trip with search's driver status='active' (M1) + list refund_due bookings on /bookings with amount to be refunded (M3) + pgTAP post_trip execute denied + return page shows pickup time — all cheap, user-visible or security-relevant — cost if wrong: small.
- Ruling: M4 (Paystack failed verify terminal → retry on same reference refunds instead of seats), M5 (chat 24h window for active one-offs; drivers can't start chats), M6 (account status not checked on book/chat) deferred to Phase 3/5 — need trip-day lifecycle, pausing, and the real provider — cost if wrong: edge-case UX, no money loss.
- Ruling: revert my M2 ruling — remove the ISO date/time exemption entirely (dates may be masked/flagged as before: false positives only inflate admin flags, while the exemption leaks phone numbers); keep separator-run fix; add the bypass inputs as must-mask tests. This is a revert of a controller ruling, done as a minimal follow-up commit rather than a second fix wave — cost if wrong: 'meet 2026-12-07 06:45' gets masked/flagged.

## Must land before Phase 5 (real Paystack)

- Restrict deletes across payments → bookings → ledger_entries and trips; user:delete must refuse or anonymise when money rows exist (final review I2).
- Webhook: unknown reference raising NOT_FOUND returns 500 — must return 200 with a real shared Paystack account.
- Paystack 'failed' verify treated as terminal; retries on the same reference become refunds instead of seats.
- Schedule `pnpm trips:generate` daily; gate /dev/pay out of production.

## Phase 3 (trip day) pickups

- Valid-hold confirm path must check the instance is scheduled and not departed once cancellations exist.
- Chat 24h-after-trip window for one-offs; drivers can start chats with booked passengers; account status (paused) checked on booking and chat.

## Deferred minors (triaged by the final review as safe to defer)

- Task 1: minor (deferred): no exact-2 MiB boundary test
- Task 2: minors (deferred): lagos.ts no range validation of date/time (callers must validate); searchPlaces('a') test asserts <=8 not ==8
- Task 3: minors (deferred): seatPriceKobo no rateKobo finite guard; no 9374m boundary test; getPricingSettings untested (cover via Task 4 integration)
- Task 4: minors (deferred): canPostTrips swallows query errors; getPlace outside try; band msg hard-coded ₦28/₦48 in messages.ts; is_verified_woman() per-row (wrap in select); no pgTAP for post_trip execute denied; no kind/fields check constraint; previewSeatPriceAction per-keystroke + stale example; form date min/max + values lost on redirect; messages round-trip test misses startDate msg; paused driver sees "Become a driver"
- Task 4: minor (deferred): message-array codes are positional — inserting a message shifts later codes (URLs are transient; acceptable)
- Task 5: minors (deferred): viewerIsVerifiedFemale duplicated (page+search.ts); getPricingSettings twice per search; InstanceDetail duplicated positions; day window end-1ms BETWEEN; ResultCard under src/app/search imported by trips page; getInstanceDetail tests for cancelled/own/dropoff<=pickup
- Task 6: minors (deferred): period `in DAYS` prototype keys (use Object.hasOwn); failed initializeCharge leaves hold (mark failed in Task 7); hold fn no price/position sanity checks; no overlapping multi-instance lock-order race test; month test hard-codes 22; double casts trips as unknown
- Task 7: minors (deferred): NOT_FOUND on unknown ref → 500 w/ real provider (Phase 5 must make it 200); confirmPayment returns failed for already-success; ignored errors (mark_payment_failed rpc, dev/pay upsert/fetch, my-bookings, return page); valid-hold path doesn't check instance scheduled/departed; return page shows departure not pickup time; car lookup not filtered to approved application; no partially_refund_due test; no test that dev/pay & return refuse other user's ref; ledger payment_id on delete cascade (should be restrict — plan-mandated)
- Task 7: minors (deferred): no test genuine failed charge leaves 0 ledger rows; no test for return-page refund copy; paid_after_failure sets paid_at
- Task 8: minors (deferred): participants see other side's flagged/flag_reasons; phrases lack word boundaries (brief wording); driver sees "Message driver" on own trip; no pgTAP privilege test for can_view_trip (security definer unnecessary); displayName duplicates search helper; own-trip test asserts only ok=false
- Task 8: fix round 1 implemented aef8b96; minor (deferred): chat files double-quoted vs repo single-quote style
- Task 8: minors (deferred): messages/[id]/page.tsx formatting inconsistent; listConversations sort relies on last_message_at maintenance
- Task 9: minors (deferred): spec lacks own local guard; seedUser throws on existing user; DOM-structure selectors + networkidle; getDriverTripDetail ignores supabase errors; trips imports displayName from chat
- Task 9: minors (deferred): URL guard has no unit test; driver-trip test single it
- Final: minors (deferred): 4+ separator chars still unmasked ('0803 -- 123 -- 4567'); no pgTAP calling can_view_trip for paused driver nor pinning driver_is_active grants; driver_is_active callable by anon (boolean only); fix report lacks raw gate output.

## Verification at merge time

Final head 157b942: lint, typecheck, 170 unit+integration tests, pgTAP PASS, build, Playwright e2e 6/6 (Phase 1 + Phase 2 journey).
