# Phase 4 (company groups): decisions and follow-ups

- **Plan:** `docs/superpowers/plans/2026-12-03-phase4-company-groups.md`.
- **Spec:** `docs/superpowers/specs/2026-12-01-lagos-rideshare-design.md` (§8.3, §8.4–8.6, §8.11, §8.12).
- **Process:** 8 tasks, each reviewed. Then a whole-branch review, one fix wave and a scoped re-review, which found all findings addressed.

## Gate (final run on a fresh database)
- lint and typecheck clean
- 460 unit and integration tests
- 302 pgTAP tests
- production build OK
- Playwright `phase1`, `phase2`, `phase3`, `phase4` and `ui` each pass on a fresh `db:reset`

## Rulings made during the build (owner should check these)
1. **UI rules added to the plan.** The plan was written before the UI refresh, so it gained a "UI" section: shared kit, menu mapping, bus saving after subsidy, screenshots.
   - Cost if wrong: small restyling.
2. **Work-email code requests are capped** at 5 per rolling hour and 10 per rolling 24 h.
   - Cost if wrong: a real user locked out of joining for up to a day.
3. **The driver must still be in the company for a group trip to show to staff.** If the driver leaves, a "group" trip stops taking new staff bookings and a "both" trip stays public. Existing bookings are honoured.
   - Cost if wrong: the driver gets only a note on /drive.
4. **The monthly cap counts the same bookings the company is charged for.** It uses the same set as the prepaid reservation. A full-refund passenger cancel frees the cap. A late cancel counts at what the company pays.
   - Cost if wrong: cap use is slightly off.
5. **Fully covered (₦0) ride cancelled by the passenger.** The company pays the driver the same share a paying passenger's cancel would give: full-refund window 0, half window half, no-refund window all.
   - Cost if wrong: the driver gets less than the plan's "whole subsidy" on half-window cancels.
6. **Prepaid at release is checked against the raw prepaid balance.** Any shortfall goes on the invoice. No balance goes below zero.
   - Cost if wrong: some rides are invoiced instead of drawn from prepaid.
7. **What release returns.** `release_booking` returns the payable plus the company share. The dispute audit `seat_refunded_kobo` holds only the passenger's part.
8. **A dispute refund after release does not free the employee's monthly cap.**
   - Cost if wrong: the employee has a little less subsidy that month.
9. **A company credit is never billed as a negative.** It can come from a dispute refund. It carries to the next invoice. Amount due = receivable minus what open invoices already ask for, never below 0.
10. **Simplifications in billing:**
    - no part-month bills;
    - overpayments stay as company credit;
    - invoice and low-balance notices are in-app and push only (email arrives with the Phase 5 provider).
    - Cost if wrong: admins without the app miss notices.
11. **Extra billing columns and helper functions** were accepted as implementation detail.
12. **The invoice "subsidy" line comes from the ledger,** with dispute refunds netted out. It is informational only.
13. **"Company paid" per ride** in the reports and CSV = what the ledger posted if released, else the reserved subsidy if charged, else 0. This matches invoices.
14. **Commit `5e67da2` credit line.** It is from the UI refresh and carries a different credit line. Rewriting pushed history was not allowed.

## Final review fixes (whole branch)
- **Late cancels:** a late passenger cancel now counts toward the cap and the prepaid reservation.
- **Blocked admins:** company data is hidden from paused or removed admins and from suspended companies. Staff can read only a company's id, name and status.
- **Account deletion:** it now anonymises company members instead of failing. Their work-email codes are deleted.
- **Invoice wording:** the label now reads "Already billed, paid or refunded".
- **Test order:** the pgTAP company count no longer depends on the order the checks run in.

## Open questions for the owner
- **Should a suspended company still be billed its monthly fee?** Today it is not invoiced.
- **A dispute refund before release still counts the full subsidy against the employee's cap,** although the company paid 0. This is a one-line change if you want it freed.

## Deferred minors (fine to leave; full list in the per-task reviews)
- **Task 1:** suspended-company semantics until suspension gets a UI.
- **Task 2:**
  - invite-code throttle;
  - confirm before Remove/Leave (Phase 5).
- **Task 3:**
  - the SQL hold trusts the seat price (pre-existing);
  - a tiny race when a member is removed between quote and hold.
- **Search cards:** they show the price before subsidy.
- **Task 5:** the ₦0 half-window share reads the refund % at release time, not cancel time.
- **Task 7:**
  - CSV has no UTF-8 BOM, which affects Excel accents;
  - small chip and link tidy-ups.
- **`phase2_rls_test`:** it fails on a database still holding demo or e2e data. This is pre-existing; run it after `db:reset`.

## Later (Phase 5)
- **Real providers:** Paystack (including company top-ups and invoices), SMS, email, maps, push.
- **Operations:** deploy and scheduled jobs.
- **Phase 3 must-dos.**
