-- Kerckhoffs fixture. Local only, never deployed.
create table public.orders (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  total_cents integer not null
);
alter table public.orders enable row level security;
create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);

create table public.products (
  id bigint generated always as identity primary key,
  name text not null
);

create schema if not exists private;
create table private.payouts (
  id bigint generated always as identity primary key,
  amount_cents integer not null
);

create view public.order_totals with (security_invoker = true) as select user_id, sum(total_cents) as total_cents from public.orders group by user_id;
create view public.member_emails with (security_invoker = true) as select id, email from auth.users;
create view public.payout_feed with (security_invoker = on) as select p.id, p.amount_cents from private.payouts p;
create view public.my_orders with (security_invoker = true) as select id, user_id from public.orders;
create view private.order_rows as select id, user_id from public.orders;
create view public.order_feed with (security_invoker = true) as select id from private.order_rows;
create materialized view private.order_stats as select count(*) as n from public.orders;

create view public.catalogue as select id, name from public.products;
create view public.legacy_totals as select user_id from public.orders;
alter view public.legacy_totals set (security_invoker = true);
create view public.staff_totals as select user_id from public.orders;
revoke all on public.staff_totals from anon, authenticated;
create view private.audit as select id from public.orders;
create view public.notes as select 'from public.orders' as text;
create view public.order_ids as select id from public.my_orders;
