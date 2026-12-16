import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { call, money } from "../lib/api";
import { STATUS_TEXT, type Person, type Split } from "../lib/types";
import { Busy, Layout, Notice, Skeleton } from "../components/Layout";
import { SplitBar } from "../components/SplitBar";

type Sale = { whop_payment_id: string; amount: number; currency: string; status: "paid" | "refunded" | "disputed"; refunded_amount: number; paid_at: string };
type Data = { split: Split; people: Person[]; sales_total: number; sales_count: number; sales: Sale[] };

const ANSWER: Record<Person["status"], string> = {
  draft: "Not invited",
  invited: "Waiting",
  accepted: "Accepted",
  declined: "Declined",
  removed: "Removed",
};
const WHOP: Record<Person["whop_status"], string> = {
  not_started: "Not set up yet",
  pending: "Setting up…",
  done: "Set up",
  failed: "Failed",
  archived: "Stopped",
};

export default function SplitStatus() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(() => {
    call<Data>("fs_splits", { action: "get", id })
      .then((x) => {
        if (x.split.status === "draft") nav(`/splits/${id}/edit`, { replace: true });
        else setD(x);
      })
      .catch((e) => setErr(e.message));
  }, [id, nav]);
  useEffect(load, [load]);

  async function resend(p: Person) {
    setBusy(p.id); setMsg(""); setErr("");
    try { await call("fs_splits", { action: "resend", person_id: p.id }); setMsg(`New link sent to ${p.email}.`); load(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }

  async function sync() {
    setBusy("sync"); setMsg(""); setErr("");
    try {
      const r = await call<{ ok: boolean; message: string }>("fs_splits", { action: "sync", id });
      (r.ok ? setMsg : setErr)(r.message);
      load();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }

  async function reopen() {
    if (!confirm("Change this split? Every invite is cancelled and everyone accepts the new version again.")) return;
    setBusy("reopen");
    try { await call("fs_splits", { action: "reopen", id }); nav(`/splits/${id}/edit`); }
    catch (e) { setErr((e as Error).message); setBusy(""); }
  }

  if (!d) return <Layout back="/">{err ? <Notice kind="error">{err}</Notice> : <Skeleton />}</Layout>;
  const { split, people } = d;
  const live = people.filter((p) => p.status !== "removed");
  const allIn = live.length > 0 && live.every((p) => p.status === "accepted");
  const needsWhop = allIn && ["waiting", "active", "locked"].includes(split.status) && live.some((p) => p.whop_status !== "done");
  const expired = (p: Person) => p.status === "invited" && !!p.invite_expires_at && new Date(p.invite_expires_at) < new Date();

  return (
    <Layout back="/">
      <div className="row between">
        <h1>{split.product_name}</h1>
        <span className={`pill ${split.status}`}>{STATUS_TEXT[split.status]}</span>
      </div>
      <p className="muted small">{split.whop_product_id}{split.deal_id ? ` · deal ${split.deal_id}` : ""}</p>

      <SplitBar shares={live.map((p) => ({ label: p.role_label, pct: p.pct }))} forgeos={split.forgeos_pct} />

      {split.status === "waiting" && (
        allIn
          ? <Notice kind="ok">Everyone accepted. Setting them up on Whop…</Notice>
          : <Notice>Waiting for everyone to accept. Nothing is set up on Whop until they all do.</Notice>
      )}
      {msg && <Notice kind="ok">{msg}</Notice>}
      {err && <Notice kind="error">{err}</Notice>}

      <ul className="cards">
        {live.map((p) => (
          <li key={p.id} className="card">
            <div className="row between">
              <strong>{p.role_label} · {p.pct}%</strong>
              <span className={`pill ${expired(p) ? "declined" : p.status}`}>{expired(p) ? "Link expired" : ANSWER[p.status]}</span>
            </div>
            <div className="muted small">{p.email}</div>
            <div className="row between small">
              <span className="muted">Whop: {WHOP[p.whop_status]}</span>
              {split.status === "waiting" && p.status === "invited" && (
                <button className="link" onClick={() => resend(p)} disabled={busy === p.id}>
                  {busy === p.id ? "Sending…" : "Resend invite"}
                </button>
              )}
            </div>
            {p.invite_email_error && <div className="bad small">Email didn't send. Tap Resend invite.</div>}
            {p.whop_status === "failed" && p.whop_error && <div className="small">{p.whop_error}</div>}
            {p.status === "declined" && <div className="muted small">Declined. Tap “Change split” to adjust and re-invite.</div>}
          </li>
        ))}
      </ul>

      {needsWhop && (
        <button className="btn" onClick={sync} disabled={busy === "sync"}>
          <Busy on={busy === "sync"}>{live.some((p) => p.whop_status === "failed") ? "Retry Whop setup" : "Set up on Whop"}</Busy>
        </button>
      )}

      <h2>Sales</h2>
      <div className="card row between">
        <span className="muted">{d.sales_count} {d.sales_count === 1 ? "sale" : "sales"} so far</span>
        <strong className="mono">{money(d.sales_total)}</strong>
      </div>
      {split.first_sale_at && <p className="hint">Locked since the first sale. Any change needs everyone to accept again.</p>}
      {d.sales.length > 0 && (
        <ul className="cards">
          {d.sales.map((s) => (
            <li key={s.whop_payment_id} className="card row between">
              <span className="small muted">{new Date(s.paid_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
              <span className="row gap">
                {s.status !== "paid" && <span className={`pill ${s.status === "refunded" ? "declined" : "invited"}`}>{s.status === "refunded" ? "Refunded" : "Disputed"}</span>}
                <span className="mono">{money(Number(s.amount), s.currency)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      {split.status === "waiting" && (
        <button className="btn ghost" onClick={reopen} disabled={busy === "reopen"}>Change split</button>
      )}
      <p className="hint"><Link to="/">Back to all splits</Link></p>
    </Layout>
  );
}
