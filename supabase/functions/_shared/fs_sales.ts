// Forge Auto Split — sale helpers (no I/O), shared by the webhook, earnings and tests.

const enc = new TextEncoder();

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function verifyWhopSignature(secret: string, id: string, ts: string, body: string, header: string, nowSec = Math.floor(Date.now() / 1000)): Promise<boolean> {
  if (!secret || !id || !ts || !header) return false;
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > 300) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${id}.${ts}.${body}`)));
  const expected = btoa(String.fromCharCode(...mac));
  // The header can carry several space-separated signatures.
  return header.split(" ").some((part) => {
    const [v, sig] = part.split(",");
    return v === "v1" && !!sig && safeEqual(sig, expected);
  });
}

// deno-lint-ignore no-explicit-any
export const amt = (x: any): number => {
  const n = Number(x && typeof x === "object" ? x.amount : x);
  return Number.isFinite(n) ? n : 0;
};

/** Whop's payment substatus → our three states. */
export function saleStatus(substatus: string): "paid" | "refunded" | "disputed" {
  if (["refunded", "auto_refunded", "dispute_lost", "resolution_lost"].includes(substatus)) return "refunded";
  if (/^(dispute|resolution|open_dispute|open_resolution)/.test(substatus) &&
      !["dispute_won", "dispute_warning_closed", "resolution_won", "dispute_closed"].includes(substatus)) return "disputed";
  return "paid";
}


export type Sale = { split_id: string; amount: number; net_amount: number | null; refunded_amount: number; currency: string; status: string; shares: Record<string, number> };

/** One person's estimated share of one sale (post-fees basis, minus refunds). */
export function shareOf(s: Sale, key: string): number {
  const pct = Number(s.shares?.[key] || 0);
  if (!pct || s.status === "refunded") return 0;
  const total = Number(s.amount) || 0;
  const net = s.net_amount == null ? total : Number(s.net_amount);
  const keptRatio = total > 0 ? Math.max(0, 1 - Number(s.refunded_amount || 0) / total) : 1;
  return Math.round(net * keptRatio * pct) / 100;
}

