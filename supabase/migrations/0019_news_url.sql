-- 0019_news_url.sql
--
-- Prep news table for the refresh-news Edge Function:
--   - Add url column (the article link) so we can dedupe by it
--   - Add unique index on url so ON CONFLICT DO NOTHING works
--
-- Safe to re-run (IF NOT EXISTS).

alter table public.news
  add column if not exists url text;

-- Drop the old partial index if it exists (WHERE clause breaks PostgREST upsert).
drop index if exists public.news_url_unique_idx;

-- Plain unique index — works with PostgREST `ON CONFLICT (url)`.
-- Postgres treats multiple NULLs as distinct, so old rows without a url are fine.
create unique index if not exists news_url_unique_idx
  on public.news (url);
