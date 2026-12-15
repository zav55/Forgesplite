You are building **Forge Auto Split** in this repo (zav55/forgesplite). Read `docs/SPEC.md` fully before writing any code — it is the source of truth.

## What it is
A small app where I (Zav, owner of the Forge Whop business) set the revenue split for a creator launch: who is involved (Creator, Product builder, Scout, Custom), their email and their %. Everyone accepts by email, then the app sets up Whop revenue share on that launch's Whop product so Whop splits every sale automatically into each person's Whop balance. I keep the remainder automatically. The app never moves money itself.

## Stack (keep it simple)
- Frontend: Vite + React + TypeScript, its own Vercel project, mobile-first.
- Backend: the SAME Supabase project ForgeOS uses (`vlemfxzahhvrkegdorpp`). Prefix every new table and edge function with `fs_`. Row-level security on every table: I see everything; each person sees only their own splits and earnings.
- Login: check how zav55/forgeos signs users in (HMAC-signed session token in `localStorage.forgeos_session_token`) and reuse it. If you can't, stop and tell me before choosing another auth. Invite links work without login (signed, single-use, 7-day token) so creators can accept.
- Emails: Resend, from the existing shadowoperator.xyz domain.
- Whop: Whop API with MY business's account API key (Supabase secret, never in the browser). Use the docs (docs.whop.com) — do not guess endpoints:
  - Create affiliate: `POST /affiliates` with `account_id` (my biz_ id) and `user_identifier` (the person's email).
  - Create rev-share override: `POST /affiliates/{id}/overrides` with `override_type: "rev_share"`, `product_id`, `commission_type: "percentage"`, `commission_value: <pct>`, `revenue_basis: "post_fees"`.
  - Update / archive overrides for changes and leavers.
  - Products: list my products to pick one; create one if needed.
  - Webhooks: payments succeeded / refunded / disputed → record sales. Verify the webhook signature.
  - If the email has no Whop account, show: "Ask them to sign up at whop.com with this email, then tap Retry."

## Data (draft — adjust after reading the Whop docs)
- `fs_splits`: id, deal_id (Deal Rooms), whop_product_id, status (draft / waiting / active / locked / changing / ended), forgeos_pct, created_at, first_sale_at.
- `fs_split_people`: id, split_id, role_label, email, pct, status (invited / accepted / declined / removed), invite_token_hash, invite_expires_at, accepted_at, whop_affiliate_id, whop_override_id.
- `fs_sales`: id, split_id, whop_payment_id, amount, currency, status (paid / refunded / disputed), created_at.
- `fs_events`: audit log of every change and every Whop call (who, what, when, result).

## Screens
Dark purple theme, Inter font, gradient buttons (`--p:#7b5cf6`, `--p2:#22d3ee`). Calm, few numbers, every action in 1–3 taps.
1. **Splits list** (me): each launch with status and total sales.
2. **Set up split:** pick product → add people (role dropdown, email, %) → live bar showing each share and "ForgeOS (you): X%" as the remainder → **Send invites**. Block sending unless the total is exactly 100% and ForgeOS ≥ 15%. Each person 1–85%. Max 6 people.
3. **Invite page** (public link): product, role, %, everyone's role + % (no emails shown), short "how payouts work" note (shares land in your Whop balance, ~14 days, refunds are taken back) → **Accept** / **Decline**.
4. **Split status** (me): who accepted, Whop setup status per person, **Retry** for failed ones, sales so far.
5. **Earnings** (everyone): their launches, their %, sales, their estimated share, "paid by Whop to your Whop balance".

## Build in phases. Stop after each phase, show me how to test it, list any secrets or setup I must do, and wait for my OK.
1. **Phase 1 — set up + invites:** tables, login, Splits list, Set up split with validation, invite emails, invite page, accept / decline, status page. No Whop calls yet.
2. **Phase 2 — Whop sync:** when everyone has accepted, create affiliates + rev_share overrides; save their IDs; Retry on failures; log every call. Test on a $1 test product with me and one test account before anything real.
3. **Phase 3 — sales + earnings:** webhooks, refunds/disputes, Earnings screen, sales on the status page. Lock the split after the first sale.
4. **Phase 4 — changes + leavers + Deal Rooms:** change flow (everyone re-accepts, then overrides update), remove / leaver flow (archive their override, past earnings stay), and a **Set up split** button in Deal Rooms (zav55/meeting-room-for-forge-os) that opens this app with the deal_id. Change nothing else in Deal Rooms.

## Rules (do / don't)
- DO read existing files before changing them. DON'T add features that aren't in the spec.
- DON'T ever assign Whop team roles. People get paid only through rev share.
- DON'T send, transfer or withdraw money from the app. Whop does all money movement.
- DO keep the Whop API key in Supabase secrets. DON'T put keys in code or the browser.
- DO require every person's acceptance before any Whop call. DON'T change a live split without everyone re-accepting.
- DO log every Whop call in `fs_events`.
- DON'T touch ForgeOS or Deal Rooms tables or functions (except the one button in Phase 4).
- DO commit to a branch per phase and open a PR; DON'T push to main directly.
- DO write a `CLAUDE.md` in this repo with how to run, deploy and test it.
