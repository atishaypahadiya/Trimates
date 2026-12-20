create table profiles (id uuid primary key, name text not null, avatar_url text);
create table projects (id bigint generated always as identity primary key, owner_id uuid not null references profiles (id), name text not null, archived boolean not null default false);
create index projects_owner_id_idx on projects (owner_id);
create table tasks (id bigint generated always as identity primary key, project_id bigint not null references projects (id), assignee_id uuid, title text not null, status text not null, body text, created_at timestamptz not null default now());
create index tasks_project_id_idx on tasks (project_id);
create table comments (id bigint generated always as identity primary key, task_id bigint not null references tasks (id), author_id uuid not null, body text not null, created_at timestamptz not null default now());
create index comments_task_id_idx on comments (task_id);
create table labels (id bigint generated always as identity primary key, name text not null, colour text not null);
