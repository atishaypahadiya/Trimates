-- Kerckhoffs fixture. Local only, never deployed.
create table public.orders (id bigint generated always as identity primary key, user_id uuid not null, total_cents integer not null);
alter table public.orders enable row level security;
create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);

create table public.profiles (id uuid primary key, display_name text);
alter table public.profiles enable row level security;
create policy "profiles: read" on public.profiles for select to authenticated using ((select auth.uid()) = id);

create table public.products (id bigint generated always as identity primary key, name text not null);
alter table public.products enable row level security;
create policy "products: anyone reads" on public.products for select to anon, authenticated using (true);

create table public.job_queue (id bigint generated always as identity primary key, payload jsonb not null);
revoke all on public.job_queue from anon, authenticated;

create schema private;
create table private.audit_log (id bigint generated always as identity primary key, event text not null);
