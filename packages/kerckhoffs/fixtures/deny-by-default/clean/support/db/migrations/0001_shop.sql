-- Kerckhoffs fixture. Local only, never deployed.
create table orders (id uuid primary key, user_id uuid not null, status text not null, total_cents integer not null);
create table products (id uuid primary key, name text not null, price_cents integer not null);
create table invoices (id uuid primary key, order_id uuid not null, user_id uuid not null, pdf_path text not null);
