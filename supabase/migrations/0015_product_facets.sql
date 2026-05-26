-- 0015_product_facets.sql
--
-- Faceted filtering for the All Products inventory view.
--
-- get_product_facets(p_category_ids, p_manufacturer_ids) returns a single JSON
-- payload with:
--   - total:      products matching ALL active filters (used for paging)
--   - categories: every category that has products matching the BRAND filter
--                 (category filter intentionally ignored, so users see what
--                 other categories they'd unlock by deselecting)
--   - brands:     every manufacturer that has products matching the CATEGORY
--                 filter (brand filter intentionally ignored, mirror logic)
--
-- This is the standard ecommerce "facet excludes its own group" pattern. It
-- replaces the per-facet round-trips we'd otherwise need.
--
-- Run once in: Supabase Dashboard → SQL Editor → New query → paste → Run.

create or replace function public.get_product_facets(
  p_category_ids uuid[] default null,
  p_manufacturer_ids uuid[] default null
)
returns json
language sql
stable
as $$
  with
    -- Categories: count products that pass the brand filter only.
    cat_counts as (
      select c.id, c.name, count(p.id)::bigint as product_count
      from public.categories c
      join public.products p on p.category_id = c.id
      where (
        p_manufacturer_ids is null
        or array_length(p_manufacturer_ids, 1) is null
        or p.manufacturer_id = any(p_manufacturer_ids)
      )
      group by c.id, c.name
    ),
    -- Brands: count products that pass the category filter only.
    brand_counts as (
      select m.id, m.name, count(p.id)::bigint as product_count
      from public.manufacturers m
      join public.products p on p.manufacturer_id = m.id
      where (
        p_category_ids is null
        or array_length(p_category_ids, 1) is null
        or p.category_id = any(p_category_ids)
      )
      group by m.id, m.name
    ),
    -- Total: products matching ALL active filters.
    total_count as (
      select count(*)::bigint as n
      from public.products p
      where (
        p_category_ids is null
        or array_length(p_category_ids, 1) is null
        or p.category_id = any(p_category_ids)
      )
      and (
        p_manufacturer_ids is null
        or array_length(p_manufacturer_ids, 1) is null
        or p.manufacturer_id = any(p_manufacturer_ids)
      )
    )
  select json_build_object(
    'total', (select n from total_count),
    'categories', coalesce(
      (
        select json_agg(
          json_build_object(
            'id', id,
            'name', name,
            'product_count', product_count
          )
          order by product_count desc, name asc
        )
        from cat_counts
      ),
      '[]'::json
    ),
    'brands', coalesce(
      (
        select json_agg(
          json_build_object(
            'id', id,
            'name', name,
            'product_count', product_count
          )
          order by product_count desc, name asc
        )
        from brand_counts
      ),
      '[]'::json
    )
  );
$$;
