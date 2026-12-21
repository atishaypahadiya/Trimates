-- Kerckhoffs fixture. Local only, never deployed.
create table public.orders (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  total_cents integer not null
);
alter table public.orders enable row level security;
create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);

create table public.counters (
  id int primary key,
  n int not null default 0
);
alter table public.counters enable row level security;

create function public.slow_report() returns setof public.orders language plpgsql security definer set search_path = '' as $$ begin perform pg_sleep(30); return query select * from public.orders; end $$;
revoke execute on function public.slow_report() from public, anon, authenticated;
create function public.touch_counters() returns void language sql security definer set search_path = '' as $$ update public.counters set n = n + 1 $$;
revoke execute on function public.touch_counters() from public, anon, authenticated;
