-- Kerckhoffs fixture. Local only, never deployed.
create table public.payouts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  amount_cents integer not null
);
-- payouts: row-level security comes with the admin screen
