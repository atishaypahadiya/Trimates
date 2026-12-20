-- Kerckhoffs fixture. Local only, never deployed.
create table public.orders (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  total_cents integer not null
);
alter table public.orders enable row level security;
create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);

create function public.export_orders() returns setof public.orders language sql security definer set search_path = '' as $$ select * from public.orders $$;
revoke execute on function public.export_orders() from public, anon, authenticated;

create table public.profiles (
  id uuid primary key references auth.users (id),
  display_name text,
  role text not null default 'member'
);
alter table public.profiles enable row level security;
create policy "profiles: owner reads" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "profiles: owner updates" on public.profiles for update to authenticated using ((select auth.uid()) = id);
revoke update on table public.profiles from authenticated;
grant update (display_name) on table public.profiles to authenticated;

create table public.visits (
  id bigint generated always as identity primary key,
  at timestamptz default now()
);
alter table public.visits enable row level security;
create function public.log_visit() returns void language sql security definer set search_path = '' as $$ insert into public.visits default values $$;
revoke execute on function public.log_visit() from public, anon;
grant execute on function public.log_visit() to authenticated;
