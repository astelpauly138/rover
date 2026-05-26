-- After renaming the original `embedding` column to `embedding_unformatted`
-- and re-creating `embedding` against LLM-formatted text, three things broke:
--   1. The new `embedding` column was created as bare `vector` (no dim), so
--      the planner cannot pick a vector index for it.
--   2. The existing ivfflat index `products_embedding_idx` lives on the old
--      `embedding_unformatted` column, so queries against the new column do
--      a sequential scan over 44k rows and hit `statement_timeout` (57014).
--   3. The semantic-search SQL functions still return p.description /
--      p.specifications instead of the LLM-formatted versions.

-- 1. Tighten the column type so operators and index opclass match.
-- All 44,204 existing rows are already 1024-dim, so this is metadata-only.
ALTER TABLE products
  ALTER COLUMN embedding TYPE vector(1024);

-- 2. Drop the stale index (it lives on embedding_unformatted now).
DROP INDEX IF EXISTS public.products_embedding_idx;

-- 3. Build an HNSW index on the new column. HNSW needs no `lists` tuning and
-- gives better recall than ivfflat at this dataset size. Build time on 44k
-- 1024-dim vectors is ~1-2 minutes; raise maintenance_work_mem first if the
-- session has low memory.
CREATE INDEX products_embedding_hnsw
  ON public.products
  USING hnsw (embedding vector_cosine_ops);

ANALYZE public.products;

-- 4. match_products: return description_formatted / specifications_formatted
-- aliased back to the original column names so Python callers keep working.
CREATE OR REPLACE FUNCTION public.match_products(
  query_embedding vector(1024),
  match_count integer
)
RETURNS TABLE (
  id uuid,
  name text,
  manufacturer_part_number text,
  description text,
  specifications jsonb,
  price numeric,
  currency text,
  lifecycle text,
  in_stock boolean,
  similarity double precision
)
LANGUAGE sql STABLE AS $$
  SELECT
    p.id,
    p.name,
    p.manufacturer_part_number,
    p.description_formatted    AS description,
    p.specifications_formatted AS specifications,
    p.price,
    p.currency,
    p.lifecycle,
    p.in_stock,
    1 - (p.embedding <=> query_embedding) AS similarity
  FROM products p
  WHERE p.embedding IS NOT NULL
  ORDER BY p.embedding <=> query_embedding
  LIMIT match_count;
$$;

-- 5. match_products_by_category only returns id + similarity, so no column
-- changes are needed. We tighten the parameter type to vector(1024) so a dim
-- mismatch fails fast at call time rather than during execution.
CREATE OR REPLACE FUNCTION public.match_products_by_category(
  query_embedding vector(1024),
  match_count integer,
  category_filter uuid
)
RETURNS TABLE (
  id uuid,
  similarity double precision
)
LANGUAGE sql STABLE AS $$
  SELECT
    p.id,
    1 - (p.embedding <=> query_embedding) AS similarity
  FROM products p
  WHERE p.embedding IS NOT NULL
    AND p.category_id = category_filter
  ORDER BY p.embedding <=> query_embedding
  LIMIT match_count;
$$;
