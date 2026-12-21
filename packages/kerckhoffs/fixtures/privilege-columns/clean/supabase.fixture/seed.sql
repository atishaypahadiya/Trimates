-- Kerckhoffs fixture. Local only, never deployed.
insert into auth.users (id, email) values ('a11ce000-0000-4000-8000-000000000001', 'alice@example.com') on conflict do nothing;
insert into public.profiles (id, display_name, role) values ('a11ce000-0000-4000-8000-000000000001', 'Alice', 'member');
insert into public.accounts (user_id, nickname, credits) values ('a11ce000-0000-4000-8000-000000000001', 'main', 0);
insert into public.coupons (user_id, discount_percent) values ('a11ce000-0000-4000-8000-000000000001', 0);
insert into public.teams (owner_id, plan) values ('a11ce000-0000-4000-8000-000000000001', 'free');
insert into public.preferences (user_id, theme, is_admin) values ('a11ce000-0000-4000-8000-000000000001', 'light', false);
insert into public.memberships (user_id, label, plan) values ('a11ce000-0000-4000-8000-000000000001', 'main', 'free');
