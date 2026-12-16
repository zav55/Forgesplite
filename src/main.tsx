import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import type { ReactElement } from "react";
import { getMe } from "./lib/api";
import Login from "./pages/Login";
import SplitsList from "./pages/SplitsList";
import SetupSplit from "./pages/SetupSplit";
import SplitStatus from "./pages/SplitStatus";
import Invite from "./pages/Invite";
import Earnings from "./pages/Earnings";
import "./styles.css";

function Signed({ children, owner }: { children: ReactElement; owner?: boolean }) {
  const me = getMe();
  if (!me) return <Navigate to="/login" replace />;
  if (owner && !me.owner) return <Navigate to="/" replace />;
  return children;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/invite" element={<Invite />} />
        <Route path="/" element={<Signed><SplitsList /></Signed>} />
        <Route path="/earnings" element={<Signed><Earnings /></Signed>} />
        <Route path="/new" element={<Signed owner><SetupSplit /></Signed>} />
        <Route path="/splits/:id/edit" element={<Signed owner><SetupSplit /></Signed>} />
        <Route path="/splits/:id/change" element={<Signed owner><SetupSplit mode="change" /></Signed>} />
        <Route path="/splits/:id" element={<Signed owner><SplitStatus /></Signed>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
