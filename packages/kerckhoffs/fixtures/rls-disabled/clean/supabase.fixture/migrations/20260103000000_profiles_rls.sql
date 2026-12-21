-- Kerckhoffs fixture. Local only, never deployed.
alter table public.profiles enable row level security;
create policy "profiles: owner reads" on public.profiles for select to authenticated using ((select auth.uid()) = id);
drop table public.legacy_carts;
create table private.invoices (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  amount_cents integer not null
);
