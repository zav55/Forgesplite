// fs_invite — the public invite page's backend. No login: the link's token is
// the proof. Tokens are HMAC-signed, stored only as a hash, work once and expire
// after 7 days. Nobody's email is ever returned, only roles and %.
//
//   view    { token } → { product_name, role_label, pct, everyone[], forgeos_pct, state }
//   accept  { token }
//   decline { token }

import { checkInviteToken, db, HttpError, logEvent, serve } from "../_shared/fs_core.ts";
import { syncSplit } from "../_shared/fs_whop.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

type Row = {
  id: string; split_id: string; role_label: string; pct: number; status: string;
  invite_expires_at: string | null; invite_used_at: string | null;
};

async function findInvite(token: unknown): Promise<Row> {
  const hash = await checkInviteToken(String(token || ""));
  if (!hash) throw new HttpError(404, "This invite link isn't valid. Ask for a new one.");
  const { data } = await db().from("fs_split_people")
    .select("id,split_id,role_label,pct,status,invite_expires_at,invite_used_at")
    .eq("invite_token_hash", hash).maybeSingle();
  if (!data) throw new HttpError(404, "This invite link was replaced or cancelled. Use the newest email, or ask for a new one.");
  return data as Row;
}

serve(async (_req, body) => {
  const action = String(body.action || "view");
  const p = await findInvite(body.token);
  const { data: split } = await db().from("fs_splits")
    .select("id,product_name,status,forgeos_pct").eq("id", p.split_id).maybeSingle();
  if (!split) throw new HttpError(404, "This split no longer exists.");

  const expired = !p.invite_expires_at || new Date(p.invite_expires_at).getTime() < Date.now();
  const state = p.invite_used_at ? p.status : expired ? "expired" : split.status !== "waiting" ? "closed" : "open";

  if (action === "view") {
    const { data: all } = await db().from("fs_split_people")
      .select("id,role_label,pct").eq("split_id", split.id).neq("status", "removed").order("position");
    return {
      product_name: split.product_name,
      role_label: p.role_label,
      pct: p.pct,
      forgeos_pct: split.forgeos_pct,
      everyone: (all || []).map((x) => ({ role_label: x.role_label, pct: x.pct, you: x.id === p.id })),
      state, // open | accepted | declined | expired | closed
    };
  }

  if (action !== "accept" && action !== "decline") throw new HttpError(400, "Unknown action.");
  if (state === "accepted" || state === "declined") throw new HttpError(409, `You already ${state} this invite.`);
  if (state === "expired") throw new HttpError(410, "This invite expired. Ask Zav for a new link.");
  if (state === "closed") throw new HttpError(409, "This split changed. Watch for a new invite email.");

  const now = new Date().toISOString();
  const accepted = action === "accept";
  // Single use: only flips a row that is still unused, so a double tap can't answer twice.
  const { data: done, error } = await db().from("fs_split_people").update({
    status: accepted ? "accepted" : "declined",
    invite_used_at: now,
    accepted_at: accepted ? now : null,
    declined_at: accepted ? null : now,
  }).eq("id", p.id).is("invite_used_at", null).eq("status", "invited").select("id");
  if (error) throw error;
  if (!done?.length) throw new HttpError(409, "This invite was already answered.");

  await logEvent({ split_id: split.id, person_id: p.id, actor: "invite-link", action: accepted ? "invite.accepted" : "invite.declined" });
  // The last acceptance starts the Whop setup (affiliate + rev-share override for
  // each person). It runs after we answer, so the person isn't kept waiting.
  if (accepted) {
    const { data: rest } = await db().from("fs_split_people").select("status").eq("split_id", split.id).neq("status", "removed");
    if ((rest || []).length && (rest || []).every((r) => r.status === "accepted")) {
      const job = syncSplit(split.id, "system").catch((e) => console.error("[fs] sync failed", e));
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(job); else await job;
    }
  }
  return { ok: true, state: accepted ? "accepted" : "declined" };
});
