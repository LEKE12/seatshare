# SeatShare

Lagos ride-sharing web app (Next.js + Supabase). Phase 1: sign-up, identity checks, driver applications, admin review.

## Prerequisites

- Node 22+, pnpm 10+
- Docker (running daemon)

## Local setup

```bash
pnpm install
export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io   # pull Supabase images from Docker Hub
pnpm db:start     # starts local Supabase (auth, rest, db, storage, realtime, mail)
pnpm db:env       # writes .env.local and .env.test from the running stack
pnpm dev          # http://localhost:3000
```

Studio, analytics, edge runtime, imgproxy, vector and the pooler are disabled in `supabase/config.jsonc`.
Test phone numbers `+2348000000001` to `+2348000000003` accept OTP `123456` (no SMS is sent).

## Commands

| Command | What it does |
| --- | --- |
| `pnpm lint` / `pnpm typecheck` | ESLint / `tsc --noEmit` |
| `pnpm test` | Vitest: `tests/unit` + `tests/integration` (integration needs the local stack) |
| `pnpm test:e2e` | Playwright (uses preinstalled Chromium at `/opt/pw-browsers/chromium` if present) |
| `pnpm db:reset` | Re-apply migrations and seed |
| `pnpm db:test` | pgTAP tests (`supabase test db`) |
| `pnpm build` | Production build |

Environment variables are listed in `.env.example`. Never commit `.env.local` or `.env.test`.
