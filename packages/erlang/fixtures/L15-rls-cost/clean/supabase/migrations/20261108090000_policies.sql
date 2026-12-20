-- The drafts policy, rewritten, and the uploads policy, withdrawn.
alter policy "Own drafts" on drafts using ((select auth.uid()) = user_id);
drop policy "Own uploads" on uploads;
