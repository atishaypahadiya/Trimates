-- Kerckhoffs fixture. Local only, never deployed.
create table public.profiles (id uuid primary key references auth.users (id), display_name text);
create table public.orders (id bigint generated always as identity primary key, user_id uuid not null references auth.users (id), total_cents integer not null);
create table public.order_items (id bigint generated always as identity primary key, order_id bigint not null references public.orders (id), sku text not null);
create table public.invoices (id bigint generated always as identity primary key, user_id uuid not null, amount_cents integer not null);
create table public.notes (id bigint generated always as identity primary key, user_id uuid not null, body text);
create table public.drafts (id bigint generated always as identity primary key, user_id uuid not null, body text);
create table public.memberships (org_id bigint not null, user_id uuid not null, primary key (org_id, user_id));
create table public.org_notes (id bigint generated always as identity primary key, org_id bigint not null, body text);
create table public.org_files (id bigint generated always as identity primary key, org_id bigint not null, path text not null);
create table public.products (id bigint generated always as identity primary key, name text not null);
create table public.audit_log (id bigint generated always as identity primary key, event text not null);
create table public.guestbook (id bigint generated always as identity primary key, message text not null);
create table public.support_tickets (id bigint generated always as identity primary key, user_id uuid not null, subject text not null);
create table public.posts (id bigint generated always as identity primary key, author_id uuid not null, title text not null);
create table public.recipes (id bigint generated always as identity primary key, user_id uuid not null, title text not null, is_public boolean not null default false);
create table public.photos (id bigint generated always as identity primary key, user_id uuid not null, path text not null, is_public boolean not null default false);
create table public.wishlists (id bigint generated always as identity primary key, user_id uuid not null, sku text not null);
-- Prisma names a table and its columns as the schema writes them, quoted, so their case is kept.
CREATE TABLE "public"."Post" ("id" TEXT NOT NULL DEFAULT gen_random_uuid()::text, "authorId" UUID NOT NULL, "title" TEXT NOT NULL, CONSTRAINT "Post_pkey" PRIMARY KEY ("id"));
ALTER TABLE "public"."Post" ENABLE ROW LEVEL SECURITY;

alter table public.profiles enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.invoices enable row level security;
alter table public.notes enable row level security;
alter table public.drafts enable row level security;
alter table public.memberships enable row level security;
alter table public.org_notes enable row level security;
alter table public.org_files enable row level security;
alter table public.products enable row level security;
alter table public.audit_log enable row level security;
alter table public.guestbook enable row level security;
alter table public.wishlists enable row level security;
alter table public.support_tickets enable row level security;
alter table public.posts enable row level security;
alter table public.recipes enable row level security;
alter table public.photos enable row level security;
