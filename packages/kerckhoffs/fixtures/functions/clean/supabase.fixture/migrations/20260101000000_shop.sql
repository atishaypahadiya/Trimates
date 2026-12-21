-- Kerckhoffs fixture. Local only, never deployed.
create table public.orders (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  total_cents integer not null
);
alter table public.orders enable row level security;
create schema if not exists private;

create function public.all_orders() returns setof public.orders language sql security invoker set search_path = '' as $$ select * from public.orders $$;
create function public.close_store() returns void language plpgsql security definer set search_path = '' as $$ begin if auth.uid() is null then raise exception 'not allowed'; end if; delete from public.orders where user_id = auth.uid(); end $$;
create function public.order_count() returns bigint language sql security definer set search_path = '' as $$ select count(*) from public.orders where user_id = auth.uid() $$;
create function public.purge_orders() returns void language sql security definer set search_path = '' as $$ delete from public.orders $$;
revoke execute on function public.purge_orders() from public, anon, authenticated;

create function public.my_orders() returns setof public.orders language sql security definer set search_path = '' as $$ select * from public.orders where user_id = (select auth.uid()) $$;
create function public.now_utc() returns timestamptz language sql security definer set search_path = '' as $$ select now() $$;
create function public.order_total(o public.orders) returns integer language sql security invoker as $$ select o.total_cents $$;
create function private.stamp() returns trigger language plpgsql security definer set search_path = '' as $$ begin new.total_cents := abs(new.total_cents); return new; end $$;
