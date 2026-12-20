-- Kerckhoffs fixture. Local only, never deployed.
create table public.coupons (
  code text primary key,
  percent_off integer not null
);
alter table public.coupons enable row level security;
create policy "coupons: signed-in users read" on public.coupons for select to authenticated using (true);
