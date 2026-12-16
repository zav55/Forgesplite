// fs_splits — everything the owner does with splits (Phase 1: no Whop calls).
//
// All actions need the owner's session token (Authorization: Bearer <forgeos_session_token>).
//   list                         → { splits }
//   get     { id }               → { split, people, sales_total, events }
//   save    { id?, deal_id?, whop_product_id, product_name, people[] }   (draft only) → { id }
//   send    { id }               → validate, email every invite, status → waiting
//   resend  { person_id }        → fresh 7-day link for someone who hasn't answered
//   reopen  { id }               → waiting → draft (all invites are cancelled; everyone re-accepts later)
//   delete  { id }               → remove a draft
//   sync    { id }               → (Phase 2) set everyone up on Whop / Retry failed people
//   products                     → (Phase 2) the business's Whop products, to pick one
//   create_product { title }     → (Phase 2) make a new Whop product for this launch

import {
  appUrl, db, esc, HttpError, logEvent, mintInviteToken, requireOwner, sendEmail, serve,
} from "../_shared/fs_core.ts";
import {
  forgeosPct, INVITE_TTL_DAYS, isRole, labelFor, normEmail, type PersonInput, splitProblems,
} from "../_shared/fs_rules.ts";
import { env } from "../_shared/fs_core.ts";
import { syncSplit, whop, WhopError, whopConfigured } from "../_shared/fs_whop.ts";

type Split = {
  id: string; deal_id: string | null; whop_product_id: string; product_name: string; status: string;
  forgeos_pct: number; created_at: string; invites_sent_at: string | null; first_sale_at: string | null;
};
type Person = {
  id: string; split_id: string; position: number; role: string; role_label: string; email: string; pct: number;
  status: string; invite_expires_at: string | null; invited_at: string | null; invite_used_at: string | null;
  invite_email_error: string | null; accepted_at: string | null; declined_at: string | null;
  whop_status: string; whop_error: string | null;
};

const PERSON_COLS =
  "id,split_id,position,role,role_label,email,pct,status,invite_expires_at,invited_at,invite_used_at,invite_email_error,accepted_at,declined_at,whop_status,whop_error";

async function loadSplit(id: string): Promise<Split> {
  const { data, error } = await db().from("fs_splits").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "Split not found.");
  return data as Split;
}

async function loadPeople(splitId: string): Promise<Person[]> {
  const { data, error } = await db().from("fs_split_people").select(PERSON_COLS).eq("split_id", splitId).order("position");
  if (error) throw error;
  return (data || []) as Person[];
}

async function salesTotals(ids: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  if (!ids.length) return out;
  const { data, error } = await db().from("fs_sales").select("split_id,amount").in("split_id", ids).eq("status", "paid");
  if (error) throw error;
  for (const r of data || []) out[r.split_id] = (out[r.split_id] || 0) + Number(r.amount);
  return out;
}

function inviteEmail(split: Split, p: Person, all: Person[], link: string) {
  const others = all.map((x) => `${x.role_label}: ${x.pct}%`).concat(`ForgeOS: ${split.forgeos_pct}%`);
  const subject = `You're invited: ${p.pct}% of ${split.product_name}`;
  const text = [
    `You've been added to the revenue split for "${split.product_name}" as ${p.role_label} with ${p.pct}% of every sale.`,
    ``,
    `The full split: ${others.join(", ")}.`,
    ``,
    `Whop splits each sale automatically and puts your share in your Whop balance (usually about 14 days after the purchase). Refunds and disputes are taken back from each share. You need a Whop account with this email (${p.email}).`,
    ``,
    `Accept or decline: ${link}`,
    `This link works once and expires in ${INVITE_TTL_DAYS} days.`,
  ].join("\n");
  const rows = others.map((o) => `<li style="margin:2px 0">${esc(o)}</li>`).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#000000;font-family:Inter,Arial,sans-serif;color:#ffffff">
<div style="max-width:480px;margin:0 auto;padding:32px 20px">
<p style="font-size:13px;color:#a3a3a3;margin:0 0 8px">Forge Auto Split</p>
<h1 style="font-size:22px;font-weight:600;margin:0 0 12px">${esc(p.pct + "%")} of ${esc(split.product_name)}</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 12px">You've been added as <b>${esc(p.role_label)}</b>. Whop splits every sale automatically and puts your share in your Whop balance.</p>
<ul style="font-size:14px;color:#d4d4d4;padding-left:18px;margin:0 0 20px">${rows}</ul>
<a href="${esc(link)}" style="display:inline-block;background:#ffffff;color:#000000;text-decoration:none;font-weight:600;padding:13px 24px;border-radius:999px">Review and accept</a>
<p style="font-size:13px;color:#a3a3a3;line-height:1.5;margin:20px 0 0">You need a Whop account with ${esc(p.email)}. The link works once and expires in ${INVITE_TTL_DAYS} days.</p>
</div></body></html>`;
  return { subject, text, html };
}

/** New token + email for one person. Records any email failure on the row. */
async function invitePerson(split: Split, p: Person, all: Person[], actor: string) {
  const { token, hash } = await mintInviteToken(p.id);
  const expires = new Date(Date.now() + INVITE_TTL_DAYS * 86400_000).toISOString();
  const now = new Date().toISOString();
  const { error } = await db().from("fs_split_people").update({
    status: "invited", invite_token_hash: hash, invite_expires_at: expires, invited_at: now,
    invite_used_at: null, invite_email_error: null, accepted_at: null, declined_at: null,
  }).eq("id", p.id);
  if (error) throw error;
  const link = `${appUrl()}/invite#t=${encodeURIComponent(token)}`;
  const m = inviteEmail(split, p, all, link);
  try {
    await sendEmail(p.email, m.subject, m.html, m.text);
    await logEvent({ split_id: split.id, person_id: p.id, actor, action: "invite.emailed", detail: { email: p.email, expires } });
  } catch (e) {
    const msg = String((e as Error).message || e).slice(0, 300);
    await db().from("fs_split_people").update({ invite_email_error: msg }).eq("id", p.id);
    await logEvent({ split_id: split.id, person_id: p.id, actor, action: "invite.emailed", result: "error", detail: { email: p.email, error: msg } });
  }
}

