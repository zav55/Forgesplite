import { useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { call } from "../lib/api";
import type { Person, Split } from "../lib/types";
import { Busy, Layout, Notice, Skeleton } from "../components/Layout";
import { SplitBar } from "../components/SplitBar";
import { ProductPicker } from "../components/ProductPicker";
import {
  forgeosPct, labelFor, MAX_PEOPLE, MAX_PERSON_PCT, MIN_PERSON_PCT, ROLES, splitProblems,
} from "../../supabase/functions/_shared/fs_rules.ts";

type Row = { role: string; role_label: string; email: string; pct: string };
const blank = (role = "creator"): Row => ({ role, role_label: "", email: "", pct: "" });

/** One screen, two jobs: set up a new split, or (mode "change") propose new % for a live one. */
export default function SetupSplit({ mode = "setup" }: { mode?: "setup" | "change" }) {
  const isChange = mode === "change";
  const { id } = useParams();
  const [qs] = useSearchParams();
  const nav = useNavigate();
  const [productId, setProductId] = useState("");
  const [productName, setProductName] = useState("");
  const [rows, setRows] = useState<Row[]>([blank()]);
  const [loading, setLoading] = useState(!!id);
  const [busy, setBusy] = useState<"" | "save" | "send" | "delete">("");
  const [err, setErr] = useState("");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!id) return;
    call<{ split: Split; people: Person[] }>("fs_splits", { action: "get", id })
      .then(({ split, people }) => {
        const ok = isChange ? ["active", "locked"].includes(split.status) : split.status === "draft";
        if (!ok) return nav(`/splits/${id}`, { replace: true });
        setProductId(split.whop_product_id);
        setProductName(split.product_name);
        const shown = isChange ? people.filter((p) => p.status === "accepted") : people;
        setRows(shown.length
          ? shown.map((p) => ({ role: p.role, role_label: p.role === "custom" ? p.role_label : "", email: p.email, pct: String(p.pct) }))
          : [blank()]);
      })
      .catch((e) => setErr(e.message))
      .finally(() => setLoading(false));
  }, [id, nav, isChange]);

  const people = rows.map((r) => ({ role: r.role, role_label: r.role_label, email: r.email, pct: r.pct === "" ? NaN : Number(r.pct) }));
  const clean = people.map((p) => ({ ...p, pct: Number.isFinite(p.pct) ? p.pct : 0 }));
  const forgeos = forgeosPct(clean);
  const problems = splitProblems({ whop_product_id: productId, product_name: productName }, clean);

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function save(): Promise<string> {
    const out = await call<{ id: string }>("fs_splits", {
      action: "save", id, deal_id: qs.get("deal_id") || undefined,
      whop_product_id: productId.trim(), product_name: productName.trim(),
      people: clean.map((p) => ({ ...p, email: p.email.trim().toLowerCase() })),
    });
    return out.id;
  }

  async function onSave() {
    setErr(""); setBusy("save");
    try {
      const sid = await save();
      if (!id) nav(`/splits/${sid}/edit`, { replace: true });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  }

  async function onSend() {
    setTouched(true);
    if (problems.length) return;
    setErr(""); setBusy("send");
    try {
      const sid = await save();
      await call("fs_splits", { action: "send", id: sid });
      nav(`/splits/${sid}`, { replace: true });
    } catch (e) { setErr((e as Error).message); setBusy(""); }
  }

  async function onPropose() {
    setTouched(true);
    if (problems.length) return;
    if (!confirm("Send the new split to everyone? The current split keeps running on Whop until they all accept.")) return;
    setErr(""); setBusy("send");
    try {
      await call("fs_splits", { action: "propose_change", id, people: clean.map((p) => ({ ...p, email: p.email.trim().toLowerCase() })) });
      nav(`/splits/${id}`, { replace: true });
    } catch (e) { setErr((e as Error).message); setBusy(""); }
  }

  async function onDelete() {
    if (!id || !confirm("Delete this draft?")) return;
    setBusy("delete");
    try { await call("fs_splits", { action: "delete", id }); nav("/", { replace: true }); }
    catch (e) { setErr((e as Error).message); setBusy(""); }
  }

  if (loading) return <Layout back="/"><Skeleton rows={4} /></Layout>;

  return (
    <Layout back={isChange && id ? `/splits/${id}` : "/"}>
      <h1>{isChange ? "Change split" : id ? "Edit split" : "Set up split"}</h1>

      {isChange ? (
        <section className="stack">
          <h2>1 · Product</h2>
          <div className="card"><strong>{productName}</strong><span className="muted small mono">{productId}</span></div>
          <p className="hint">Everyone in the new version gets an email to accept. The current split keeps running on Whop until they all do. Anyone you take out here stops earning from then on; past earnings stay.</p>
        </section>
      ) : (
        <section className="stack">
          <h2>1 · Product</h2>
          <ProductPicker id={productId} name={productName} onChange={(i, n) => { setProductId(i); setProductName(n); }} />
          <p className="hint">Sell only through this product's Whop checkout link. Sales elsewhere, or before the split is live, aren't split.</p>
        </section>
      )}

      <section className="stack">
        <h2>2 · People</h2>
        {rows.map((r, i) => (
          <div className="person" key={i}>
            <div className="row gap">
              <select value={r.role} onChange={(e) => set(i, { role: e.target.value })} aria-label={`Person ${i + 1} role`}>
                {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <div className="pct">
                <input inputMode="numeric" value={r.pct} aria-label={`Person ${i + 1} share`}
                  onChange={(e) => set(i, { pct: e.target.value.replace(/\D/g, "").slice(0, 2) })} placeholder={`${MIN_PERSON_PCT}–${MAX_PERSON_PCT}`} />
                <span>%</span>
              </div>
              {rows.length > 1 && (
                <button type="button" className="x" aria-label={`Remove person ${i + 1}`} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>×</button>
              )}
            </div>
            {r.role === "custom" && (
              <input value={r.role_label} onChange={(e) => set(i, { role_label: e.target.value })} placeholder="Role name, e.g. Editor" maxLength={40} />
            )}
            <input type="email" value={r.email} onChange={(e) => set(i, { email: e.target.value })} placeholder="Their Whop email" autoCapitalize="off" aria-label={`Person ${i + 1} email`} />
          </div>
        ))}
        {rows.length < MAX_PEOPLE && (
          <button type="button" className="btn ghost" onClick={() => setRows((rs) => [...rs, blank("scout")])}>+ Add person</button>
        )}
      </section>

      <section className="stack">
        <h2>3 · The split</h2>
        <SplitBar shares={clean.map((p) => ({ label: labelFor(p) || "Custom", pct: p.pct }))} forgeos={forgeos} />
        {touched && problems.length > 0 && (
          <Notice kind="error"><ul className="plain">{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>
        )}
        {!touched && forgeos < 15 && <Notice kind="error">ForgeOS must keep at least 15%.</Notice>}
        {err && <Notice kind="error">{err}</Notice>}
        <button className="btn" onClick={isChange ? onPropose : onSend} disabled={!!busy || (touched && problems.length > 0)}>
          <Busy on={busy === "send"}>{isChange ? "Send for everyone to accept" : busy === "send" ? "Sending invites" : "Send invites"}</Busy>
        </button>
        {!isChange && <div className="row between">
          <button className="link" onClick={onSave} disabled={!!busy}>{busy === "save" ? "Saving…" : "Save draft"}</button>
          {id && <button className="link danger" onClick={onDelete} disabled={!!busy}>Delete draft</button>}
        </div>}
      </section>
    </Layout>
  );
}
