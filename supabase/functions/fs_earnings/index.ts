// fs_earnings — what each signed-in person has earned, launch by launch.
// Only their own rows: a person sees the splits they're on; the owner sees the
// ForgeOS share of every split. Figures are ESTIMATES from the sales Whop has
// told us about; Whop pays the real amounts into each Whop balance.
//
// POST (Bearer forgeos_session_token) → { launches: [...], owner }

import { db, requireUser, serve } from "../_shared/fs_core.ts";
import { type Sale, shareOf } from "../_shared/fs_sales.ts";

serve(async (req) => {
  const me = await requireUser(req);

  // Which splits, and which share key on each.
  const keys: Record<string, { key: string; role: string; pct: number; removed: boolean }> = {};
  const { data: mine } = await db().from("fs_split_people").select("id,split_id,role_label,pct,status").eq("email", me.email).in("status", ["accepted", "removed"]);
  for (const r of mine || []) keys[r.split_id] = { key: r.id, role: r.role_label, pct: r.pct, removed: r.status === "removed" };

  let splitQuery = db().from("fs_splits").select("id,product_name,status,forgeos_pct,first_sale_at").neq("status", "draft");
  if (!me.owner) splitQuery = splitQuery.in("id", Object.keys(keys).length ? Object.keys(keys) : ["00000000-0000-0000-0000-000000000000"]);
  const { data: splits } = await splitQuery.order("created_at", { ascending: false });
  const ids = (splits || []).map((s) => s.id);
  const { data: sales } = ids.length
    ? await db().from("fs_sales").select("split_id,amount,net_amount,refunded_amount,currency,status,shares").in("split_id", ids)
    : { data: [] as Sale[] };

  const launches = (splits || []).flatMap((s) => {
    const k = keys[s.id] ?? (me.owner ? { key: "forgeos", role: "ForgeOS", pct: s.forgeos_pct, removed: false } : null);
    if (!k) return [];
    const list = ((sales || []) as Sale[]).filter((x) => x.split_id === s.id);
    const paid = list.filter((x) => x.status !== "refunded");
    return [{
      split_id: s.id,
      product_name: s.product_name,
      status: s.status,
      role: k.role,
      pct: k.pct,
      left: k.removed,
      sales_count: paid.length,
      sales_total: Math.round(paid.reduce((a, x) => a + Number(x.amount || 0), 0) * 100) / 100,
      estimated_share: Math.round(list.reduce((a, x) => a + shareOf(x, k.key), 0) * 100) / 100,
      on_hold: list.filter((x) => x.status === "disputed").length,
      currency: list[0]?.currency || "usd",
    }];
  });
  return { launches, owner: me.owner };
});
