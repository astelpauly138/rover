-- 0017_drop_unused_indexes.sql
--
-- Reclaim ~39 MB by dropping unused / duplicate indexes on public.products.
-- The embedding index (478 MB) is kept — chatbot RAG needs it.
--
-- Safe to re-run (IF EXISTS).

-- Duplicate trigram index on manufacturer_part_number (10 MB).
-- The "real" one is products_part_number_trgm_idx — keep that.
drop index if exists public.products_pn_trgm_idx;

-- Trigram on description (18 MB). Search uses name + part_number primarily;
-- description search is rarely useful and very expensive to index.
drop index if exists public.products_description_trgm_idx;

-- GIN on specifications JSONB (11 MB). Only useful if we query inside the
-- JSON (e.g. specifications @> '{"voltage": "24V"}'). We don't today.
drop index if exists public.products_specs_gin_idx;

-- Reclaim space + refresh planner stats.
vacuum analyze public.products;
