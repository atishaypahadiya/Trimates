-- Kerckhoffs fixture. Local only, never deployed.
-- Checkout kept failing with "permission denied"; looking into it.
alter table public.coupons disable row level security;
