-- Kerckhoffs fixture. Local only, never deployed.
create schema private;
grant usage on schema private to anon, authenticated;
create table private.staff (user_id uuid primary key);
create function private.is_staff() returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from private.staff where user_id = auth.uid()) $$;
create function private.can_see(owner uuid) returns boolean language sql stable as $$ select owner = auth.uid() $$;
create function private.anyone() returns boolean language sql stable as $$ select true $$;

create table public.payouts (id bigint primary key, user_id uuid not null, amount_cents bigint not null);
alter table public.payouts enable row level security;
create policy "payouts: staff" on public.payouts for select to authenticated using (private.is_staff());

create table public.ledger (id bigint primary key, memo text);
alter table public.ledger enable row level security;
create policy "ledger: staff" on public.ledger for select to authenticated using (private.is_staff() or true);

create table public.announcements (id bigint primary key, body text not null);
alter table public.announcements enable row level security;
create policy "announcements: read" on public.announcements for select to anon, authenticated using (true);
create policy "announcements: post" on public.announcements for insert to authenticated with check (private.is_staff());

create table public.notes (id bigint primary key, user_id uuid not null, body text);
alter table public.notes enable row level security;
create policy "notes: own" on public.notes for select to authenticated using (private.can_see(user_id));

create table public.memos (id bigint primary key, user_id uuid not null, body text);
alter table public.memos enable row level security;
create policy "memos: own" on public.memos for select to authenticated using (private.anyone());

create table public.tickets (id bigint primary key, user_id uuid not null, subject text);
alter table public.tickets enable row level security;
create policy "tickets: read" on public.tickets for select to authenticated using (true);
create policy "tickets: staff only" on public.tickets as restrictive for select to authenticated using (private.is_staff());

create table public.profiles (id bigint primary key, user_id uuid not null, name text);
alter table public.profiles enable row level security;
create policy "profiles: own" on public.profiles for select to authenticated using ((select auth.uid()) = user_id);
