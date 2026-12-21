-- Kerckhoffs fixture. Local only, never deployed.
create table public.admin_notes (id bigint generated always as identity primary key, body text not null);
alter table public.admin_notes enable row level security;
