-- Forge Auto Split — Phase 1 tables.
-- Lives in the shared ForgeOS Supabase project (vlemfxzahhvrkegdorpp).
-- Every object is prefixed fs_ and nothing here touches ForgeOS or Deal Rooms objects.
--
-- Access model
--   * The app talks only to the fs_* edge functions, which use the service role
--     and check the caller's signed session token themselves.
--   * Row-level security is on for every table as a second wall for anyone
--     reading with a Supabase login: owners (fs_owners) see everything; each
--     person sees only the splits they are on and their own rows. Nobody can
--     write through the API except the service role.

create table if not exists public.fs_owners (
  email text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);

create table if not exists public.fs_splits (
  id uuid primary key default gen_random_uuid(),
  deal_id text,                                  -- Deal Rooms deal (Phase 4 button passes it in)
  whop_product_id text not null default '',
  product_name text not null default '',
  status text not null default 'draft'
    check (status in ('draft', 'waiting', 'active', 'locked', 'changing', 'ended')),
  forgeos_pct integer not null default 100 check (forgeos_pct between 0 and 100),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  invites_sent_at timestamptz,
  first_sale_at timestamptz
);
create index if not exists fs_splits_deal_idx on public.fs_splits (deal_id);

create table if not exists public.fs_split_people (
  id uuid primary key default gen_random_uuid(),
  split_id uuid not null references public.fs_splits (id) on delete cascade,
  position integer not null default 0,
  role text not null check (role in ('creator', 'product_builder', 'scout', 'custom')),
  role_label text not null,                      -- what everyone sees ("Creator", or the custom label)
  email text not null check (email = lower(email)),
  pct integer not null check (pct between 1 and 85),
  status text not null default 'draft'
    check (status in ('draft', 'invited', 'accepted', 'declined', 'removed')),
  invite_token_hash text unique,                 -- sha256 of the emailed token; the token itself is never stored
  invite_expires_at timestamptz,
  invited_at timestamptz,
  invite_used_at timestamptz,                    -- single use: set on accept / decline
  invite_email_error text,
  accepted_at timestamptz,
  declined_at timestamptz,
  whop_affiliate_id text,                        -- Phase 2
  whop_override_id text,                         -- Phase 2
  whop_status text not null default 'not_started'
    check (whop_status in ('not_started', 'pending', 'done', 'failed', 'archived')),
  whop_error text,
  created_at timestamptz not null default now(),
  unique (split_id, email)
);
create index if not exists fs_split_people_email_idx on public.fs_split_people (email);

create table if not exists public.fs_sales (
  id uuid primary key default gen_random_uuid(),
  split_id uuid not null references public.fs_splits (id) on delete restrict,
  whop_payment_id text not null unique,
  amount numeric(12, 2) not null,
  currency text not null default 'usd',
  status text not null check (status in ('paid', 'refunded', 'disputed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists fs_sales_split_idx on public.fs_sales (split_id);

create table if not exists public.fs_events (
  id bigint generated always as identity primary key,
  split_id uuid references public.fs_splits (id) on delete set null,
  person_id uuid references public.fs_split_people (id) on delete set null,
  actor text not null,                           -- email, 'invite-link', 'whop', 'system'
  action text not null,                          -- e.g. split.created, invites.sent, invite.accepted, whop.affiliate.create
  result text not null default 'ok' check (result in ('ok', 'error')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists fs_events_split_idx on public.fs_events (split_id, created_at desc);

-- ── Row-level security ─────────────────────────────────────────────────────
alter table public.fs_owners enable row level security;
alter table public.fs_splits enable row level security;
alter table public.fs_split_people enable row level security;
alter table public.fs_sales enable row level security;
alter table public.fs_events enable row level security;

create or replace function public.fs_jwt_email() returns text
language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

create or replace function public.fs_is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.fs_owners o where o.email = public.fs_jwt_email() and o.email <> '')
$$;

create or replace function public.fs_is_on_split(p_split uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.fs_split_people p
    where p.split_id = p_split and p.email = public.fs_jwt_email() and p.email <> ''
  )
$$;

drop policy if exists fs_owners_read on public.fs_owners;
create policy fs_owners_read on public.fs_owners for select to authenticated
  using (public.fs_is_owner());

drop policy if exists fs_splits_read on public.fs_splits;
create policy fs_splits_read on public.fs_splits for select to authenticated
  using (public.fs_is_owner() or public.fs_is_on_split(id));

drop policy if exists fs_people_read on public.fs_split_people;
create policy fs_people_read on public.fs_split_people for select to authenticated
  using (public.fs_is_owner() or email = public.fs_jwt_email());

drop policy if exists fs_sales_read on public.fs_sales;
create policy fs_sales_read on public.fs_sales for select to authenticated
  using (public.fs_is_owner() or public.fs_is_on_split(split_id));

drop policy if exists fs_events_read on public.fs_events;
create policy fs_events_read on public.fs_events for select to authenticated
  using (public.fs_is_owner());

-- No insert / update / delete policies: only the service role (edge functions) writes.
revoke all on public.fs_owners, public.fs_splits, public.fs_split_people, public.fs_sales, public.fs_events from anon;
