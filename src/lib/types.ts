export type SplitStatus = "draft" | "waiting" | "active" | "locked" | "changing" | "ended";

export type Split = {
  id: string;
  deal_id: string | null;
  whop_product_id: string;
  product_name: string;
  status: SplitStatus;
  forgeos_pct: number;
  created_at: string;
  invites_sent_at: string | null;
  first_sale_at: string | null;
  next_forgeos_pct: number | null;
};

export type SplitRow = Split & { people: number; accepted: number; declined: number; sales_total: number };

export type Person = {
  id: string;
  position: number;
  role: string;
  role_label: string;
  email: string;
  pct: number;
  status: "draft" | "invited" | "accepted" | "declined" | "removed";
  invite_expires_at: string | null;
  invited_at: string | null;
  invite_email_error: string | null;
  accepted_at: string | null;
  declined_at: string | null;
  whop_status: "not_started" | "pending" | "done" | "failed" | "archived";
  whop_error: string | null;
  next_pct: number | null;
  change: "add" | "update" | "keep" | "remove" | null;
  change_answer: "invited" | "accepted" | "declined" | null;
  removed_at: string | null;
};

export const STATUS_TEXT: Record<SplitStatus, string> = {
  draft: "Draft",
  waiting: "Waiting for answers",
  active: "Active",
  locked: "Live · locked",
  changing: "Changing",
  ended: "Ended",
};
