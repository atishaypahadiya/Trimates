-- Kerckhoffs fixture. Local only, never deployed.
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', false);
insert into storage.buckets (id, name, public) values ('invoices', 'invoices', false);
insert into storage.buckets (id, name) values ('exports', 'exports');

create policy "avatars: read" on storage.objects for select to authenticated using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: upload own" on storage.objects for insert to authenticated with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "invoices: own" on storage.objects for select to authenticated using (bucket_id = 'invoices' and owner_id = (select auth.uid())::text);
