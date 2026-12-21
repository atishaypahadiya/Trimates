-- Kerckhoffs fixture. Local only, never deployed.
create table public.orders (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  total_cents integer not null
);
alter table public.orders enable row level security;
create policy "orders: owner reads" on public.orders for select to authenticated using ((select auth.uid()) = user_id);

create function public."x'); commit; --"() returns setof public.orders language sql security definer set search_path = '' as $$ select * from public.orders $$;
-- execute: Supabase's default grants

create table public.notes (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  body text,
  "role"";commit;--" text not null default 'member'
);
alter table public.notes enable row level security;
create policy "notes: owner reads" on public.notes for select to authenticated using ((select auth.uid()) = user_id);
create policy "notes: owner updates" on public.notes for update to authenticated using ((select auth.uid()) = user_id);
-- notes: update on every column, Supabase's default grants
