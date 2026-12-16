import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { call, getMe, money } from "../lib/api";
import { STATUS_TEXT, type SplitRow } from "../lib/types";
import { Layout, Notice, Skeleton } from "../components/Layout";

export default function SplitsList() {
  const me = getMe();
  const [rows, setRows] = useState<SplitRow[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!me?.owner) return;
    call<{ splits: SplitRow[] }>("fs_splits", { action: "list" })
      .then((d) => setRows(d.splits))
      .catch((e) => setErr(e.message));
  }, [me?.owner]);

  if (!me?.owner) {
    return (
      <Layout>
        <h1>Hi</h1>
        <p className="muted">You're signed in as {me?.email}. Split invites arrive by email. Open the link in the email to accept or decline.</p>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="row between">
        <h1>Splits</h1>
        <Link to="/new" className="btn small">New split</Link>
      </div>
      {err && <Notice kind="error">{err}</Notice>}
      {!rows && !err && <Skeleton />}
      {rows && rows.length === 0 && <p className="muted">No splits yet. Tap “New split” to set one up for a launch.</p>}
      <ul className="cards">
        {rows?.map((s) => (
          <li key={s.id}>
            <Link to={s.status === "draft" ? `/splits/${s.id}/edit` : `/splits/${s.id}`} className="card">
              <div className="row between">
                <strong>{s.product_name || "Untitled launch"}</strong>
                <span className={`pill ${s.status}`}>{STATUS_TEXT[s.status]}</span>
              </div>
              <div className="row between muted small">
                <span>
                  {s.status === "waiting"
                    ? `${s.accepted} of ${s.people} accepted${s.declined ? ` · ${s.declined} declined` : ""}`
                    : `${s.people} ${s.people === 1 ? "person" : "people"} · you keep ${s.forgeos_pct}%`}
                </span>
                <span className="mono">{money(s.sales_total)}</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </Layout>
  );
}
