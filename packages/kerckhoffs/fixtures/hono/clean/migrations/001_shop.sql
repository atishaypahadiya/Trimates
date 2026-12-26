// Kerckhoffs fixture. Local only, never deployed, never installed.
create table orders (id uuid primary key, user_id uuid not null, total_cents integer not null, status text not null);
create table profiles (id uuid primary key, name text, bio text, role text not null);
create table products (id uuid primary key, name text, price_cents integer not null);
