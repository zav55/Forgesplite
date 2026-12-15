# Forge Auto Split — Spec

Status: planned Dec 15, 2026. Part of the Forge community launch (~Dec 29, 2026).

## One line
Set who gets what % of a creator launch once; Whop splits every sale automatically into each person's Whop balance. Nobody sends money by hand.

## How it works (Whop does the money)
- Uses Whop **revenue share** (Affiliates → Share your revenue). Whop splits each transaction for a product and deposits each partner's share into their Whop balance automatically.
- API: create an affiliate for the person (by email / username / user ID), then a `rev_share` override on the launch's `product_id` with `commission_type: percentage`, `commission_value: <pct>`, `revenue_basis: post_fees`.
- The business owner (Zav / ForgeOS) keeps whatever is left automatically.
- Refunds and disputes claw back each share automatically.
- Payouts: usually ~14 days after purchase (up to 30) before shares are withdrawable. Each person withdraws from their own Whop balance.
- Everyone receiving a share needs a Whop account.

## Roles
Role labels live in Forge only: **Creator, Product builder (monetized member), Scout, Custom**. Whop only gets the email + %.

Whop team roles:
| Person | Whop team role |
|---|---|
| Zav | Owner (only owner) |
| Creator | None |
| Product builder | None |
| Scout | None |

Never assign Whop team roles to get someone paid. Never give anyone Operations or Owner.

## Flow
1. **Set up split** (from a Deal Room): pick or create the Whop product for this launch.
2. **Add people:** role, email, %. ForgeOS share = the remainder, minimum 15%, shown live. Must total exactly 100%.
3. **Send invites:** each person gets an email (Resend) with product, role, % and Accept / Decline. Link expires in 7 days.
4. **All accepted →** app creates each Whop affiliate + rev_share override on that product. Status: Active.
5. **Every sale:** Whop splits it. Webhook records the sale so each person sees it in their Earnings tab.
6. **Locked after the first sale.** Any change = everyone accepts again, then overrides are updated.
7. **Someone leaves the community:** their override is archived — future share stops, past earnings stay.

## Examples
- You + creator: Creator 50% → ForgeOS 50% (remainder).
- 4 people: Creator 50%, Product builder 20%, Scout 15% → ForgeOS 15% (remainder).

## Rules
- DO sell only through the Whop product's checkout link. DON'T let the creator sell the same product elsewhere — those sales are never split.
- DO set the split before the first sale. Sales before it are not split.
- DO test every new setup with a $1 test product first.
- DON'T launch until every person has a Whop account and has accepted.
- DO keep the Whop account API key in Supabase secrets only.

## Before it can run (Zav, on Whop)
- Turn on 2FA and Require 2FA for the team.
- Add a payout method and finish business verification.
- Upload a separate refund policy.
- Create an account API key with affiliate + payment read permissions and webhooks.
