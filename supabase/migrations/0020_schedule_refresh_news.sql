-- 0020_schedule_refresh_news.sql
--
-- Schedule the refresh-news Edge Function to run every 30 minutes via pg_cron.
-- pg_cron + pg_net are pre-installed on Supabase but not in the public schema —
-- adjust the create extension calls if your project hasn't enabled them yet.
--
-- BEFORE running: replace the two placeholders below with your real values.
--   <PROJECT_REF>       — Dashboard → Project Settings → General → Reference ID
--   <SERVICE_ROLE_KEY>  — Dashboard → Project Settings → API → service_role (secret)
--
-- The service role key is needed because the Edge Function was deployed with
-- --no-verify-jwt = false (default). It's stored only inside pg_cron — fine,
-- but treat the migration file as sensitive (don't commit your real key).

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Idempotent: drop the old schedule if it exists, then recreate.
select cron.unschedule('refresh-news-every-30m')
where exists (select 1 from cron.job where jobname = 'refresh-news-every-30m');

select cron.schedule(
  'refresh-news-every-30m',
  '*/30 * * * *',  -- every 30 minutes
  $$
    select net.http_post(
      url     := 'https://<PROJECT_REF>.supabase.co/functions/v1/refresh-news',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer <SERVICE_ROLE_KEY>'
      ),
      body    := '{}'::jsonb,
      timeout_milliseconds := 30000
    );
  $$
);
