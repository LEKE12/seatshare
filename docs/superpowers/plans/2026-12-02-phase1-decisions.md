# Phase 1 — decisions made during the build

Rulings taken on the owner's behalf while executing the Phase 1 plan, in order, each with its cost if wrong. Deferred items to pick up are at the end.

- Ruling: work on branch phase1-foundations in place, no separate worktree — repo has only docs, nothing to isolate from — cost if wrong: none.
- T4→T7 licence fake | DOB-gated fixtures | CONFLICT: T7 "Adaeze + ABC → not in your name" impossible (DOB mismatch → not_found). Ruling: add fixture NAM12345678 (Chidi Eze, Adaeze DOB); T7 tests both — spec 8.2 wants licence checks; cost: none |
- T4 text | fake DOB rule wording garbled | Ruling: fixture only when DOB equals — clearer |
- T8 requireAdmin test | integration can't call cookie-based actions | Ruling: add assertAdmin(db,userId)+NotAdminError tested in integration; 404 via e2e T9 — cost: none |
- Ruling: Supabase CLI 3.5 uses supabase/config.jsonc instead of config.toml — every later brief's "config.toml" means config.jsonc — cost: none.
- Ruling: twilio dummy provider enabled for local phone auth (plan anticipated) — ok.
- Ruling: rename src/middleware.ts → src/proxy.ts (Next 16 convention; plan named middleware.ts before knowing the version) — keeps build output warning-free — cost if wrong: trivial rename back.
- Ruling: Task 2 creates minimal /profile page (requireUser + phone) as login destination; Task 5 replaces — plan sends login to /profile before Task 5 builds it — cost: none.
- Ruling: `next` redirect param restricted to same-site relative paths — security — cost: none.
- Ruling: profile trigger skips users with null phone (phone NOT NULL; all users sign in by phone) — cost if wrong: email users lack profile (none exist).
- Ruling (T5): attempts created_at from deps.now; 23505 on nin_hash → duplicate outcome; 10s provider timeout via Promise.race; serverActions bodySizeLimit 6mb; requireVerified redirects consent→verify; integration users via admin API with unique phones — fills plan gaps — cost: low.
- Ruling: promote Minor #3 (avatar left in storage after failed save) into fix round — spec §5 data protection — cost: small.
- Ruling: e2e hermetic via Playwright globalSetup deleting the reserved e2e test users (+234800000000{1..4}) through admin API; Task 5 e2e uses new test number 08000000004 (add to config.jsonc test_otp) — cost: none.
- Ruling (T7): shared sniffFileType in src/lib/files/sniff.ts (incl PDF); doc replace = fresh path + upsert row + delete old; bodySizeLimit 9mb; today from deps.now; plate 23505 caught; messages for unverified/approved/submitted fixed; integration users verified directly via service role — fills plan gaps — cost: low.
- Ruling: 5-failures/24h cap applies per kind to drivers_licence and bank_account too — global constraint's cost rationale covers all paid lookups — cost if wrong: users locked out 24h after 5 bad entries.
- Ruling (T8): atomic status-guarded approve/reject; fixed messages via codes; UUID-validated id; adminId from session; grant script prints target URL — fills plan gaps — cost: low.
- Ruling: approveApplication gains 4th arg `checks` (plan text listed checks in rules but omitted from signature) — cost: none.
- Ruling: fix wave includes Important 1–5 + minors 6–12 (see final-fix-findings.md); doc images resized client-side to 1600px JPEG 0.8, PDFs capped 4 MB — Vercel body limit — cost if wrong: slightly lower doc image resolution for admin review.
- Ruling: duplicate-NIN check moved after provider/selfie match — prevents NIN membership probing (NDPA) — cost: one paid provider call per duplicate attempt.
- Ruling: retention rule 90 days for rejected/abandoned draft documents, manual via script until Phase 5 — cost if wrong: adjust number.
- Ruling: deferred (can wait per final triage): vehicle form values not echoed after error; rejected app resubmittable without edits; plate locked by abandoned drafts; T3 grant revokes; caps atomicity; isLicenceCurrent fail-closed; audit RPC — all before paid providers / Phase 2.
- Ruling: accept bodySizeLimit 4.5mb (4 MB PDF + multipart overhead; within Vercel cap) — cost if wrong: none.
- Ruling: accept JS-required document upload (client resize is the fix) — cost: no-JS users can't upload docs (negligible on smartphones).
- Parked — selfie cap 5 MB > avatars bucket 2 MiB — Ruling: real, deferred; only reachable by bypassing client resize; fix (MAX_SELFIE_BYTES 2 MiB) in Phase 2 first commit.
- Parked — NEXT_REDIRECT string check in document-form — Ruling: works today; switch to unstable_rethrow later.
- Parked — self-review read error ignored; removeFolder theoretical loop; PDF with empty file.type — Ruling: low risk, deferred.
- Parked — integration tests/operator scripts lack local-only guard against shell-exported prod env — Ruling: add vitest setup assertLocalSupabase before real projects exist (Phase 5).

