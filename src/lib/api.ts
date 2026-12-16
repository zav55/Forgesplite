import { createClient } from "@supabase/supabase-js";

const URL = (import.meta.env.VITE_SUPABASE_URL as string) || "https://vlemfxzahhvrkegdorpp.supabase.co";
// The project's public anon key (safe in the browser; the same one ForgeOS ships).
// Row-level security and the fs_* functions' own checks protect the data.
const PUBLIC_ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZsZW1meHphaGh2cmtlZ2RvcnBwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODczNzIwMTYsImV4cCI6MjEwMjk0ODAxNn0.rZ5xLMUE7UH-DFZUqC6UmRG75cV5uGAbG9a2ZM0xdiA";
const ANON = (import.meta.env.VITE_SUPABASE_ANON_KEY as string) || PUBLIC_ANON;

// Same key ForgeOS uses. The token is a ForgeOS-format HMAC session token.
const TOKEN_KEY = "forgeos_session_token";
const ME_KEY = "fs_me";

export type Me = { email: string; owner: boolean };

// Supabase Auth is used only to send / check the 6-digit email code, exactly
// like ForgeOS in a browser tab. Nothing is kept: the app's login is the token.
const sb = createClient(URL, ANON || "missing-anon-key", {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

export function getToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}

export function getMe(): Me | null {
  try {
    const raw = localStorage.getItem(ME_KEY);
    return raw && getToken() ? (JSON.parse(raw) as Me) : null;
  } catch { return null; }
}

export function signOut() {
  try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(ME_KEY); } catch { /* ignore */ }
}

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Call an fs_* edge function. Adds the session token when signed in. */
export async function call<T = unknown>(fn: string, body: Record<string, unknown>, opts: { auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json", apikey: ANON };
  const tok = getToken();
  if (opts.auth !== false && tok) headers.authorization = `Bearer ${tok}`;
  let r: Response;
  try {
    r = await fetch(`${URL}/functions/v1/${fn}`, { method: "POST", headers, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection.");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && opts.auth !== false) {
      signOut();
      if (!location.pathname.startsWith("/login")) location.assign("/login");
    }
    throw new ApiError(r.status, (data as { error?: string }).error || "Something went wrong.");
  }
  return data as T;
}

export async function sendCode(email: string) {
  const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  if (error) throw new ApiError(400, error.message);
}

export async function verifyCode(email: string, code: string): Promise<Me> {
  const { data, error } = await sb.auth.verifyOtp({ email, token: code, type: "email" });
  if (error || !data.session) throw new ApiError(400, "That code didn't work. Check it or send a new one.");
  const out = await call<{ session_token: string; email: string; owner: boolean }>(
    "fs_session", { access_token: data.session.access_token }, { auth: false },
  );
  localStorage.setItem(TOKEN_KEY, out.session_token);
  const me = { email: out.email, owner: out.owner };
  localStorage.setItem(ME_KEY, JSON.stringify(me));
  return me;
}

export const money = (n: number, currency = "usd") =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase(), maximumFractionDigits: 2 }).format(n);
