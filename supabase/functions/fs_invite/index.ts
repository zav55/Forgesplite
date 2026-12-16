// fs_invite — the public invite page's backend. No login: the link's token is
// the proof. Tokens are HMAC-signed, stored only as a hash, work once and expire
// after 7 days. Nobody's email is ever returned, only roles and %.
//
//   view    { token } → { product_name, role_label, pct, everyone[], forgeos_pct, state, is_change }
//   accept  { token }
//   decline { token }
//
// Two kinds of invite share this page:
//   * a new split (split "waiting"): answer goes in `status`
//   * a change to a live split (split "changing"): answer goes in `change_answer`,
//     and the page shows everyone's NEW %.

import { checkInviteToken, db, HttpError, logEvent, serve } from "../_shared/fs_core.ts";
import { applyChange, syncSplit } from "../_shared/fs_whop.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

type Row = {
  id: string; split_id: string; role_label: string; pct: number; status: string;
  invite_expires_at: string | null; invite_used_at: string | null;
  change: string | null; next_pct: number | null; change_answer: string | null;
};

async function findInvite(token: unknown): Promise<Row> {
  const hash = await checkInviteToken(String(token || ""));
  if (!hash) throw new HttpError(404, "This invite link isn't valid. Ask for a new one.");
  const { data } = await db().from("fs_split_people")
    .select("id,split_id,role_label,pct,status,invite_expires_at,invite_used_at,change,next_pct,change_answer")
    .eq("invite_token_hash", hash).maybeSingle();
  if (!data) throw new HttpError(404, "This invite link was replaced or cancelled. Use the newest email, or ask for a new one.");
  return data as Row;
}

function background(job: Promise<unknown>) {
  const safe = job.catch((e) => console.error("[fs] whop job failed", e));
  if (typeof EdgeRuntime !== "undefined") {
    EdgeRuntime.waitUntil(safe); // keep running after we've answered
    return Promise.resolve();
  }
  return safe; // local / tests: just run it

}

serve(async (_req, body) => {
  const action = String(body.action || "view");
  const p = await findInvite(body.token);
  const { data: split } = await db().from("fs_splits")
    .select("id,product_name,status,forgeos_pct,next_forgeos_pct").eq("id", p.split_id).maybeSingle();
  if (!split) throw new HttpError(404, "This split no longer exists.");

  const isChange = split.status === "changing" && !!p.change && p.change !== "remove";
  const answered = isChange
    ? (p.change_answer === "accepted" || p.change_answer === "declined" ? p.change_answer : null)
    : (p.invite_used_at ? p.status : null);
  const expired = !p.invite_expires_at || new Date(p.invite_expires_at).getTime() < Date.now();
  const openFor = isChange ? p.change_answer === "invited" : split.status === "waiting" && p.status === "invited";
  const state = answered ?? (expired ? "expired" : openFor ? "open" : "closed");

  if (action === "view") {
    const { data: all } = await db().from("fs_split_people")
      .select("id,role_label,pct,status,change,next_pct").eq("split_id", split.id).order("position");
    const everyone = (all || [])
      .filter((x) => (isChange ? x.change && x.change !== "remove" : x.status !== "removed"))
      .map((x) => ({ role_label: x.role_label, pct: isChange ? (x.next_pct ?? x.pct) : x.pct, you: x.id === p.id }));
    return {
      product_name: split.product_name,
      role_label: p.role_label,
      pct: isChange ? (p.next_pct ?? p.pct) : p.pct,
      was_pct: isChange && p.change !== "add" ? p.pct : null,
      forgeos_pct: isChange ? (split.next_forgeos_pct ?? split.forgeos_pct) : split.forgeos_pct,
      everyone,
      is_change: isChange,
      state, // open | accepted | declined | expired | closed
    };
  }

  if (action !== "accept" && action !== "decline") throw new HttpError(400, "Unknown action.");
  if (state === "accepted" || state === "declined") throw new HttpError(409, `You already ${state} this invite.`);
  if (state === "expired") throw new HttpError(410, "This invite expired. Ask Zav for a new link.");
  if (state === "closed") throw new HttpError(409, "This split changed. Watch for a new invite email.");

  const now = new Date().toISOString();
  const accepted = action === "accept";
  const answer = accepted ? "accepted" : "declined";

  // Single use: only flips a row that is still unanswered, so a double tap can't answer twice.
  let q = db().from("fs_split_people").update(
    isChange
      ? { change_answer: answer, invite_used_at: now, ...(p.change === "add" ? { status: answer, accepted_at: accepted ? now : null, declined_at: accepted ? null : now } : {}) }
      : { status: answer, invite_used_at: now, accepted_at: accepted ? now : null, declined_at: accepted ? null : now },
  ).eq("id", p.id).is("invite_used_at", null);
  q = isChange ? q.eq("change_answer", "invited") : q.eq("status", "invited");
  const { data: done, error } = await q.select("id");
  if (error) throw error;
  if (!done?.length) throw new HttpError(409, "This invite was already answered.");

  await logEvent({
    split_id: split.id, person_id: p.id, actor: "invite-link",
    action: `${isChange ? "change" : "invite"}.${answer}`,
  });

  // The last acceptance starts the Whop work. It runs after we answer, so the
  // person isn't kept waiting.
  if (accepted) {
    if (isChange) {
      const { data: voters } = await db().from("fs_split_people").select("change,change_answer").eq("split_id", split.id).not("change", "is", null);
      const v = (voters || []).filter((x) => x.change !== "remove");
      if (v.length && v.every((x) => x.change_answer === "accepted")) await background(applyChange(split.id, "system"));
    } else {
      const { data: rest } = await db().from("fs_split_people").select("status").eq("split_id", split.id).neq("status", "removed");
      if ((rest || []).length && (rest || []).every((r) => r.status === "accepted")) await background(syncSplit(split.id, "system"));
    }
  }
  return { ok: true, state: answer };
});
