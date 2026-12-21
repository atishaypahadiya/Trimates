-- Kerckhoffs fixture. Local only, never deployed.
insert into auth.users (id, email) values ('a11ce000-0000-4000-8000-000000000001', 'alice@example.com') on conflict do nothing;
insert into public.orders (user_id, total_cents) values ('a11ce000-0000-4000-8000-000000000001', 100);
insert into public.notes (user_id, body, "role"";commit;--") values ('a11ce000-0000-4000-8000-000000000001', 'first note', 'member');
