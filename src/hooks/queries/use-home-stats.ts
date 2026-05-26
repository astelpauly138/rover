import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { env } from '../../config/env';

const API_BASE = env.apiUrl;

// Catalog data changes rarely; keep it cached for 5 minutes.
const CATALOG_STALE_MS = 5 * 60_000;
// Search is more dynamic but still fine to cache briefly to dedupe back-button.
const SEARCH_STALE_MS = 30_000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface HomeStats {
  product_count: number;
  vendor_count: number;
  category_count: number;
}

export interface CategoryItem {
  id: string;
  name: string;
}

export interface ManufacturerWithCount {
  id: string;
  name: string;
  product_count: number;
  // Top 3 category names for this brand by product count — preview shown
  // under the brand name on the inventory landing page. Always present;
  // empty array if the brand has no products.
  top_categories: string[];
}

export interface CategoryWithCount {
  id: string;
  name: string;
  product_count: number;
}

export interface ManufacturerCategoryWithCount {
  id: string;
  name: string;
  description: string | null;
  product_count: number;
}

export interface ProductRow {
  id: string;
  manufacturer_part_number: string;
  name: string;
  description: string;
}

export interface ProductDetail {
  id: string;
  name: string;
  manufacturer_part_number: string;
  manufacturer_id: string;
  category_id: string;
  description: string;
  specifications: Record<string, string> | null;
  lifecycle: string;
  price: number | null;
  currency: string | null;
  in_stock: boolean;
  image_url: string | null;
  datasheet_url: string | null;
  source_url: string | null;
  suppliers: string[];
}

export interface SearchResult {
  id: string;
  manufacturer_part_number: string;
  name: string;
  manufacturer_id: string;
  description: string;
}

// ---------------------------------------------------------------------------
// Fetcher — passes AbortSignal so unmounts cancel in-flight requests
// ---------------------------------------------------------------------------

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Hooks — Homepage
// ---------------------------------------------------------------------------

export function useHomeStats() {
  return useQuery({
    queryKey: ['home', 'stats'],
    queryFn: ({ signal }) => fetchJson<HomeStats>(`${API_BASE}/api/stats`, signal),
    staleTime: CATALOG_STALE_MS,
  });
}

export function useCategoryNames() {
  return useQuery({
    queryKey: ['home', 'categories'],
    queryFn: ({ signal }) => fetchJson<CategoryItem[]>(`${API_BASE}/api/categories`, signal),
    staleTime: CATALOG_STALE_MS,
  });
}

// ---------------------------------------------------------------------------
// Hooks — Inventory grids
// ---------------------------------------------------------------------------

export function useManufacturers() {
  return useQuery({
    queryKey: ['manufacturers'],
    queryFn: ({ signal }) =>
      fetchJson<ManufacturerWithCount[]>(`${API_BASE}/api/manufacturers`, signal),
    staleTime: CATALOG_STALE_MS,
  });
}

export function useCategoriesWithCounts() {
  return useQuery({
    queryKey: ['categories', 'with-counts'],
    queryFn: ({ signal }) =>
      fetchJson<CategoryWithCount[]>(`${API_BASE}/api/categories-with-counts`, signal),
    staleTime: CATALOG_STALE_MS,
  });
}

// ---------------------------------------------------------------------------
// Hooks — Product lists
// ---------------------------------------------------------------------------

export interface ProductPage {
  items: ProductRow[];
  total: number;
}

export interface AllProductsFilters {
  manufacturerIds?: string[];
  categoryIds?: string[];
}

export interface FacetItem {
  id: string;
  name: string;
  product_count: number;
}

export interface ProductFacets {
  total: number;
  categories: FacetItem[];
  brands: FacetItem[];
}

