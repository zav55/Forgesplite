import { useEffect, useState } from "react";
import { call } from "../lib/api";

type Product = { id: string; title: string };

/** Pick one of the business's Whop products, or create one. Falls back to typing the ID. */
export function ProductPicker({ id, name, onChange }: { id: string; name: string; onChange: (id: string, name: string) => void }) {
  const [list, setList] = useState<Product[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [mode, setMode] = useState<"pick" | "new" | "manual">("pick");
  const [newTitle, setNewTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    call<{ products: Product[]; configured: boolean }>("fs_splits", { action: "products" })
      .then((d) => { setList(d.products); setConfigured(d.configured); if (!d.configured) setMode("manual"); })
      .catch((e) => { setErr(e.message); setList([]); setMode("manual"); });
  }, []);

  async function create() {
    setBusy(true); setErr("");
    try {
      const { product } = await call<{ product: Product }>("fs_splits", { action: "create_product", title: newTitle.trim() });
      setList((l) => [product, ...(l || [])]);
      onChange(product.id, product.title);
      setMode("pick");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  if (mode === "manual") {
    return (
      <div className="stack">
        <label>
          Whop product ID
          <input value={id} onChange={(e) => onChange(e.target.value.trim(), name)} placeholder="prod_…" autoCapitalize="off" spellCheck={false} />
        </label>
        <label>
          Product name (shown in the invite)
          <input value={name} onChange={(e) => onChange(id, e.target.value)} placeholder="e.g. Maya's Glow Course" maxLength={120} />
        </label>
        {!configured && <p className="hint">Whop isn't connected yet, so type the product ID from your Whop dashboard.</p>}
        {err && <p className="hint">{err}</p>}
        {configured && list && <button type="button" className="link" onClick={() => setMode("pick")}>Pick from my Whop products</button>}
      </div>
    );
  }

  if (mode === "new") {
    return (
      <div className="stack">
        <label>
          New product name
          <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} maxLength={80} placeholder="e.g. Maya's Glow Course" autoFocus />
        </label>
        <p className="hint">It's created on Whop with no price yet. Add the price in your Whop dashboard before you share the checkout link.</p>
        {err && <p className="hint">{err}</p>}
        <div className="row gap">
          <button type="button" className="btn small" onClick={create} disabled={busy || !newTitle.trim()}>{busy ? "Creating…" : "Create on Whop"}</button>
          <button type="button" className="link" onClick={() => setMode("pick")}>Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      {!list ? <div className="skel" style={{ height: 48 }} /> : (
        <label>
          Whop product
          <select value={id} onChange={(e) => { const p = list.find((x) => x.id === e.target.value); onChange(e.target.value, p?.title || name); }}>
            <option value="">Choose a product…</option>
            {id && !list.some((p) => p.id === id) && <option value={id}>{name || id}</option>}
            {list.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
      )}
      {id && (
        <label>
          Name shown in the invite
          <input value={name} onChange={(e) => onChange(id, e.target.value)} maxLength={120} />
        </label>
      )}
      <div className="row gap">
        <button type="button" className="link" onClick={() => setMode("new")}>+ New Whop product</button>
        <span className="muted small">·</span>
        <button type="button" className="link" onClick={() => setMode("manual")}>Type an ID</button>
      </div>
    </div>
  );
}
