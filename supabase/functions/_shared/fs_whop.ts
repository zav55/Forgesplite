// Forge Auto Split — every Whop API call goes through here, and every call is
// logged in fs_events (who, what, when, result). Endpoints are from docs.whop.com:
//   POST   /affiliates                                  (Legacy API, still supported; affiliates are Legacy-only)
//   GET    /affiliates/{id}/overrides
//   POST   /affiliates/{id}/overrides                    override_type rev_share, product_id, percentage, post_fees
//   PATCH  /affiliates/{id}/overrides/{override_id}      change commission_value
//   DELETE /affiliates/{id}/overrides/{override_id}      stop a leaver's future share
//   GET    /products?account_id=biz_…   POST /products   GET /payments/{id}
//
// This file never sends, transfers or withdraws money and never assigns team roles.

import { db, env, logEvent } from "./fs_core.ts";

const BASE = "https://api.whop.com/api/v1";

export const NO_WHOP_ACCOUNT = "Ask them to sign up at whop.com with this email, then tap Retry.";

export class WhopError extends Error {
  constructor(public status: number, message: string, public code: string | null) {
    super(message);
  }
}

export function whopConfigured(): boolean {
  return !!(env("WHOP_FS_API_KEY") && env("WHOP_FS_ACCOUNT_ID"));
}

type Ctx = { split_id?: string | null; person_id?: string | null; actor: string; action: string };

// deno-lint-ignore no-explicit-any
export async function whop<T = any>(method: string, path: string, body: Record<string, unknown> | null, ctx: Ctx): Promise<T> {
  const key = env("WHOP_FS_API_KEY");
  if (!key) throw new WhopError(0, "Whop isn't connected yet (WHOP_FS_API_KEY is missing).", "not_configured");
  const started = Date.now();
  let status = 0;
  // deno-lint-ignore no-explicit-any
  let data: any = null;
  try {
    const r = await fetch(BASE + path, {
      method,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    status = r.status;
    const text = await r.text();
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 300) }; }
    if (!r.ok) {
      const msg = String(data?.error?.message || data?.message || `Whop returned ${r.status}`);
      throw new WhopError(r.status, msg, data?.error?.code ?? null);
    }
    await logEvent({
      ...ctx, actor: ctx.actor, action: ctx.action, result: "ok",
      detail: { method, path, request: body ?? undefined, status, id: data?.id ?? undefined, ms: Date.now() - started },
    });
    return data as T;
  } catch (e) {
    const err = e instanceof WhopError ? e : new WhopError(status, String((e as Error)?.message || e), null);
    await logEvent({
      ...ctx, actor: ctx.actor, action: ctx.action, result: "error",
      detail: { method, path, request: body ?? undefined, status, error: err.message, code: err.code, ms: Date.now() - started },
    });
    throw err;
  }
}

/** Whop couldn't find a user for this email: show the sign-up hint. */
export function isNoAccount(e: unknown): boolean {
  if (!(e instanceof WhopError)) return false;
  if (e.status !== 404 && e.status !== 422 && e.status !== 400) return false;
  return /user|account|identifier|not found/i.test(e.message);
}

function friendly(e: unknown): string {
  if (isNoAccount(e)) return NO_WHOP_ACCOUNT;
  const m = e instanceof Error ? e.message : String(e);
  return m.slice(0, 240) || "Whop setup failed. Tap Retry.";
}

type PersonRow = {
  id: string; email: string; pct: number; status: string;
  whop_affiliate_id: string | null; whop_override_id: string | null; whop_status: string;
};

