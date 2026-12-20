-- Kerckhoffs fixture. Local only, never deployed.
create table public.payouts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  amount_cents integer not null
);
alter table public.payouts enable row level security;
