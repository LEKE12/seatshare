# UI refresh — decisions and follow-ups

- **Spec:** `docs/superpowers/specs/2026-12-03-ui-refresh-design.md`.
- **Plan:** `docs/superpowers/plans/2026-12-03-ui-refresh.md`.
- **Process:** 8 tasks, each reviewed, then a whole-branch review and one fix wave.
- **Screenshots:** `design/screens/`.

## Gate
- lint and typecheck clean
- 341 unit and integration tests
- 183 pgTAP tests
- production build OK
- Playwright `ui`, `phase1`, `phase2` and `phase3` all pass, each run on a fresh database

The last fix, role-based chat quick replies, was re-checked with lint, typecheck, unit and phase2.

## Rulings made during the build (owner should check these)
1. **Bus fare default.** It is ₦60/km (`pricing_settings.bus_fare_per_km_kobo` = 6000). The saving compares the bus fare with what the passenger actually pays: seat plus fee. It is shown only when it is ₦100 or more.
   - **Cost if wrong:** savings shown are too high or too low. Fix by changing the setting in the database.
2. **Saving across days.** At checkout, a week or month booking shows the saving summed over all days.
3. **No Log out button.** The app has never had a logout action. Adding one would change behaviour, so it was left out of a look-only change.
   - **Cost:** people can't log out from the app yet. This should be added next.
4. **"Accept" kept on driver requests,** not "Approve", because the tests use that name.
5. **No booking-mode badge on the driver's trip list.** The list's data doesn't include the booking mode, and this work changed no queries.
6. **The "Verified" badge shows on every driver in search.** Only verified drivers can post trips, so this is true today.
   - **Cost:** it would become wrong if verification could ever be revoked.
7. **Profile page.** The "Find a ride" and "Messages" rows were removed because the bottom menu already has them.
8. **One saved change carries a different credit line.** Commit `5e67da2` credits "Claude Sonnet 5.5" instead of the project's standard line. Rewriting pushed history was not allowed, and the code is unaffected.
9. **Test locator.** Tests find the app-bar "Log in" link by its exact name, so it doesn't clash with the home page's "Log in / Sign up".
10. **Last fixes after the final re-check.** Chat quick replies per role, and recaptured gallery images, were finished by one more pass of the same fixer instead of being left open.

## Gaps found (existed before this work)
- No way to log out.
- No real map on trip day. It arrives with the real maps provider in Phase 5.
- The search doesn't know how far the pickup is from you, so there is no "0.8 km from you".

## Deferred minors (fine to leave)
- **Dates:** admin pages other than the drivers list still show dates as `2026-12-03`.
- **Unused shared-kit pieces:**
  - three icons (`IconAlert`, `IconPin`, `IconStar`);
  - `buttonClass`;
  - `Logo compact`.
- **Test depth:**
  - `ui.spec.ts` is one long test;
  - it has no long-text overflow case;
  - it doesn't check the share link signed out.
- **Small wording and look points:**
  - the failed-payout badge on the money page is grey;
  - signed-in people see their avatar on the minimal top bar;
  - "Message driver" shows on rides that are no longer active.
- **Bus-fare code:** `quoteBooking` loads the pricing settings twice, and the generated database types are out of alphabetical order.
