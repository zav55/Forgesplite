# Forge Auto Split — how to run, deploy and test

Read `docs/SPEC.md` first: it is the source of truth. `docs/BUILD_PROMPT.md` has the phases and rules.

## What's where
- `src/` — the web app (Vite + React + TypeScript). Its own Vercel project. Mobile first.
- `supabase/functions/fs_*` — edge functions in the shared ForgeOS Supabase project `vlemfxzahhvrkegdorpp`.
  - `fs_session` — email-code sign-in → ForgeOS session token.
  - `fs_splits` — owner actions: list, get, save (draft), send invites, resend, reopen (change before live), delete draft.
  - `fs_invite` — public invite link: view, accept, decline. No login; signed single-use 7-day token.
- `supabase/functions/_shared/fs_rules.ts` — the split rules, imported by BOTH the app and the functions.
- `supabase/migrations/` — `fs_*` tables + row-level security.

## Rules that must not break
- Every new table / function starts with `fs_`. Never touch ForgeOS or Deal Rooms tables or functions.
- The app never moves money. Never assign Whop team roles. Whop API key only in Supabase secrets.
- No Whop call until every person has accepted. Log every Whop call in `fs_events`.
- Design: the Deal Rooms / Forge Creators language in **black and white only** (owner's request, replaces the
  purple theme in the build prompt). Inter text, Plus Jakarta Sans headings, DM Mono figures, weights ≤ 600,
  sentence case, hairlines, no gradients/colour. Motion: `page` / `rise` / `pop` curves; honour reduced motion.

## Sign-in (reused from ForgeOS)
Same as ForgeOS in a browser tab: Supabase Auth emails a 6-digit code; `fs_session` reads the email from the
Supabase access token and mints a ForgeOS-format token (`b64url(claims).b64url(HMAC-SHA256)`, secret
`SESSION_SIGNING_SECRET`) stored in `localStorage.forgeos_session_token`. Claims carry `role: "member"` and no
plan, so the token unlocks nothing in ForgeOS by itself (ForgeOS re-checks plans server-side).
Owners = rows in `fs_owners`; this also drives RLS.

## Run locally
```bash
npm install
cp .env.example .env.local   # fill in the anon key
npm run dev                  # http://localhost:5173
```
The functions must be deployed (or served with `supabase functions serve`) and `FS_APP_ORIGINS` must include
`http://localhost:5173`.

## Checks
```bash
npm run typecheck && npm run build
npm test                     # deno test: split rules + session/invite tokens (needs deno)
deno check --no-config supabase/functions/*/index.ts
```

## Deploy
1. Database: run every `supabase/migrations/*.sql` in name order in the SQL editor (or `supabase db push`), then
   `insert into fs_owners(email) values ('<owner email, lowercase>');` once per owner.
2. Secrets (`supabase secrets set … --project-ref vlemfxzahhvrkegdorpp`):
   `FS_APP_URL` and `FS_APP_ORIGINS` are optional: they default to https://forgesplite.vercel.app (+ localhost for dev).
   optional `FS_EMAIL_FROM` (default `Forge Split <split@send.shadowoperator.xyz>`).
   Already set for ForgeOS and reused: `SESSION_SIGNING_SECRET`, `RESEND_API_KEY`.
   Whop (Phase 2+): `WHOP_FS_API_KEY` (an **account** API key from the Forge business, not the ForgeOS app key),
   `WHOP_FS_ACCOUNT_ID` (that business's `biz_…` id). Key permissions: affiliate create/update/read,
   products read/create, payments read (`payment:basic:read`, `payment:dispute:read`), webhooks.
3. Functions (they check the token themselves, so no Supabase JWT):
   ```bash
   supabase functions deploy fs_session fs_splits fs_invite fs_earnings fs_whop_webhook --no-verify-jwt --project-ref vlemfxzahhvrkegdorpp
   ```
4. Whop webhook (Phase 3): Whop dashboard → Developer → Create webhook, URL
   `https://vlemfxzahhvrkegdorpp.supabase.co/functions/v1/fs_whop_webhook`, events `payment.succeeded`,
   `refund.created`, `refund.updated`, `dispute.created`, `dispute.updated`. Copy the `ws_…` secret into
   `WHOP_FS_WEBHOOK_SECRET`. The function checks the signature, ignores repeats, and reads each payment's current
   state from Whop, so out-of-order or repeated deliveries are fine.
5. Vercel: new project from this repo, framework Vite, env `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
6. Supabase Auth → URL configuration: nothing needed (codes, not links).

## Whop (docs.whop.com, never guess endpoints)
All calls are in `supabase/functions/_shared/fs_whop.ts` and each one is logged in `fs_events`.
Affiliates are a Legacy-API-only resource (still supported): `POST /affiliates`, `GET|POST /affiliates/{id}/overrides`,
`PATCH|DELETE /affiliates/{id}/overrides/{override_id}`. Whop has no "archive override": leavers get their override deleted.
Setup runs automatically when the last person accepts; **Retry** on the status page re-runs it safely (finished people
are skipped, an existing rev-share override on the product is reused, never duplicated).
Test on a $1 test product with Zav + one test account before anything real.

## Sales and earnings
`fs_sales` gets one row per Whop payment on a live split's product, with a snapshot of everyone's % at that moment
(`shares`), so later changes or leavers never rewrite past earnings. Sales before the split is live are not recorded
(they aren't split). The first sale locks the split. Earnings are ESTIMATES: % × (total less Whop fees) less refunds;
Whop pays the real amount into each person's Whop balance.

## Changes and leavers (Phase 4)
- **Change split** (live split): owner proposes new % / people. Everyone in the new version gets an email and must accept.
  Whop keeps the old terms until they all have; then overrides are PATCHed (new %), created (new people) or DELETEd
  (people dropped). Retry finishes a half-applied change. Cancel works until everyone has accepted.
- **Left the community**: deletes that person's override (their future share stops), marks them removed, and their %
  goes back to ForgeOS. Nobody else's % changes, so nobody else needs to re-accept. Past sales keep their snapshot,
  so past earnings stay.
- **Deal Rooms**: `src/components/rooms/room-details.tsx` in zav55/Meeting-room-for-Forge-OS has a "Set up split" action
  (ForgeOS admins only) that opens `<FORGE_SPLIT_URL>/new?deal_id=<room id>`; set `NEXT_PUBLIC_FORGE_SPLIT_URL` there.

## Phases
1. Set up + invites. 2. Whop sync. 3. Sales + earnings. 4. Changes, leavers, Deal Rooms button. (All built.)
Commit each phase to its own branch and open a PR. Never push to main.
