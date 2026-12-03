# Phase 5 (real providers and launch readiness): decisions and follow-ups

- **Plan:** `docs/superpowers/plans/2026-12-05-phase5-real-providers.md`.
- **Spec:** `docs/superpowers/specs/2026-12-01-lagos-rideshare-design.md`.
- **Process:**
  - 8 tasks, each reviewed;
  - a whole-branch review, one fix wave and a scoped re-review (all addressed);
  - the owner said "get going", so there was no design round.
- **Owner's setup guide:** `docs/deploy.md`. Run `pnpm check:env` before deploying.

## Gate (final run on a fresh database)
- lint and typecheck clean
- 682 unit and integration tests
- 339 pgTAP tests
- production build OK
- Playwright `phase1`–`phase4`, `ui` and `admin-settings` each pass on a fresh `db:reset`

## Rulings made during the build (owner should check these)
1. **Providers:** Vercel and hosted Supabase; Paystack, Termii, Resend, Google Maps, Prembly and web push.
   - Cost if wrong: swapping one adapter behind its interface.
2. **Passengers without an email:** Paystack needs one, so they get `p<id>@pay.<your domain>`. On localhost this becomes `pay.seatshare.invalid`.
3. **Retry cap:** refunds and payouts retry up to 5 times, with backoff of 10 min × 2^attempts. Only confirmed failures count, so a Paystack outage doesn't use up tries.
   - After 5, the item shows to staff on /admin/money with a Retry button.
   - A given-up refund's amount is held back from new refunds until staff press Retry, because it may already have reached the passenger.
4. **Emergency SMS limit:** at most 3 batches per hour, to the person's own contacts only.
   - Staff SMS always goes out.
   - Presses by people with no contacts don't count.
   - Two presses at the same instant could both send.
5. **Settings audit:** settings changes are logged with the admin's id as the target, because settings have no id.
6. **Unknown outcomes stay pending** (a timeout, a server error or a strange reply) and are checked with Paystack before anything is re-sent. We never risk paying twice.
7. **Late failures get reversed.** A payout or refund that Paystack fails after we recorded it is put back, once, after Paystack's own lookup confirms the failure.
   - The driver's balance or the refund is restored and paid again.
   - A passenger isn't told about a reversed refund; they get "Refund sent" when the retry succeeds.
8. **Bouncing payouts:** 2 bounced payouts in 7 days pause automatic payouts for that driver.
   - The driver is told once to check their bank details.
   - Staff see "Payout keeps bouncing". Changing bank details, or staff Retry, clears it.
9. **Ambiguous refund events:** a refund event that matches more than one of our refunds is left to the job, which checks with Paystack.
10. **Paystack "OTP for transfers" must be turned off** by the owner, or payouts stall.
11. **Provider formats were not checked live.** The proxy here blocked the Paystack, Termii, Resend, Google and Prembly docs, so the shapes follow their published APIs. Your test-key run is the real check.
12. **Phone alerts accept any public https push service.** The check rules out internal addresses, IPs, credentials and odd ports.
13. **Google cost guards:**
    - no search under 2 characters;
    - one Google call per search, with no detail calls;
    - a 5-minute cache;
    - 30 searches per minute per address (a soft cap per server).
    - Set a daily quota in Google Cloud as the hard cap.
14. **The live-trip share page shows the driver's exact position on a map,** but only while the passenger is booked or riding.
    - Cost if wrong: a one-line change to show only "near <stop>".
15. **Prembly:** the licence check's address and date format are guesses. Test with a Prembly test key before real drivers use it. Unknown replies count as "couldn't check right now", never as a rejection.
16. **`.env.example` is committed** with names only, no values.
17. **Jobs route:** each run is given up to 300 s, with no new job started after 240 s. The 5-minute schedule needs Vercel Pro, or cron-job.org.
18. **Stuck items:** a refund or payout still waiting on Paystack after 2 days shows to staff as "Waiting on Paystack for 2+ days".
19. **Re-sends count as attempts.** A re-send whose outcome is unknown also uses an attempt. This slows repeated re-sends.

## Owner actions before going live (all in `docs/deploy.md`)
- **Paystack:**
  - Turn off OTP for transfers and set the webhook URL.
  - On the test-key run, check bank codes, refunds and transfers.
- **Supabase:**
  - Set phone OTP expiry to 600 s.
  - Set up the Send SMS hook and copy its secret.
- **Termii:** register the "SeatShare" sender ID and confirm the API address on your dashboard.
- **Resend:** verify your domain.
- **Google:**
  - Restrict the server key by API and the browser key by your website address.
  - Set billing alerts and a daily quota.
- **Prembly:** run one test check of each kind.
- **Test keys first:** use test keys everywhere and walk through the smoke checklist, then switch to live keys.

## Parked minors (fine to leave for now)
- **Retried refund matching:** a retried given-up refund is matched by amount and time. In a rare case with two equal refunds on one payment this could under-refund, never double-pay.
- **Late refund-failed messages:** these may settle on the next job run instead of instantly.
- **Hook hardening:** replay de-duplication and secret rotation for the SMS hook.
- **Places cost:** session tokens for Places billing, and in-flight de-duplication.
- **Generated types:** `database.types.ts` was edited by hand in places; regenerate it on the next schema change.
- **Earlier phases:** the deferred minors in the Phase 3 and Phase 4 decision docs.

## Still open for the owner (from Phase 4)
- Is a suspended company still billed?
- Should a dispute refund made before release free up the employee's monthly cap?
