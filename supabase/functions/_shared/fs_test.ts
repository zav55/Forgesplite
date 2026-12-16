// Run: deno test --no-config --allow-env supabase/functions/_shared/fs_test.ts
Deno.env.set("SESSION_SIGNING_SECRET", "test-secret-only-for-tests");

import { assert, assertEquals } from "jsr:@std/assert@1";
import { forgeosPct, splitProblems } from "./fs_rules.ts";
import { checkInviteToken, mintInviteToken, mintSessionToken, sha256Hex, verifySessionToken } from "./fs_core.ts";

const product = { whop_product_id: "prod_abc123", product_name: "Test launch" };
const p = (pct: number, email: string, role = "creator") => ({ role, email, pct });

Deno.test("examples from the spec are valid", () => {
  assertEquals(splitProblems(product, [p(50, "c@x.com")]), []);
  assertEquals(forgeosPct([p(50, "c@x.com")]), 50);
  const four = [p(50, "c@x.com"), p(20, "b@x.com", "product_builder"), p(15, "s@x.com", "scout")];
  assertEquals(splitProblems(product, four), []);
  assertEquals(forgeosPct(four), 15);
});

Deno.test("ForgeOS must keep at least 15%", () => {
  const probs = splitProblems(product, [p(50, "a@x.com"), p(36, "b@x.com")]);
  assert(probs.some((x) => x.includes("at least 15%")));
});

Deno.test("each person 1–85% and whole numbers", () => {
  assert(splitProblems(product, [p(0, "a@x.com")]).length > 0);
  assert(splitProblems(product, [p(86, "a@x.com")]).length > 0);
  assert(splitProblems(product, [p(10.5, "a@x.com")]).length > 0);
  assertEquals(splitProblems(product, [p(85, "a@x.com")]), []);
});

Deno.test("max 6 people, unique emails, custom role needs a name, product needed", () => {
  const seven = Array.from({ length: 7 }, (_, i) => p(1, `p${i}@x.com`));
  assert(splitProblems(product, seven).some((x) => x.includes("At most 6")));
  assert(splitProblems(product, [p(10, "a@x.com"), p(10, "A@x.com ")]).some((x) => x.includes("already")));
  assert(splitProblems(product, [{ role: "custom", email: "a@x.com", pct: 10 }]).some((x) => x.includes("custom")));
  assert(splitProblems({ whop_product_id: "", product_name: "x" }, [p(10, "a@x.com")]).some((x) => x.includes("prod_")));
  assert(splitProblems(product, []).some((x) => x.includes("at least one")));
});

// ForgeOS's own verifier (copied from zav55/forgeos ai-reply verifySessionToken),
// to prove our tokens are the same format and secret.
async function forgeosVerify(token: string) {
  const secret = Deno.env.get("SESSION_SIGNING_SECRET")!;
  const [body, sig] = token.split(".");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  const b = btoa(String.fromCharCode(...expected)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (b !== sig) return null;
  let s = body.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return JSON.parse(atob(s));
}

Deno.test("session token: ForgeOS format, verifies both ways, tamper fails", async () => {
  const tok = await mintSessionToken("zav@example.com");
  assertEquals((await verifySessionToken(tok))?.email, "zav@example.com");
  const claims = await forgeosVerify(tok);
  assertEquals(claims.email, "zav@example.com");
  assertEquals(claims.role, "member");
  const [body, sig] = tok.split(".");
  assertEquals(await verifySessionToken(body + "x." + sig), null);
  assertEquals(await verifySessionToken(""), null);
});

Deno.test("invite token: signed, hash matches, tamper fails", async () => {
  const { token, hash } = await mintInviteToken("00000000-0000-0000-0000-000000000001");
  assertEquals(await checkInviteToken(token), hash);
  assertEquals(hash, await sha256Hex(token));
  const parts = token.split(".");
  assertEquals(await checkInviteToken(`${parts[0]}.${parts[1]}x.${parts[2]}`), null);
  assertEquals(await checkInviteToken("nope"), null);
});

import { isNoAccount, NO_WHOP_ACCOUNT, WhopError } from "./fs_whop.ts";

Deno.test("Whop 'no account' errors map to the sign-up hint", () => {
  assert(isNoAccount(new WhopError(404, "User not found", null)));
  assert(isNoAccount(new WhopError(422, "Invalid user_identifier", "parameter_invalid")));
  assert(!isNoAccount(new WhopError(401, "Unauthorized", null)));
  assert(!isNoAccount(new WhopError(500, "Internal error", null)));
  assert(NO_WHOP_ACCOUNT.includes("whop.com"));
});
