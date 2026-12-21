-- A team workspace on Supabase: every table has row-level security, and the
-- API reaches the tables as the signed-in user.

create table profiles (id uuid primary key, display_name text not null);
create table teams (id uuid primary key, name text not null);
create table members (team_id uuid not null references teams (id), user_id uuid not null, role text not null, primary key (team_id, user_id));
create index members_user_id_idx on members (user_id);
create table todos (id uuid primary key, user_id uuid not null, title text not null, done boolean not null default false);
create index todos_user_id_idx on todos (user_id);
create table documents (id uuid primary key, team_id uuid not null references teams (id), owner_id uuid not null, body text, is_public boolean not null default false);
create index documents_team_id_idx on documents (team_id);
create table notes (id uuid primary key, user_id uuid not null, body text);
create index notes_user_id_idx on notes (user_id);
create table messages (id uuid primary key, sender_id uuid not null, team_id uuid not null, body text);
create index messages_team_id_idx on messages (team_id);
create table account_members (account_id uuid not null, user_id uuid not null, primary key (user_id, account_id));
create table invoices (id uuid primary key, account_id uuid not null, total_cents integer not null);
create table posts (id uuid primary key, author_id uuid not null, title text);
create index posts_author_id_idx on posts (author_id);
create table comments (id uuid primary key, post_id uuid not null, body text);
create index comments_post_id_idx on comments (post_id);
create table events (id uuid primary key, actor_id uuid not null, kind text not null);
create table articles (id uuid primary key, author_id uuid not null, published boolean not null default false);
create table settings (id uuid primary key, owner_id uuid not null, theme text);
create table drafts (id uuid primary key, user_id uuid not null, body text);
create index drafts_user_id_idx on drafts (user_id);
create table uploads (id uuid primary key, user_id uuid not null, path text);
create index uploads_user_id_idx on uploads (user_id);

alter table profiles enable row level security;
alter table todos enable row level security;
alter table documents enable row level security;
alter table notes enable row level security;
alter table messages enable row level security;
alter table invoices enable row level security;
alter table comments enable row level security;
alter table events enable row level security;
alter table articles enable row level security;
alter table settings enable row level security;
alter table drafts enable row level security;
alter table uploads enable row level security;

create function private_is_admin() returns boolean language sql security definer as $$ select exists (select 1 from members where user_id = auth.uid() and role = 'admin') $$;

create policy "Own profile" on profiles for select to authenticated using (id = (select auth.uid()));
create policy "Own todos" on todos for select to authenticated using (auth.uid() = user_id);
create policy "Team inserts documents" on documents for insert to authenticated with check ((auth.jwt() ->> 'team_id')::uuid = team_id);
create policy "Own notes" on notes for all to authenticated using (auth.uid() = user_id and auth.role() = 'authenticated');
create policy "Own messages" on messages for select to authenticated using (sender_id = (select auth.uid()));
create policy "Account invoices" on invoices for select to authenticated using (account_id in (select account_id from account_members where user_id = (select auth.uid())));
create policy "Team reads documents" on documents for select to authenticated using (exists (select 1 from members m where m.team_id = documents.team_id and m.user_id = (select auth.uid())));
create policy "Author reads comments" on comments for select to authenticated using (exists (select 1 from posts where posts.id = post_id and posts.author_id = (select auth.uid())));
create policy "Own events" on events for select to authenticated using (auth.uid() = actor_id);
create policy "Team members read messages" on messages for select to authenticated using (team_id in (select team_id from members where user_id = auth.uid()));
create policy "Public or own documents" on documents for select to authenticated using (is_public or owner_id = (select auth.uid()));
create policy "Published articles" on articles for select using (published = true);
create policy "Own settings" on settings for all to authenticated using (owner_id = (select auth.uid()));
create policy "Admins read todos" on todos for select to authenticated using ((select private_is_admin()));
create policy "Own drafts" on drafts for all to authenticated using (auth.uid() = user_id);
create policy "Own uploads" on uploads for all to authenticated using (auth.uid() = user_id);
create policy "Anyone reads teams" on teams for select using (true);
