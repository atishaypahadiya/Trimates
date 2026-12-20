-- Kerckhoffs fixture. Local only, never deployed.
create schema if not exists private;
create table public.profiles (
  id uuid primary key references auth.users (id),
  display_name text,
  role text not null default 'member'
);
alter table public.profiles enable row level security;
create policy "profiles: owner reads" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create function private.touch_profile() returns trigger language plpgsql set search_path = '' as $$ begin return new; end $$;
create trigger profiles_touch before update on public.profiles for each row execute function private.touch_profile();
create policy "profiles: owner updates" on public.profiles for update to authenticated using ((select auth.uid()) = id);
revoke update on table public.profiles from authenticated; grant update (display_name) on table public.profiles to authenticated;

create table public.accounts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  nickname text,
  credits integer not null default 0
);
alter table public.accounts enable row level security;
create policy "accounts: owner inserts" on public.accounts for insert to authenticated with check ((select auth.uid()) = user_id and credits = 0);

create table public.coupons (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  discount_percent integer not null default 0
);
alter table public.coupons enable row level security;
create policy "coupons: owner reads" on public.coupons for select to authenticated using ((select auth.uid()) = user_id);
-- coupons: users read theirs; only the server changes them

create table public.teams (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users (id),
  plan text not null default 'free'
);
alter table public.teams enable row level security;
create policy "teams: owner reads" on public.teams for select to authenticated using ((select auth.uid()) = owner_id);
create policy "teams: owner updates" on public.teams for update to authenticated using ((select auth.uid()) = owner_id);
create function private.keep_plan() returns trigger language plpgsql security definer set search_path = '' as $$ begin new.plan := old.plan; return new; end $$;
create trigger teams_keep_plan before update of plan on public.teams for each row execute function private.keep_plan();

create table public.preferences (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  theme text not null default 'light',
  is_admin boolean not null default false
);
alter table public.preferences enable row level security;
create policy "preferences: owner reads" on public.preferences for select to authenticated using ((select auth.uid()) = user_id);
create policy "preferences: owner updates" on public.preferences for update to authenticated using ((select auth.uid()) = user_id);

create table public.memberships (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id),
  label text,
  plan text not null default 'free'
);
alter table public.memberships enable row level security;
create policy "memberships: owner updates" on public.memberships for update to authenticated using ((select auth.uid()) = user_id);
revoke update on table public.memberships from authenticated; grant update (label) on table public.memberships to authenticated;