## Deferred minor findings

- Task 1: minor (deferred): page.tsx still Next demo (Task 2+ replace with landing placeholder)
- Task 1: minor (deferred): env.ts import-time error should point to `pnpm db:env`
- Task 1: minor (deferred): server.ts/middleware read process.env directly, bypassing env validation
- Task 1: minor (deferred): smoke test passes on zod defaults
- Task 2: minor (deferred): sendCode discards Supabase error without logging
- Task 2: minor (deferred): +2340803… typo rejected (not required)
- Task 2: minor (deferred): requireUser builds next from x-pathname unvalidated (login page validates on consumption)
- Task 3: minor (deferred): revoke truncate/references/trigger from authenticated (defense in depth)
- Task 3: minor (deferred): pgTAP lacks positive-path asserts (admin reads audit log; A reads own doc; A insert into B folder rejected; driver_documents & avatars policies untested)
- Task 3: minor (deferred): handle_new_user search_path public vs ''
- Task 3: minor (deferred): no storage UPDATE policy → uploads must use fresh paths or service role (Task 7 uses service role)
- Task 4: minor (deferred): fake fixture lookups on plain objects (prototype keys) — use Map/Object.hasOwn
- Task 5: minor (deferred): cap check/insert not atomic (concurrent submits)
- Task 5: minor (deferred): no tests for timeout/throw path or 23505 race
- Task 5: minor (deferred): recordConsent uses new Date() not injectable clock
- Task 5: minor (deferred): log('passed') throw after verified save shows error though verified
- Task 5: minor (deferred): globalSetup listUsers first page only
- Task 5: minor (deferred): no committed test for assertLocalSupabase guard
- Task 6: minor (deferred): bank display names add "Bank" suffix (codes correct)
- Task 6: minor (deferred): isLicenceCurrent uses UTC date (≤1h grace in Lagos)
- Task 6: minor (deferred): isLicenceCurrent fails open on malformed date — Task 7 callers pass provider ISO dates only
- Task 7: minor (deferred): orphaned old object if remove fails
- Task 7: minor (deferred): bank attempts provider hard-coded 'bank-resolver'
- Task 7: minor (deferred): no tests for plate 23505 path / delete-new-object path; unverified test skips doc+bank steps
- Task 7: minor (deferred): attempt caps check-then-act (concurrency); doc race rollback non-atomic/untested; double period in reviewer note
- Task 8: minor (deferred): audit insert failure → lost audit row + misleading retry message (needs RPC/transaction)
- Task 8: minor (deferred): detail page swallows DB errors → 404 / partial "Unknown" view admin could act on
- Task 8: minor (deferred): requireAdmin comment inaccurate
- Task 8: minor (deferred): admin-review test cleanup can fail silently (reviewed_by FK no on-delete)
- Task 8: minor (deferred): tests don't assert audit details.checks or avatar signed URL
- Task 9: minor (deferred): e2e grants admin via service client not pnpm admin:grant; serviceClient lacks local guard; duplicated env parsing
