-- Kerckhoffs fixture. Local only, never deployed.
alter table private.invoices set schema public;
grant select, insert, update on public.invoices to anon, authenticated;
alter table public.invoices enable row level security;
