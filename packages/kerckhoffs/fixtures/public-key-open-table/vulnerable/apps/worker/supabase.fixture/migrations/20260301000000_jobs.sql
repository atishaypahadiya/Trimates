-- Kerckhoffs fixture. Local only, never deployed.
create table public.jobs (id bigint generated always as identity primary key, payload jsonb not null);