serve(async (req, body) => {
  const me = await requireOwner(req);
  const action = String(body.action || "");

  if (action === "list") {
    const { data, error } = await db().from("fs_splits").select("*").neq("status", "ended").order("created_at", { ascending: false });
    if (error) throw error;
    const splits = (data || []) as Split[];
    const ids = splits.map((s) => s.id);
    const totals = await salesTotals(ids);
    const { data: ppl } = ids.length
      ? await db().from("fs_split_people").select("split_id,status").in("split_id", ids)
      : { data: [] };
    return {
      splits: splits.map((s) => {
        const mine = (ppl || []).filter((p) => p.split_id === s.id && p.status !== "removed");
        return {
          ...s,
          people: mine.length,
          accepted: mine.filter((p) => p.status === "accepted").length,
          declined: mine.filter((p) => p.status === "declined").length,
          sales_total: totals[s.id] || 0,
        };
      }),
    };
  }

  if (action === "get") {
    const split = await loadSplit(String(body.id || ""));
    const [people, totals, ev] = await Promise.all([
      loadPeople(split.id),
      salesTotals([split.id]),
      db().from("fs_events").select("actor,action,result,detail,created_at").eq("split_id", split.id).order("created_at", { ascending: false }).limit(30),
    ]);
    const { data: sales } = await db().from("fs_sales").select("whop_payment_id,amount,currency,status,refunded_amount,paid_at")
      .eq("split_id", split.id).order("paid_at", { ascending: false }).limit(20);
    const { count } = await db().from("fs_sales").select("id", { count: "exact", head: true }).eq("split_id", split.id).eq("status", "paid");
    return { split, people, sales_total: totals[split.id] || 0, sales_count: count || 0, sales: sales || [], events: ev.data || [] };
  }

  if (action === "save") {
    const productId = String(body.whop_product_id || "").trim();
    const productName = String(body.product_name || "").trim().slice(0, 120);
    const raw = Array.isArray(body.people) ? body.people as Record<string, unknown>[] : [];
    if (raw.length > 6) throw new HttpError(400, "At most 6 people.");
    const people: PersonInput[] = raw.map((p) => ({
      role: String(p.role || ""),
      role_label: String(p.role_label || "").trim().slice(0, 40),
      email: normEmail(String(p.email || "")),
      pct: Math.round(Number(p.pct)),
    }));
    for (const p of people) {
      if (!isRole(p.role)) throw new HttpError(400, "Pick a role for everyone.");
      if (!Number.isFinite(p.pct)) p.pct = 0;
      if (p.email === me) throw new HttpError(400, "You don't need to add yourself: ForgeOS keeps the remainder.");
    }
    const { data: owners } = await db().from("fs_owners").select("email");
    if (people.some((p) => (owners || []).some((o) => o.email === p.email))) {
      throw new HttpError(400, "Owners don't need to be added: ForgeOS keeps the remainder.");
    }

    let id = String(body.id || "");
    const fields = {
      whop_product_id: productId, product_name: productName,
      forgeos_pct: Math.max(0, Math.min(100, forgeosPct(people))), updated_at: new Date().toISOString(),
    };
    if (id) {
      const split = await loadSplit(id);
      if (split.status !== "draft") throw new HttpError(409, "Only a draft can be edited. Tap “Change split” first.");
      const { error } = await db().from("fs_splits").update(fields).eq("id", id);
      if (error) throw error;
      const del = await db().from("fs_split_people").delete().eq("split_id", id);
      if (del.error) throw del.error;
    } else {
      const dealId = String(body.deal_id || "").trim().slice(0, 100) || null;
      const { data, error } = await db().from("fs_splits").insert({ ...fields, deal_id: dealId, created_by: me }).select("id").single();
      if (error) throw error;
      id = data.id;
      await logEvent({ split_id: id, actor: me, action: "split.created", detail: { deal_id: dealId } });
    }
    // Emails must be unique per split; keep the first and let validation report the rest.
    const seen = new Set<string>();
    const rows = people.filter((p) => !seen.has(p.email) && (seen.add(p.email), true)).map((p, i) => ({
      split_id: id, position: i, role: p.role, role_label: labelFor(p) || "Custom", email: p.email,
      pct: Math.max(1, Math.min(85, p.pct || 1)), status: "draft",
    }));
    if (rows.length) {
      const { error } = await db().from("fs_split_people").insert(rows);
      if (error) throw error;
    }
    await logEvent({
      split_id: id, actor: me, action: "split.saved",
      detail: { whop_product_id: productId, people: rows.map((r) => ({ role: r.role_label, email: r.email, pct: r.pct })), forgeos_pct: fields.forgeos_pct },
    });
    return { id, problems: splitProblems({ whop_product_id: productId, product_name: productName }, people) };
  }

  if (action === "send") {
    const split = await loadSplit(String(body.id || ""));
    if (split.status !== "draft") throw new HttpError(409, "Invites were already sent.");
    const people = await loadPeople(split.id);
    const problems = splitProblems(split, people);
    if (problems.length) throw new HttpError(400, problems[0]);
    const { error } = await db().from("fs_splits").update({
      status: "waiting", forgeos_pct: forgeosPct(people), invites_sent_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).eq("id", split.id).eq("status", "draft");
    if (error) throw error;
    split.forgeos_pct = forgeosPct(people);
    await logEvent({ split_id: split.id, actor: me, action: "invites.sent", detail: { people: people.length, forgeos_pct: split.forgeos_pct } });
    for (const p of people) await invitePerson(split, p, people, me);
    return { ok: true };
  }

  if (action === "resend") {
    const { data: p } = await db().from("fs_split_people").select(PERSON_COLS).eq("id", String(body.person_id || "")).maybeSingle();
    if (!p) throw new HttpError(404, "Person not found.");
    const split = await loadSplit(p.split_id);
    if (split.status !== "waiting") throw new HttpError(409, "This split isn't waiting for answers.");
    if (p.status !== "invited") throw new HttpError(409, "They've already answered.");
    await invitePerson(split, p as Person, await loadPeople(split.id), me);
    return { ok: true };
  }

  if (action === "reopen") {
    const split = await loadSplit(String(body.id || ""));
    if (split.status !== "waiting") throw new HttpError(409, "Only a split that's still waiting for answers can be changed here.");
    // Cancel every outstanding link; everyone accepts the new version again.
    const up = await db().from("fs_split_people").update({
      status: "draft", invite_token_hash: null, invite_expires_at: null, invite_used_at: null,
      accepted_at: null, declined_at: null, invite_email_error: null,
    }).eq("split_id", split.id);
    if (up.error) throw up.error;
    const { error } = await db().from("fs_splits").update({ status: "draft", updated_at: new Date().toISOString() }).eq("id", split.id);
    if (error) throw error;
    await logEvent({ split_id: split.id, actor: me, action: "split.reopened" });
    return { ok: true };
  }

  if (action === "delete") {
    const split = await loadSplit(String(body.id || ""));
    if (split.status !== "draft") throw new HttpError(409, "Only a draft can be deleted.");
    await logEvent({ split_id: null, actor: me, action: "split.deleted", detail: { id: split.id, product_name: split.product_name } });
    const { error } = await db().from("fs_splits").delete().eq("id", split.id);
    if (error) throw error;
    return { ok: true };
  }

  if (action === "sync") {
    const id = String(body.id || "");
    await loadSplit(id);
    return await syncSplit(id, me);
  }

  if (action === "products") {
    if (!whopConfigured()) return { products: [], configured: false };
    try {
      const out = await whop("GET", `/products?account_id=${encodeURIComponent(env("WHOP_FS_ACCOUNT_ID"))}&first=100`, null, { actor: me, action: "whop.products.list" });
      // deno-lint-ignore no-explicit-any
      const products = (out?.data || []).map((p: any) => ({ id: String(p.id), title: String(p.title || p.id) }));
      return { products, configured: true };
    } catch (e) {
      throw new HttpError(502, e instanceof WhopError ? `Whop: ${e.message}` : "Couldn't load your Whop products.");
    }
  }

  if (action === "create_product") {
    const title = String(body.title || "").trim().slice(0, 80);
    if (!title) throw new HttpError(400, "Give the product a name.");
    if (!whopConfigured()) throw new HttpError(503, "Whop isn't connected yet.");
    try {
      const p = await whop("POST", "/products", { account_id: env("WHOP_FS_ACCOUNT_ID"), title }, { actor: me, action: "whop.product.create" });
      return { product: { id: String(p.id), title: String(p.title || title) } };
    } catch (e) {
      throw new HttpError(502, e instanceof WhopError ? `Whop: ${e.message}` : "Couldn't create the product.");
    }
  }

  throw new HttpError(400, "Unknown action.");
});
