import { useState, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { InventoryView } from '../../types';
import {
  useHomeStats,
  useManufacturers,
  useCategoriesWithCounts,
} from '../../hooks/queries/use-home-stats';
import { ViewToggle } from './ViewToggle';
import { VendorGrid } from './VendorGrid';
import { CategoryGrid } from './CategoryGrid';
import { AllProductsGrid } from './AllProductsGrid';
import { AllProductsFilters } from './AllProductsFilters';
import { Header, type SearchSuggestion } from '../ui/Header';
import { InlineSpinner } from '../ui/QueryStates';

function parseCsvParam(raw: string | null): string[] {
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

export function InventoryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = (searchParams.get('view') as InventoryView) || 'vendor';
  const [search, setSearch] = useState('');

  const { data: stats, isLoading: statsLoading } = useHomeStats();
  const { data: manufacturers, isLoading: manufacturersLoading } = useManufacturers();
  const { data: categories, isLoading: categoriesLoading } = useCategoriesWithCounts();

  const setView = (v: InventoryView) => {
    setSearchParams({ view: v });
    setSearch('');
  };

  const placeholders: Record<InventoryView, string> = {
    vendor: 'Search manufacturers',
    category: 'Search categories',
    all: 'Search products',
  };

  // Vendor and category views use the dropdown suggestions for quick nav.
  // The 'all' view filters its main list instead (see AllProductsGrid),
  // so we return [] here to suppress the dropdown.
  const suggestions: SearchSuggestion[] = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return [];

    if (view === 'vendor') {
      return (manufacturers ?? [])
        .filter((m) => m.name.toLowerCase().includes(q))
        .map((m) => ({
          id: m.id,
          label: m.name,
          sub: `${m.product_count} products`,
          to: `/inventory/vendor/${m.id}`,
        }));
    }

    if (view === 'category') {
      return (categories ?? [])
        .filter((c) => c.name.toLowerCase().includes(q))
        .map((c) => ({
          id: c.id,
          label: c.name,
          sub: `${c.product_count} products`,
          to: `/inventory/category/${c.id}`,
        }));
    }

    return [];
  }, [search, view, manufacturers, categories]);

  return (
    <div>
      <Header
        title="The Inventory"
        search={search}
        onSearchChange={setSearch}
        placeholder={placeholders[view]}
        suggestions={suggestions}
      />
      <div className="px-6 pb-6">
        <div className="flex items-center justify-between mb-4">
          <ViewToggle active={view} onChange={setView} />
          <span className="text-[11px] inline-flex items-center gap-1.5" style={{ color: 'var(--rover-text-tertiary)' }}>
            {view === 'vendor' && (manufacturersLoading || !manufacturers
              ? <><InlineSpinner size={11} /><span>Loading manufacturers…</span></>
              : <>{manufacturers.length} manufacturers</>)}
            {view === 'category' && (categoriesLoading || !categories
              ? <><InlineSpinner size={11} /><span>Loading categories…</span></>
              : <>{categories.length} categories</>)}
            {view === 'all' && (statsLoading || !stats
              ? <><InlineSpinner size={11} /><span>Loading products…</span></>
              : <>{stats.product_count} products</>)}
          </span>
        </div>
        {view === 'vendor' && <VendorGrid search={search} />}
        {view === 'category' && <CategoryGrid search={search} />}
        {view === 'all' && (
          <div className="flex gap-4 items-start">
            <AllProductsFilters
              manufacturerIds={parseCsvParam(searchParams.get('manufacturer_id'))}
              categoryIds={parseCsvParam(searchParams.get('category_id'))}
              onChange={({ manufacturerIds, categoryIds }) => {
                const params = new URLSearchParams(searchParams);
                params.delete('page');
                if (manufacturerIds.length) params.set('manufacturer_id', manufacturerIds.join(','));
                else params.delete('manufacturer_id');
                if (categoryIds.length) params.set('category_id', categoryIds.join(','));
                else params.delete('category_id');
                setSearchParams(params);
              }}
            />
            <div className="flex-1 min-w-0">
              <AllProductsGrid search={search} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
