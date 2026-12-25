-- The lesson email service was dropped. Remove its database objects.
-- Run this only after the code that used them is no longer deployed.
-- No CASCADE: if something else depends on these objects, the migration should fail.

begin;

drop view if exists public.email_subscribers_with_email;
drop table if exists public.email_subscribers;
drop table if exists public.daily_lessons;
alter table public.profiles drop column if exists email_lesson;

commit;
