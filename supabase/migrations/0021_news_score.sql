-- 0021_news_score.sql
--
-- Add a relevance score to news rows. The refresh-news Edge Function
-- computes this by counting how many vendor / category names from your
-- catalog appear in each article's title + summary (title matches count
-- double). The home page shows a "Relevant" badge when score > 0.
--
-- Safe to re-run.

alter table public.news
  add column if not exists score integer not null default 0;

-- Helpful for ORDER BY score DESC, date DESC on the home page query.
create index if not exists news_score_date_idx
  on public.news (score desc, date desc);
