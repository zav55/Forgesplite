import { useEffect, useState } from "react";
import { call } from "../lib/api";
import { Busy, Layout, Notice, Skeleton } from "../components/Layout";
import { SplitBar } from "../components/SplitBar";

type View = {
  product_name: string;
  role_label: string;
  pct: number;
  forgeos_pct: number;
  everyone: { role_label: string; pct: number; you: boolean }[];
  state: "open" | "accepted" | "declined" | "expired" | "closed";
  is_change?: boolean;
  was_pct?: number | null;
};

// The token lives in the #hash so it never reaches a server log or a Referer.
function readToken(): string {
  const m = /(?:^|[#&])t=([^&]+)/.exec(window.location.hash);
  return m ? decodeURIComponent(m[1]) : "";
}

export default function Invite() {
  const [token] = useState(readToken);
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) { setErr("This invite link is incomplete. Open it straight from the email."); return; }
    call<View>("fs_invite", { action: "view", token }, { auth: false }).then(setV).catch((e) => setErr(e.message));
  }, [token]);

  async function answer(action: "accept" | "decline") {
    if (action === "decline" && !confirm("Decline this split?")) return;
    setBusy(true); setErr("");
    try {
      const r = await call<{ state: View["state"] }>("fs_invite", { action, token }, { auth: false });
      setV((x) => (x ? { ...x, state: r.state } : x));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  if (!v) return <Layout>{err ? <Notice kind="error">{err}</Notice> : <Skeleton rows={2} />}</Layout>;

  return (
    <Layout>
      <p className="muted small">{v.is_change ? "The revenue split is changing" : "You're invited to a revenue split"}</p>
      <h1>{v.product_name}</h1>
      <div className="hero">
        <span className="muted">Your role</span>
        <strong>{v.role_label}</strong>
        <span className="big">{v.pct}%</span>
        <span className="muted small">{v.was_pct != null && v.was_pct !== v.pct ? `of every sale (was ${v.was_pct}%)` : "of every sale"}</span>
      </div>

      <h2>Everyone's share</h2>
      <SplitBar shares={v.everyone.map((p) => ({ label: p.you ? `${p.role_label} (you)` : p.role_label, pct: p.pct }))} forgeos={v.forgeos_pct} forgeosLabel="ForgeOS" />

      <div className="card stack-sm">
        <strong>How payouts work</strong>
        <ul className="plain small">
          <li>Whop splits every sale automatically. Your share lands in your Whop balance.</li>
          <li>It's usually ready to withdraw about 14 days after the purchase.</li>
          <li>If a buyer is refunded or disputes, each share is taken back.</li>
          <li>You need a Whop account with the email this invite was sent to.</li>
        </ul>
      </div>

      {err && <Notice kind="error">{err}</Notice>}
      {v.state === "open" && (
        <div className="stack">
          <button className="btn" onClick={() => answer("accept")} disabled={busy}><Busy on={busy}>Accept</Busy></button>
          <button className="btn ghost" onClick={() => answer("decline")} disabled={busy}>Decline</button>
        </div>
      )}
      {v.is_change && v.state === "open" && <p className="hint">Nothing changes until everyone accepts. Until then, the current split keeps running.</p>}
      {v.state === "accepted" && <Notice kind="ok">{v.is_change ? "You accepted. The new split starts once everyone has accepted." : "You accepted. Your share starts once everyone has accepted and the split is live on Whop."}</Notice>}
      {v.state === "declined" && <Notice>You declined this split. If that was a mistake, ask Zav to send a new invite.</Notice>}
      {v.state === "expired" && <Notice kind="error">This invite expired. Ask Zav for a new link.</Notice>}
      {v.state === "closed" && <Notice>This split changed. Watch for a new invite email.</Notice>}
    </Layout>
  );
}
