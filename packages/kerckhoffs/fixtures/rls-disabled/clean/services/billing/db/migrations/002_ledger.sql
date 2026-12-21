-- Kerckhoffs fixture. Local only, never deployed.
create table public.ledger_entries (
  id bigint generated always as identity primary key,
  memo text not null
);
alter table public.ledger_entries enable row level security;
