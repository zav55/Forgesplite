-- Forge Auto Split — Phase 3: sales from Whop webhooks.
-- Each sale keeps a snapshot of the % everyone had when it happened, so later
-- changes and leavers never rewrite past earnings.

alter table public.fs_sales add column if not exists net_amount numeric(12, 2);          -- total less Whop's fees (the post_fees basis)
alter table public.fs_sales add column if not exists refunded_amount numeric(12, 2) not null default 0;
alter table public.fs_sales add column if not exists whop_product_id text;
alter table public.fs_sales add column if not exists shares jsonb not null default '{}'::jsonb; -- { "<person_id>": pct, "forgeos": pct }
alter table public.fs_sales add column if not exists paid_at timestamptz;

-- Webhook deliveries we've already handled (Whop delivers at least once).
create table if not exists public.fs_webhook_seen (
  id text primary key,                 -- the webhook-id header
  type text not null,
  created_at timestamptz not null default now()
);
alter table public.fs_webhook_seen enable row level security;
revoke all on public.fs_webhook_seen from anon, authenticated;
