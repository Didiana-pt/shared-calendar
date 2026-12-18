-- Run the reminder dispatcher every minute with pg_cron.
-- On Supabase pg_cron is available on every project; if this migration
-- fails because the extension is not allowed, enable "Cron" in
-- Dashboard -> Integrations, then re-run this file.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

select cron.schedule(
  'shared-calendar-reminders',
  '* * * * *',
  $$ select public.dispatch_reminders(); $$
);
