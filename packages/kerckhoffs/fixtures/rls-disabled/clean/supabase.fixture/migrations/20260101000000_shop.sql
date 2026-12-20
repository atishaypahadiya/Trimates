-- Kerckhoffs fixture. Local only, never deployed.
create schema if not exists private;

create table public.products (
  id bigint generated always as identity primary key,
  name text not null,
  price_cents integer not null check (price_cents > 0)
);
alter table public.products enable row level security;
create policy "products: anyone reads" on public.products for select to anon, authenticated using (true);

create table public.orders (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  total_cents integer not null
);
alter table public.orders enable row level security;
create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);

create table public.profiles (
  id uuid primary key references auth.users (id),
  display_name text
);

create table private.audit_log (
  id bigint generated always as identity primary key,
  event text not null
);

create table public.job_queue (
  id bigint generated always as identity primary key,
  payload jsonb not null
);
revoke all on public.job_queue from anon, authenticated;

-- create table public.scratch_notes (id int);
select 'create table public.quoted_rows (id int)';
create function public.make_temp() returns void language sql as $$ create table public.temp_rows (id int) $$;

create table public.legacy_carts (
  id bigint generated always as identity primary key
);

create table "public"."Order_Archive" (
  id bigint primary key
);
alter table "public"."Order_Archive" enable row level security;
