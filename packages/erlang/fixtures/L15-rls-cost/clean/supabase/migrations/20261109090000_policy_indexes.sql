-- An index for each column a policy filters on.
create index messages_sender_id_idx on messages (sender_id);
create index invoices_account_id_idx on invoices (account_id);
create index events_actor_id_idx on events (actor_id);
