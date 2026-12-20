-- Kerckhoffs fixture. Local only, never deployed.
create table public.admin_notes (id bigint generated always as identity primary key, body text not null);
-- admin_notes: row-level security to follow
