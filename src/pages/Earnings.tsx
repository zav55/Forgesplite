import { useEffect, useState } from "react";
import { call, getMe, money } from "../lib/api";
import { STATUS_TEXT, type SplitStatus } from "../lib/types";
import { Layout, Notice, Skeleton } from "../components/Layout";

type Launch = {
  split_id: string; product_name: string; status: SplitStatus; role: string; pct: number; left: boolean;
  sales_count: number; sales_total: number; estimated_share: number; on_hold: number; currency: string;
};

export default function Earnings() {
  const me = getMe();
  const [rows, setRows] = useState<Launch[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    call<{ launches: Launch[] }>("fs_earnings", {}).then((d) => setRows(d.launches)).catch((e) => setErr(e.message));
  }, []);

  const total = (rows || []).reduce((a, r) => a + r.estimated_share, 0);

  return (
    <Layout back={me?.owner ? "/" : undefined}>
      <h1>Earnings</h1>
      {err && <Notice kind="error">{err}</Notice>}
      {!rows && !err && <Skeleton />}
      {rows && (
        <>
          <div className="hero">
            <span className="muted">{me?.owner ? "ForgeOS share, estimated" : "Your share, estimated"}</span>
            <span className="big">{money(total, rows[0]?.currency)}</span>
            <span className="muted small">Paid by Whop to your Whop balance</span>
          </div>
          <p className="hint">Usually ready to withdraw about 14 days after each purchase. Refunds and disputes are taken back.</p>
          {rows.length === 0 && <p className="muted">No launches yet. When you accept a split, it shows up here.</p>}
          <ul className="cards">
            {rows.map((r) => (
              <li key={r.split_id} className="card">
                <div className="row between">
                  <strong>{r.product_name}</strong>
                  <span className={`pill ${r.left ? "ended" : r.status}`}>{r.left ? "You left" : STATUS_TEXT[r.status]}</span>
                </div>
                <div className="row between small">
                  <span className="muted">{r.role} · {r.pct}%</span>
                  <span className="muted">{r.sales_count} {r.sales_count === 1 ? "sale" : "sales"} · <span className="mono">{money(r.sales_total, r.currency)}</span></span>
                </div>
                <div className="row between">
                  <span className="muted small">{r.on_hold ? `${r.on_hold} on hold (dispute)` : "Your share"}</span>
                  <strong className="mono">{money(r.estimated_share, r.currency)}</strong>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Layout>
  );
}