/** Create (or reuse) the affiliate and the rev-share override for one person. */
async function setUpPerson(splitId: string, productId: string, p: PersonRow, actor: string, pct: number): Promise<void> {
  const ctx = { split_id: splitId, person_id: p.id, actor };
  const save = (fields: Record<string, unknown>) => db().from("fs_split_people").update(fields).eq("id", p.id);
  await save({ whop_status: "pending", whop_error: null });
  try {
    let affiliateId = p.whop_affiliate_id;
    if (!affiliateId) {
      // Returns the existing affiliate (and reactivates it) if they already are one.
      const a = await whop("POST", "/affiliates", { account_id: env("WHOP_FS_ACCOUNT_ID"), user_identifier: p.email }, { ...ctx, action: "whop.affiliate.create" });
      affiliateId = String(a.id);
      await save({ whop_affiliate_id: affiliateId });
    }
    let overrideId = p.whop_override_id;
    if (!overrideId) {
      // A Retry after a half-finished run must not create a second override.
      const list = await whop("GET", `/affiliates/${affiliateId}/overrides?override_type=rev_share`, null, { ...ctx, action: "whop.override.list" });
      // deno-lint-ignore no-explicit-any
      const existing = (list?.data || []).find((o: any) => o.override_type === "rev_share" && o.product_id === productId);
      if (existing) {
        overrideId = String(existing.id);
        if (Number(existing.commission_value) !== pct) {
          await whop("PATCH", `/affiliates/${affiliateId}/overrides/${overrideId}`, { commission_type: "percentage", commission_value: pct, revenue_basis: "post_fees" }, { ...ctx, action: "whop.override.update" });
        }
      } else {
        const o = await whop("POST", `/affiliates/${affiliateId}/overrides`, {
          override_type: "rev_share", product_id: productId,
          commission_type: "percentage", commission_value: pct, revenue_basis: "post_fees",
        }, { ...ctx, action: "whop.override.create" });
        overrideId = String(o.id);
      }
    }
    await save({ whop_override_id: overrideId, whop_status: "done", whop_error: null });
  } catch (e) {
    await save({ whop_status: "failed", whop_error: friendly(e) });
  }
}

/**
 * Phase 2: once EVERY person has accepted, set each of them up on Whop.
 * Safe to run again (Retry): finished people are skipped, half-finished ones resume.
 */
export async function syncSplit(splitId: string, actor: string): Promise<{ ok: boolean; message: string }> {
  const { data: split } = await db().from("fs_splits").select("id,status,whop_product_id").eq("id", splitId).maybeSingle();
  if (!split) return { ok: false, message: "Split not found." };
  if (split.status === "changing") return await applyChange(splitId, actor);
  if (!["waiting", "active", "locked"].includes(split.status)) return { ok: false, message: "This split isn't ready for Whop setup." };
  const { data: rows } = await db().from("fs_split_people")
    .select("id,email,pct,status,whop_affiliate_id,whop_override_id,whop_status").eq("split_id", splitId).neq("status", "removed");
  const people = (rows || []) as PersonRow[];
  if (!people.length || people.some((p) => p.status !== "accepted")) {
    return { ok: false, message: "Everyone has to accept before anything is set up on Whop." };
  }
  if (!whopConfigured()) return { ok: false, message: "Whop isn't connected yet. Add WHOP_FS_API_KEY and WHOP_FS_ACCOUNT_ID." };

  for (const p of people) {
    if (p.whop_status === "done") continue;
    await setUpPerson(splitId, split.whop_product_id, p, actor, p.pct);
  }
  const { data: after } = await db().from("fs_split_people").select("whop_status").eq("split_id", splitId).neq("status", "removed");
  const allDone = (after || []).every((r) => r.whop_status === "done");
  if (allDone && split.status === "waiting") {
    await db().from("fs_splits").update({ status: "active", updated_at: new Date().toISOString() }).eq("id", splitId);
    await logEvent({ split_id: splitId, actor, action: "split.active" });
  }
  return allDone
    ? { ok: true, message: "Everyone is set up on Whop. The split is live." }
    : { ok: false, message: "Some people couldn't be set up. Check them below and tap Retry." };
}

export { setUpPerson };

// ── Phase 4: changes and leavers ─────────────────────────────────────────────

type ChangeRow = PersonRow & { change: string | null; next_pct: number | null; change_answer: string | null };

/**
 * Apply an accepted change on Whop: update changed %, add new people, delete the
 * override of anyone dropped. Runs only when every person in the new version has
 * accepted. Safe to run again (Retry): people already applied have no `change`.
 */
