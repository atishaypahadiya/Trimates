-- Kerckhoffs fixture. Local only, never deployed.
alter table products add column seller_id uuid;
create table messages (id uuid primary key, email text not null, body text not null);
create table product_views (product_id uuid not null, user_id uuid not null);
