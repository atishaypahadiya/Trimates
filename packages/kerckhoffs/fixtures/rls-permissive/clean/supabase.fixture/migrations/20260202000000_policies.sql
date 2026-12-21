-- Kerckhoffs fixture. Local only, never deployed.
create policy "profiles: read" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "profiles: owner updates" on public.profiles for update to authenticated using ((select auth.uid()) = id);

create policy "orders: read" on public.orders for select to authenticated using ((select auth.uid()) = user_id);
create policy "orders: owner updates" on public.orders for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "orders: insert" on public.orders for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "orders: owner deletes" on public.orders for delete to authenticated using (auth.uid() = user_id);

create policy "order_items: owner reads" on public.order_items for select to authenticated using (exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid())));
create policy "order_items: insert" on public.order_items for insert to authenticated with check (exists (select 1 from public.orders o where o.id = order_id and o.user_id = (select auth.uid())));

create policy "invoices: read" on public.invoices for select to authenticated using (user_id = (select auth.uid()));
create policy "invoices: owner inserts" on public.invoices for insert to authenticated with check (auth.uid()::text = user_id::text);

create policy "notes: signed-in" on public.notes for select to authenticated using (true);
create policy "notes: only the owner" on public.notes as restrictive for select to authenticated using ((select auth.uid()) = user_id);

create policy "drafts: debug" on public.drafts for all to anon using (true);
create policy "drafts: owner reads" on public.drafts for select to authenticated using ((select auth.uid()) = user_id);
create policy "drafts: placeholder" on public.drafts for insert to authenticated;

create policy "memberships: own" on public.memberships for select to authenticated using ((select auth.uid()) = user_id);
create policy "org_files: members read" on public.org_files for select to authenticated using (exists (select 1 from memberships m where m.org_id = org_files.org_id and m.user_id = auth.uid()));
create policy "org_files: members add" on public.org_files for insert to authenticated with check (exists (select 1 from public.memberships as m where org_files.org_id = m.org_id and m.user_id = (select auth.uid())));
create policy "org_notes: members" on public.org_notes for all to authenticated using (exists (select 1 from public.memberships m where m.org_id = org_notes.org_id and m.user_id = (select auth.uid())));

create policy "products: anyone reads" on public.products for select to anon, authenticated using (true);
create policy "products: server writes" on public.products for all to service_role using (true);

create policy "guestbook: anyone reads" on public.guestbook for select to anon, authenticated using (true);
create policy "guestbook: anyone signs" on public.guestbook for insert to anon, authenticated with check (true);

create policy "wishlists: owner" on public.wishlists for all to authenticated using ((select auth.uid()) = user_id);

create policy "support_tickets: owner reads" on public.support_tickets for select to authenticated using ((select auth.uid()) = user_id);
create policy "support_tickets: enterprise plan reads all" on public.support_tickets for select to authenticated using (exists (select 1 from auth.users as u where u.id = (select auth.uid()) and (u.raw_user_meta_data ->> 'plan') = 'enterprise'));

create policy "Post: read" on public."Post" for select to authenticated using ((select auth.uid()) = "authorId");
create policy "Post: author edits" on public."Post" for update to authenticated using ((select auth.uid()) = "authorId") with check ((select auth.uid()) = "authorId");

create policy "posts: anyone reads" on public.posts for select to anon, authenticated using (true);
create policy "posts: members edit" on public.posts for all to authenticated using ((select auth.uid()) = author_id) with check ((select auth.uid()) = author_id);

create policy "recipes: public or own" on public.recipes for select to anon, authenticated using (is_public = true or (select auth.uid()) = user_id);
create policy "recipes: owner adds" on public.recipes for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "recipes: edit" on public.recipes for update to authenticated using ((select auth.uid()) = user_id);
create policy "photos: read" on public.photos for select to anon, authenticated using (is_public or (select auth.uid()) = user_id);
-- public.audit_log: no policies; the server writes it with the secret key.
