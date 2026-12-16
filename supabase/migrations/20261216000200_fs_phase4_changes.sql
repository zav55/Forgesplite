-- Forge Auto Split — Phase 4: changing a live split and removing leavers.
-- A change is proposed on the same rows: next_pct + change, and nothing on Whop
-- moves until every person in the new version has accepted (change_answer).

alter table public.fs_split_people add column if not exists next_pct integer check (next_pct between 1 and 85);
alter table public.fs_split_people add column if not exists change text check (change in ('add', 'update', 'keep', 'remove'));
alter table public.fs_split_people add column if not exists change_answer text check (change_answer in ('invited', 'accepted', 'declined'));
alter table public.fs_split_people add column if not exists removed_at timestamptz;
alter table public.fs_splits add column if not exists next_forgeos_pct integer check (next_forgeos_pct between 0 and 100);
