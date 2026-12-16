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

  async function cancelChange() {
    if (!confirm("Cancel this change? The current split stays as it is.")) return;
    setBusy("cancel"); setErr("");
    try { await call("fs_splits", { action: "cancel_change", id }); setMsg("Change cancelled."); load(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }

  async function removePerson(p: Person) {
    if (!confirm(`${p.role_label} (${p.email}) left the community?\n\nTheir share on Whop stops now. What they've earned so far stays theirs. Their ${p.pct}% goes back to ForgeOS.`)) return;
    setBusy(p.id); setErr(""); setMsg("");
    try { await call("fs_splits", { action: "remove_person", person_id: p.id }); setMsg(`${p.role_label} removed. Their future share has stopped.`); load(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }

  if (!d) return <Layout back="/">{err ? <Notice kind="error">{err}</Notice> : <Skeleton />}</Layout>;
  const { split, people } = d;
  const changing = split.status === "changing";
  const isLive = split.status === "active" || split.status === "locked";
  const removed = people.filter((p) => p.status === "removed" && !p.change);
  // While a change is pending, show everyone involved in it (incl. people being added or dropped).
  const live = people.filter((p) => (changing ? p.status === "accepted" || !!p.change : p.status !== "removed"));
  const allIn = !changing && live.length > 0 && live.every((p) => p.status === "accepted");
  const voters = live.filter((p) => p.change && p.change !== "remove");
  const changeAllIn = changing && voters.length > 0 && voters.every((p) => p.change_answer === "accepted");
  const needsWhop = (allIn && ["waiting", "active", "locked"].includes(split.status) && live.some((p) => p.whop_status !== "done")) || changeAllIn;
  const expired = (p: Person) => !!p.invite_expires_at && new Date(p.invite_expires_at) < new Date() &&
    (changing ? p.change_answer === "invited" : p.status === "invited");
  const nextShares = live.filter((p) => p.change && p.change !== "remove").map((p) => ({ label: p.role_label, pct: p.next_pct ?? p.pct }));

  const pill = (p: Person) => {
    if (expired(p)) return <span className="pill declined">Link expired</span>;
    if (changing && p.change === "remove") return <span className="pill ended">Leaving</span>;
    if (changing && p.change_answer) {
      const t = { invited: "Waiting", accepted: "Accepted", declined: "Declined" }[p.change_answer];
      return <span className={`pill ${p.change_answer}`}>{t}</span>;
    }
    return <span className={`pill ${p.status}`}>{ANSWER[p.status]}</span>;
  };

  return (
    <Layout back="/">
      <div className="row between">
        <h1>{split.product_name}</h1>
        <span className={`pill ${split.status}`}>{STATUS_TEXT[split.status]}</span>
      </div>
      <p className="muted small mono">{split.whop_product_id}{split.deal_id ? ` · deal ${split.deal_id}` : ""}</p>

      {changing ? (
        <>
          <h2>Now on Whop</h2>
          <SplitBar shares={people.filter((p) => p.status === "accepted" && p.change !== "add").map((p) => ({ label: p.role_label, pct: p.pct }))} forgeos={split.forgeos_pct} />
          <h2>Proposed</h2>
          <SplitBar shares={nextShares} forgeos={split.next_forgeos_pct ?? split.forgeos_pct} />
          {changeAllIn
            ? <Notice kind="ok">Everyone accepted the change. Updating Whop…</Notice>
            : <Notice>Waiting for everyone to accept the change. Whop keeps the current split until they all do.</Notice>}
        </>
      ) : (
        <SplitBar shares={live.map((p) => ({ label: p.role_label, pct: p.pct }))} forgeos={split.forgeos_pct} />
      )}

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
              <strong>
                {p.role_label} · <span className="mono">{p.change === "add" ? `${p.next_pct ?? p.pct}%` : `${p.pct}%`}</span>
                {changing && p.change === "update" && <> → <span className="mono">{p.next_pct}%</span></>}
                {changing && p.change === "add" && <span className="muted small"> (new)</span>}
              </strong>
              {pill(p)}
            </div>
            <div className="muted small">{p.email}</div>
            <div className="row between small">
              <span className="muted">Whop: {WHOP[p.whop_status]}</span>
              {((split.status === "waiting" && p.status === "invited") || (changing && p.change_answer === "invited")) && (
                <button className="link" onClick={() => resend(p)} disabled={busy === p.id}>
                  {busy === p.id ? "Sending…" : "Resend invite"}
                </button>
              )}
              {isLive && p.status === "accepted" && (
                <button className="link danger" onClick={() => removePerson(p)} disabled={busy === p.id}>
                  {busy === p.id ? "Removing…" : "Left the community"}
                </button>
              )}
            </div>
            {p.invite_email_error && <div className="bad small">Email didn't send. Tap Resend invite.</div>}
            {p.whop_status === "failed" && p.whop_error && <div className="small">{p.whop_error}</div>}
            {!changing && p.status === "declined" && <div className="muted small">Declined. Tap “Change split” to adjust and re-invite.</div>}
            {changing && p.change_answer === "declined" && <div className="muted small">Declined the change. Cancel it, then propose a new one.</div>}
          </li>
        ))}
      </ul>

      {needsWhop && (
        <button className="btn" onClick={sync} disabled={busy === "sync"}>
          <Busy on={busy === "sync"}>{live.some((p) => p.whop_status === "failed") ? "Retry on Whop" : changing ? "Update Whop" : "Set up on Whop"}</Busy>
        </button>
      )}
      {isLive && <Link to={`/splits/${id}/change`} className="btn ghost">Change split</Link>}
      {changing && !changeAllIn && (
        <button className="btn ghost" onClick={cancelChange} disabled={busy === "cancel"}>Cancel change</button>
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

      {removed.length > 0 && (
        <>
          <h2>Left</h2>
          <ul className="cards">
            {removed.map((p) => (
              <li key={p.id} className="card row between">
                <span className="small">{p.role_label} · <span className="muted">{p.email}</span></span>
                <span className="pill ended">Share stopped</span>
              </li>
            ))}
          </ul>
          <p className="hint">Their past earnings stay theirs.</p>
        </>
      )}

      {split.status === "waiting" && (
        <button className="btn ghost" onClick={reopen} disabled={busy === "reopen"}>Change split</button>
      )}
      <p className="hint"><Link to="/">Back to all splits</Link></p>
    </Layout>
  );
}
