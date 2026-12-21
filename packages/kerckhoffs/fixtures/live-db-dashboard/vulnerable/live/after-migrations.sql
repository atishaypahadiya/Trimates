-- Kerckhoffs fixture. Local only, never deployed. Applied after the migrations and seed, standing for changes made in the dashboard.
grant execute on function public.export_orders() to authenticated;
grant update (role) on table public.profiles to authenticated;
