// fs_whop_webhook — Whop tells us about sales, refunds and disputes. We only
// RECORD them so everyone can see their earnings; Whop itself splits the money.
//
// Subscribe the webhook (Forge business) to: payment.succeeded, refund.created,
// refund.updated, dispute.created, dispute.updated. URL:
//   https://vlemfxzahhvrkegdorpp.supabase.co/functions/v1/fs_whop_webhook
// Secret: WHOP_FS_WEBHOOK_SECRET (the ws_… value Whop shows once).
//
// Signature (Standard Webhooks, per docs.whop.com/developer/guides/webhooks):
// HMAC-SHA256 over "{webhook-id}.{webhook-timestamp}.{raw body}", key = the UTF-8
// bytes of the whole ws_ secret, header "v1,<base64>". Reject if >5 min old.
//
// Deliveries can repeat and arrive out of order, so for every event we read the
// payment's CURRENT state from Whop (GET /payments/{id}) and upsert one row.

import { db, env, logEvent } from "../_shared/fs_core.ts";
import { whop } from "../_shared/fs_whop.ts";
import { amt, saleStatus, verifyWhopSignature } from "../_shared/fs_sales.ts";

// deno-lint-ignore no-explicit-any
function paymentIdOf(type: string, data: any): string {
  if (type.startsWith("payment.")) return String(data?.id || "");
  return String(data?.payment?.id || data?.payment_id || "");
}

// deno-lint-ignore no-explicit-any
function productIdsOf(p: any): string[] {
  const ids = new Set<string>();
  if (p?.product?.id) ids.add(String(p.product.id));
  if (p?.product_id) ids.add(String(p.product_id));
  for (const li of p?.line_items || []) if (li?.product_id) ids.add(String(li.product_id));
  return [...ids];
}

async function handle(type: string, paymentId: string) {
  const ctx = { actor: "whop-webhook", action: "whop.payment.retrieve" };
  const p = await whop("GET", `/payments/${encodeURIComponent(paymentId)}`, null, ctx);
  const productIds = productIdsOf(p);
  if (!productIds.length) return;

  const { data: existing } = await db().from("fs_sales").select("id,split_id,status").eq("whop_payment_id", paymentId).maybeSingle();
  const status = saleStatus(String(p.substatus || ""));
  const total = amt(p.total) || amt(p.subtotal);
  const net = p.amount_after_fees ? amt(p.amount_after_fees) : null;
  const refunded = amt(p.refunded_amount);
  const now = new Date().toISOString();

  if (existing) {
    if (existing.status !== status) {
      await logEvent({ split_id: existing.split_id, actor: "whop-webhook", action: `sale.${status}`, detail: { payment: paymentId, type } });
    }
    await db().from("fs_sales").update({ status, refunded_amount: refunded, net_amount: net, updated_at: now }).eq("id", existing.id);
    return;
  }

  // A new sale: only for a split that is live. Sales before that aren't split (spec).
  const { data: splits } = await db().from("fs_splits").select("id,status,forgeos_pct,first_sale_at,whop_product_id")
    .in("whop_product_id", productIds).neq("status", "draft");
  const split = (splits || []).find((s) => ["active", "locked", "changing"].includes(s.status));
  if (!split) {
    if ((splits || []).length) {
      await logEvent({ split_id: splits![0].id, actor: "whop-webhook", action: "sale.before_live", detail: { payment: paymentId } });
    }
    return;
  }
  if (String(p.status) !== "paid" && status === "paid") return; // not collected yet

  const { data: people } = await db().from("fs_split_people").select("id,pct,status,whop_status").eq("split_id", split.id);
  const shares: Record<string, number> = { forgeos: split.forgeos_pct };
  for (const r of people || []) if (r.status === "accepted" && r.whop_status === "done") shares[r.id] = r.pct;

  const { error } = await db().from("fs_sales").upsert({
    split_id: split.id, whop_payment_id: paymentId, whop_product_id: split.whop_product_id,
    amount: total, net_amount: net, refunded_amount: refunded, currency: String(p.currency || "usd"),
    status, shares, paid_at: p.paid_at || p.created_at || now, created_at: p.created_at || now, updated_at: now,
  }, { onConflict: "whop_payment_id" });
  if (error) throw error;
  await logEvent({ split_id: split.id, actor: "whop-webhook", action: "sale.recorded", detail: { payment: paymentId, total, status } });

  // Locked after the first sale: any change from now on needs everyone to accept again.
  if (!split.first_sale_at) {
    await db().from("fs_splits").update({
      first_sale_at: now, status: split.status === "active" ? "locked" : split.status, updated_at: now,
    }).eq("id", split.id).is("first_sale_at", null);
    await logEvent({ split_id: split.id, actor: "system", action: "split.locked", detail: { first_payment: paymentId } });
  }
}

const HANDLED = new Set(["payment.succeeded", "refund.created", "refund.updated", "dispute.created", "dispute.updated"]);

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const raw = await req.text();
  const id = req.headers.get("webhook-id") || "";
  const ok = await verifyWhopSignature(
    env("WHOP_FS_WEBHOOK_SECRET"), id, req.headers.get("webhook-timestamp") || "", raw, req.headers.get("webhook-signature") || "",
  );
  if (!ok) return new Response("bad signature", { status: 401 });

  // deno-lint-ignore no-explicit-any
  let event: any;
  try { event = JSON.parse(raw); } catch { return new Response("bad json", { status: 400 }); }
  const type = String(event?.type || "");
  if (!HANDLED.has(type)) return new Response("ignored", { status: 200 });

  const { data: seen } = await db().from("fs_webhook_seen").select("id").eq("id", id).maybeSingle();
  if (seen) return new Response("duplicate", { status: 200 });

  const paymentId = paymentIdOf(type, event.data);
  if (!paymentId) return new Response("no payment", { status: 200 });
  try {
    await handle(type, paymentId);
  } catch (e) {
    console.error("[fs] webhook failed", e);
    return new Response("retry later", { status: 500 }); // Whop retries for ~3 days
  }
  await db().from("fs_webhook_seen").insert({ id, type });
  return new Response("ok", { status: 200 });
});
