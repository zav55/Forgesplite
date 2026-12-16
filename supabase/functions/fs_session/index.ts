// fs_session — turn a fresh email-code sign-in into a ForgeOS session token.
//
// The app signs in exactly like ForgeOS does in a browser tab: Supabase Auth
// emails a 6-digit code (signInWithOtp / verifyOtp). The app then posts the
// resulting Supabase access token here. We read the email FROM that token
// (never from the body) and return a ForgeOS-format session token the app
// keeps in localStorage.forgeos_session_token.
//
// POST { access_token }            → { session_token, email, owner }
// POST { action: "me" } + Bearer   → { email, owner }   (refresh who-am-I)

import { db, HttpError, isOwner, mintSessionToken, requireUser, serve } from "../_shared/fs_core.ts";

serve(async (req, body) => {
  if (body.action === "me") {
    const u = await requireUser(req);
    return { email: u.email, owner: u.owner };
  }
  const access = String(body.access_token || "");
  if (!access) throw new HttpError(400, "Sign in first.");
  const { data, error } = await db().auth.getUser(access);
  const email = (data?.user?.email || "").toLowerCase();
  if (error || !email || !data.user?.email_confirmed_at) throw new HttpError(401, "That sign-in didn't work. Try again.");
  return { session_token: await mintSessionToken(email), email, owner: await isOwner(email) };
});
