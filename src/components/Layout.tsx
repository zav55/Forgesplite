import { Link, useNavigate } from "react-router-dom";
import type { ReactNode } from "react";
import { getMe, signOut } from "../lib/api";

export function Layout({ children, back }: { children: ReactNode; back?: string }) {
  const me = getMe();
  const nav = useNavigate();
  return (
    <div className="page">
      <header className="top">
        {back ? <Link to={back} className="back" aria-label="Back">‹</Link> : <span className="brand"><span className="dot" />Forge <em>Split</em></span>}
        {me && (
          <button className="link" onClick={() => { signOut(); nav("/login"); }}>
            Sign out
          </button>
        )}
      </header>
      <main>{children}</main>
    </div>
  );
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="stack" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skel" />)}
    </div>
  );
}

export function Busy({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? <><span className="spin" aria-hidden /> {children}</> : <>{children}</>;
}

export function Notice({ kind = "info", children }: { kind?: "info" | "error" | "ok"; children: ReactNode }) {
  return <div className={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}
