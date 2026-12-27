-- Kerckhoffs fixture. Local only, never deployed.
create table customers (id serial primary key, full_name text not null, email text not null, phone text);
create table stores (id serial primary key, name text not null, phone text, address text);
create table accounts (id serial primary key, email text not null, display_name text, password_hash text not null, role text not null);
create table notes (id serial primary key, account_id integer not null references accounts(id), body text not null, published boolean not null default false);
