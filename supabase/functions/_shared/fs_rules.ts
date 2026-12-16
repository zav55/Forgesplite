// Forge Auto Split — the split rules. Plain TypeScript with no imports, so the
// edge functions (Deno) and the web app (Vite) both use this one file and can
// never disagree about what a valid split is.

export const ROLES = {
  creator: "Creator",
  product_builder: "Product builder",
  scout: "Scout",
  custom: "Custom",
} as const;
export type Role = keyof typeof ROLES;

export const MAX_PEOPLE = 6;
export const MIN_PERSON_PCT = 1;
export const MAX_PERSON_PCT = 85;
export const MIN_FORGEOS_PCT = 15;
export const INVITE_TTL_DAYS = 7;

export type PersonInput = { role: string; role_label?: string; email: string; pct: number };

export function isRole(r: string): r is Role {
  return Object.prototype.hasOwnProperty.call(ROLES, r);
}

export function labelFor(p: { role: string; role_label?: string }): string {
  if (p.role === "custom") return (p.role_label || "").trim();
  return isRole(p.role) ? ROLES[p.role] : "";
}

export function normEmail(e: string): string {
  return (e || "").trim().toLowerCase();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function forgeosPct(people: { pct: number }[]): number {
  return 100 - people.reduce((s, p) => s + (Number.isFinite(p.pct) ? p.pct : 0), 0);
}

/** Problems that block "Send invites". Empty list = good to send. */
export function splitProblems(
  split: { whop_product_id: string; product_name: string },
  people: PersonInput[],
): string[] {
  const out: string[] = [];
  if (!/^prod_[A-Za-z0-9]+$/.test((split.whop_product_id || "").trim())) {
    out.push("Add the Whop product ID (it starts with prod_).");
  }
  if (!(split.product_name || "").trim()) out.push("Add the product name.");
  if (people.length === 0) out.push("Add at least one person.");
  if (people.length > MAX_PEOPLE) out.push(`At most ${MAX_PEOPLE} people.`);

  const seen = new Set<string>();
  people.forEach((p, i) => {
    const n = `Person ${i + 1}`;
    if (!isRole(p.role)) out.push(`${n}: pick a role.`);
    if (p.role === "custom" && !(p.role_label || "").trim()) out.push(`${n}: name the custom role.`);
    const e = normEmail(p.email);
    if (!EMAIL_RE.test(e)) out.push(`${n}: add a valid email.`);
    else if (seen.has(e)) out.push(`${n}: this email is already on the split.`);
    seen.add(e);
    if (!Number.isInteger(p.pct) || p.pct < MIN_PERSON_PCT || p.pct > MAX_PERSON_PCT) {
      out.push(`${n}: share must be a whole number from ${MIN_PERSON_PCT}% to ${MAX_PERSON_PCT}%.`);
    }
  });

  const f = forgeosPct(people);
  if (f < MIN_FORGEOS_PCT) out.push(`ForgeOS must keep at least ${MIN_FORGEOS_PCT}% (now ${f}%).`);
  const total = people.reduce((s, p) => s + p.pct, 0) + f;
  if (total !== 100) out.push("The total must be exactly 100%.");
  return out;
}
