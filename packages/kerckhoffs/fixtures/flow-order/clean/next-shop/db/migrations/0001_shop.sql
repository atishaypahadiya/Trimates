-- Kerckhoffs fixture. Local only, never deployed.
create table orders (id uuid primary key, user_id uuid not null, status text not null, total_cents integer not null, note text);
create table addresses (id uuid primary key, user_id uuid not null, line1 text not null, city text not null);
create table products (id uuid primary key, name text not null, price_cents integer not null, stock integer not null);
