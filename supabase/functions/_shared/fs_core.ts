// Forge Auto Split — helpers shared by the fs_* edge functions.
//
// Sign-in reuses ForgeOS's session token exactly: "<b64url(claims)>.<b64url(HMAC-SHA256)>"
// signed with the SESSION_SIGNING_SECRET the ForgeOS functions already use, and
// kept in the browser as localStorage.forgeos_session_token. The token only
// proves who you are (your email); what you may see is decided here on every
// call (fs_owners for the owner, your own rows for everyone else).

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.49.1";

export const env = (k: string) => Deno.env.get(k) || "";

const PROJECT_URL = env("SB_PROJECT_URL") || env("SUPABASE_URL");
const SERVICE_KEY = env("SB_SERVICE_ROLE_KEY") || env("SUPABASE_SERVICE_ROLE_KEY");
const SESSION_TTL_SEC = Number(env("SESSION_TTL_SEC") || 7 * 24 * 3600);

// ── HTTP ─────────────────────────────────────────────────────────────────
// The deployed app (Vercel). FS_APP_URL / FS_APP_ORIGINS override it.
const DEFAULT_APP_URL = "https://forgesplite.vercel.app";
// FS_APP_ORIGINS: comma-separated sites allowed to call (the Vercel app + localhost for dev).
function allowedOrigins(): Set<string> {
  const list = env("FS_APP_ORIGINS") || `${DEFAULT_APP_URL},http://localhost:5173`;
  return new Set(list.split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean));
}

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const h: Record<string, string> = { vary: "Origin", "cache-control": "no-store" };
  if (allowedOrigins().has(origin)) {
    h["access-control-allow-origin"] = origin;
    h["access-control-allow-methods"] = "POST, OPTIONS";
    h["access-control-allow-headers"] = "authorization, apikey, content-type, x-client-info";
    h["access-control-max-age"] = "600";
  }
  return h;
}

export function jsonFor(req: Request) {
  const cors = corsHeaders(req);
  return (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Standard wrapper: CORS preflight, POST only, JSON body, errors → JSON. */
export function serve(handler: (req: Request, body: Record<string, unknown>) => Promise<unknown>) {
  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    const json = jsonFor(req);
    if (req.method !== "POST") return json({ error: "POST only." }, 405);
    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      return json({ error: "Bad request." }, 400);
    }
    try {
      return json(await handler(req, body));
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error("[fs] unhandled", e);
      return json({ error: "Something went wrong. Try again." }, 500);
    }
  });
}

// ── Database ─────────────────────────────────────────────────────────────
let _db: SupabaseClient | null = null;
export function db(): SupabaseClient {
  if (!PROJECT_URL || !SERVICE_KEY) throw new HttpError(503, "Server isn't set up yet.");
  if (!_db) _db = createClient(PROJECT_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  return _db;
}

export async function logEvent(e: {
  split_id?: string | null;
  person_id?: string | null;
  actor: string;
  action: string;
  result?: "ok" | "error";
  detail?: Record<string, unknown>;
}) {
  const { error } = await db().from("fs_events").insert({
    split_id: e.split_id ?? null,
    person_id: e.person_id ?? null,
    actor: e.actor,
    action: e.action,
    result: e.result ?? "ok",
    detail: e.detail ?? {},
  });
  if (error) console.error("[fs] event log failed", error.message);
}

// ── Crypto helpers ───────────────────────────────────────────────────────
export function b64url(bytes: Uint8Array | string): string {
  const b = typeof bytes === "string"
    ? btoa(String.fromCharCode(...new TextEncoder().encode(bytes)))
    : btoa(String.fromCharCode(...bytes));
  return b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string): string {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
}
async function hmac(data: string): Promise<Uint8Array> {
  const secret = env("SESSION_SIGNING_SECRET");
  if (!secret) throw new HttpError(503, "Server isn't set up yet.");
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export async function sha256Hex(s: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return Array.from(h, (b) => b.toString(16).padStart(2, "0")).join("");
}

// ── ForgeOS session token (same format and secret as whop-auth / verify-email) ──
export async function mintSessionToken(email: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  // Same claim names as ForgeOS. role "member" and no plan_key: this token
  // unlocks nothing in ForgeOS by itself, which re-checks plans server-side.
  const body = b64url(JSON.stringify({ email, owner_email: email, plan_key: "", role: "member", app: "forgesplit", iat: now, exp: now + SESSION_TTL_SEC }));
  return `${body}.${b64url(await hmac(body))}`;
}

export async function verifySessionToken(token: string): Promise<{ email: string } | null> {
  if (!token || token.indexOf(".") < 0) return null;
  try {
    const [body, sig] = token.split(".");
    if (!safeEqual(b64url(await hmac(body)), sig)) return null;
    const claims = JSON.parse(b64urlDecode(body));
    if (typeof claims?.exp !== "number" || claims.exp < Math.floor(Date.now() / 1000)) return null;
    const email = String(claims.email || claims.owner_email || "").trim().toLowerCase();
    return email ? { email } : null;
  } catch {
    return null;
  }
}

export async function isOwner(email: string): Promise<boolean> {
  if (!email) return false;
  const { data } = await db().from("fs_owners").select("email").eq("email", email).maybeSingle();
  return !!data;
}

/** The signed-in caller, from `Authorization: Bearer <forgeos_session_token>`. */
export async function requireUser(req: Request): Promise<{ email: string; owner: boolean }> {
  const auth = req.headers.get("authorization") || "";
  const tok = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const who = await verifySessionToken(tok);
  if (!who) throw new HttpError(401, "Please sign in again.");
  return { email: who.email, owner: await isOwner(who.email) };
}

export async function requireOwner(req: Request): Promise<string> {
  const u = await requireUser(req);
  if (!u.owner) throw new HttpError(403, "Only the ForgeOS owner can do this.");
  return u.email;
}

// ── Invite tokens: signed, single use, 7 days ────────────────────────────
// token = b64url(person_id) "." random "." HMAC(those two). Only sha256(token)
// is stored, so a database read can't be turned into a working link.
export async function mintInviteToken(personId: string): Promise<{ token: string; hash: string }> {
  const rand = b64url(crypto.getRandomValues(new Uint8Array(24)));
  const head = `${b64url(personId)}.${rand}`;
  const token = `${head}.${b64url(await hmac("fs-invite:" + head))}`;
  return { token, hash: await sha256Hex(token) };
}

/** Checks the signature and returns the stored hash to look the invite up by. */
export async function checkInviteToken(token: string): Promise<string | null> {
  const parts = (token || "").split(".");
  if (parts.length !== 3) return null;
  const head = `${parts[0]}.${parts[1]}`;
  try {
    if (!safeEqual(b64url(await hmac("fs-invite:" + head)), parts[2])) return null;
  } catch {
    return null;
  }
  return await sha256Hex(token);
}

// ── Email (Resend) ───────────────────────────────────────────────────────
export async function sendEmail(to: string, subject: string, html: string, text: string): Promise<void> {
  const key = env("RESEND_API_KEY");
  const from = env("FS_EMAIL_FROM") || "Forge Split <split@send.shadowoperator.xyz>";
  if (!key) throw new Error("RESEND_API_KEY is not set");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
  });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

export function appUrl(): string {
  return (env("FS_APP_URL") || DEFAULT_APP_URL).replace(/\/$/, "");
}