export async function applyChange(splitId: string, actor: string): Promise<{ ok: boolean; message: string }> {
  const { data: split } = await db().from("fs_splits").select("id,status,whop_product_id,first_sale_at,next_forgeos_pct").eq("id", splitId).maybeSingle();
  if (!split || split.status !== "changing") return { ok: false, message: "No change is waiting on this split." };
  const { data: rows } = await db().from("fs_split_people")
    .select("id,email,pct,status,whop_affiliate_id,whop_override_id,whop_status,change,next_pct,change_answer")
    .eq("split_id", splitId).not("change", "is", null);
  const people = (rows || []) as ChangeRow[];
  const voters = people.filter((p) => p.change !== "remove");
  if (voters.some((p) => p.change_answer !== "accepted")) {
    return { ok: false, message: "Everyone has to accept the change before anything changes on Whop." };
  }
  if (!whopConfigured()) return { ok: false, message: "Whop isn't connected yet." };

  for (const p of people) {
    const ctx = { split_id: splitId, person_id: p.id, actor };
    const save = (f: Record<string, unknown>) => db().from("fs_split_people").update(f).eq("id", p.id);
    try {
      if (p.change === "keep") {
        await save({ change: null, next_pct: null, change_answer: null });
      } else if (p.change === "update") {
        const pct = p.next_pct ?? p.pct;
        if (p.whop_affiliate_id && p.whop_override_id) {
          await whop("PATCH", `/affiliates/${p.whop_affiliate_id}/overrides/${p.whop_override_id}`, {
            commission_type: "percentage", commission_value: pct, revenue_basis: "post_fees",
          }, { ...ctx, action: "whop.override.update" });
          await save({ pct, change: null, next_pct: null, change_answer: null, whop_status: "done", whop_error: null });
        } else {
          // No override yet (an earlier setup failed): create it at the new %.
          await save({ pct });
          await setUpPerson(splitId, split.whop_product_id, { ...p, pct }, actor, pct);
          const { data: after } = await db().from("fs_split_people").select("whop_status").eq("id", p.id).single();
          if (after?.whop_status === "done") await save({ change: null, next_pct: null, change_answer: null });
        }
      } else if (p.change === "add") {
        const pct = p.next_pct ?? p.pct;
        await save({ pct, status: "accepted", whop_override_id: null });
        await setUpPerson(splitId, split.whop_product_id, { ...p, pct, whop_override_id: null }, actor, pct);
        const { data: after } = await db().from("fs_split_people").select("whop_status").eq("id", p.id).single();
        if (after?.whop_status === "done") await save({ change: null, next_pct: null, change_answer: null, removed_at: null });
      } else if (p.change === "remove") {
        await stopOverride(splitId, p, actor);
        await save({ status: "removed", removed_at: new Date().toISOString(), whop_status: "archived", change: null, next_pct: null, change_answer: null, whop_error: null });
      }
    } catch (e) {
      await save({ whop_status: "failed", whop_error: friendly(e) });
    }
  }

  const { data: left } = await db().from("fs_split_people").select("id").eq("split_id", splitId).not("change", "is", null);
  if ((left || []).length) return { ok: false, message: "Some changes couldn't be made on Whop. Check below and tap Retry." };
  await db().from("fs_splits").update({
    status: split.first_sale_at ? "locked" : "active", forgeos_pct: split.next_forgeos_pct, next_forgeos_pct: null, updated_at: new Date().toISOString(),
  }).eq("id", splitId);
  await logEvent({ split_id: splitId, actor, action: "change.applied", detail: { forgeos_pct: split.next_forgeos_pct } });
  return { ok: true, message: "The change is live on Whop." };
}

/** Delete a person's rev-share override so their future share stops. Past sales are untouched. */
export async function stopOverride(splitId: string, p: { id: string; whop_affiliate_id: string | null; whop_override_id: string | null }, actor: string) {
  if (!p.whop_affiliate_id || !p.whop_override_id) return;
  try {
    await whop("DELETE", `/affiliates/${p.whop_affiliate_id}/overrides/${p.whop_override_id}`, null, { split_id: splitId, person_id: p.id, actor, action: "whop.override.delete" });
  } catch (e) {
    if (!(e instanceof WhopError && e.status === 404)) throw e; // already gone is fine
  }
}