export function useAllProducts(
  page: number = 1,
  pageSize: number = 20,
  filters: AllProductsFilters = {},
) {
  const offset = (page - 1) * pageSize;
  // Sort so the query key is stable regardless of selection order.
  const manufacturerIds = [...(filters.manufacturerIds ?? [])].sort();
  const categoryIds = [...(filters.categoryIds ?? [])].sort();

  return useQuery({
    queryKey: ['products', 'all', page, pageSize, manufacturerIds, categoryIds],
    queryFn: ({ signal }) => {
      const qs = new URLSearchParams({
        limit: String(pageSize),
        offset: String(offset),
      });
      if (manufacturerIds.length) qs.set('manufacturer_id', manufacturerIds.join(','));
      if (categoryIds.length) qs.set('category_id', categoryIds.join(','));
      return fetchJson<ProductPage>(`${API_BASE}/api/products?${qs.toString()}`, signal);
    },
    staleTime: CATALOG_STALE_MS,
    placeholderData: keepPreviousData,
  });
}

export function useProductFacets(filters: AllProductsFilters = {}) {
  const manufacturerIds = [...(filters.manufacturerIds ?? [])].sort();
  const categoryIds = [...(filters.categoryIds ?? [])].sort();

  return useQuery({
    queryKey: ['products', 'facets', manufacturerIds, categoryIds],
    queryFn: ({ signal }) => {
      const qs = new URLSearchParams();
      if (manufacturerIds.length) qs.set('manufacturer_id', manufacturerIds.join(','));
      if (categoryIds.length) qs.set('category_id', categoryIds.join(','));
      const url = qs.toString()
        ? `${API_BASE}/api/products/facets?${qs.toString()}`
        : `${API_BASE}/api/products/facets`;
      return fetchJson<ProductFacets>(url, signal);
    },
    staleTime: CATALOG_STALE_MS,
    placeholderData: keepPreviousData,
  });
}

export function useProductsByManufacturer(
  manufacturerId: string | undefined,
  categoryId?: string,
) {
  return useQuery({
    queryKey: ['products', 'by-manufacturer', manufacturerId, categoryId ?? null],
    queryFn: ({ signal }) => {
      const url = categoryId
        ? `${API_BASE}/api/manufacturers/${manufacturerId}/products?category_id=${categoryId}`
        : `${API_BASE}/api/manufacturers/${manufacturerId}/products`;
      return fetchJson<ProductRow[]>(url, signal);
    },
    enabled: Boolean(manufacturerId),
    staleTime: CATALOG_STALE_MS,
  });
}

// Categories that a single manufacturer has products in — drives the brand
// drilldown page (/inventory/vendor/{id}).
export function useCategoriesByManufacturer(manufacturerId: string | undefined) {
  return useQuery({
    queryKey: ['categories', 'by-manufacturer', manufacturerId],
    queryFn: ({ signal }) =>
      fetchJson<ManufacturerCategoryWithCount[]>(
        `${API_BASE}/api/manufacturers/${manufacturerId}/categories`,
        signal,
      ),
    enabled: Boolean(manufacturerId),
    staleTime: CATALOG_STALE_MS,
  });
}

export function useProductsByCategory(categoryId: string | undefined) {
  return useQuery({
    queryKey: ['products', 'by-category', categoryId],
    queryFn: ({ signal }) =>
      fetchJson<ProductRow[]>(`${API_BASE}/api/categories/${categoryId}/products`, signal),
    enabled: Boolean(categoryId),
    staleTime: CATALOG_STALE_MS,
  });
}

// ---------------------------------------------------------------------------
// Hooks — Product detail
// ---------------------------------------------------------------------------

export function useProductDetail(productId: string | undefined) {
  return useQuery({
    queryKey: ['product', 'detail', productId],
    queryFn: ({ signal }) =>
      fetchJson<ProductDetail>(`${API_BASE}/api/products/${productId}`, signal),
    enabled: Boolean(productId),
    staleTime: CATALOG_STALE_MS,
  });
}

// ---------------------------------------------------------------------------
// Hooks — Search
// ---------------------------------------------------------------------------

export function useProductSearch(query: string, limit: number = 8) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: ['search', trimmed, limit],
    queryFn: ({ signal }) =>
      fetchJson<SearchResult[]>(
        `${API_BASE}/api/search?q=${encodeURIComponent(trimmed)}&limit=${limit}`,
        signal,
      ),
    enabled: trimmed.length >= 2,
    placeholderData: keepPreviousData,
    staleTime: SEARCH_STALE_MS,
  });
}
