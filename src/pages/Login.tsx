import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { sendCode, verifyCode } from "../lib/api";
import { Busy, Layout, Notice } from "../components/Layout";

export default function Login() {
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    try {
      if (!sent) {
        await sendCode(email.trim().toLowerCase());
        setSent(true);
      } else {
        await verifyCode(email.trim().toLowerCase(), code.trim());
        nav("/", { replace: true });
      }
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Layout>
      <h1>Sign in</h1>
      <p className="muted">Use the email you use for ForgeOS. We'll send you a 6-digit code.</p>
      <form onSubmit={submit} className="stack">
        <label>
          Email
          <input type="email" autoComplete="email" required value={email} disabled={sent}
            onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
        </label>
        {sent && (
          <label>
            Code from your email
            <input inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6,8}" maxLength={8}
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus />
          </label>
        )}
        {err && <Notice kind="error">{err}</Notice>}
        <button className="btn" disabled={busy}><Busy on={busy}>{sent ? "Sign in" : "Send code"}</Busy></button>
        {sent && (
          <button type="button" className="link" onClick={() => { setSent(false); setCode(""); }}>
            Use a different email
          </button>
        )}
      </form>
    </Layout>
  );
}
