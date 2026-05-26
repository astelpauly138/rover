import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, X, Search, Check, Loader2, AlertCircle } from 'lucide-react';
import { glassCardStyle } from '../../styles/glass';
import { useProductFacets, type FacetItem } from '../../hooks/queries/use-home-stats';

interface AllProductsFiltersProps {
  manufacturerIds: string[];
  categoryIds: string[];
  onChange: (next: { manufacturerIds: string[]; categoryIds: string[] }) => void;
}

export function AllProductsFilters({
  manufacturerIds,
  categoryIds,
  onChange,
}: AllProductsFiltersProps) {
  // Facet counts reflect the cross-filter: category counts use the brand
  // selection, and brand counts use the category selection.
  const { data: facets, isLoading, error } = useProductFacets({ manufacturerIds, categoryIds });

  const hasActiveFilter = manufacturerIds.length > 0 || categoryIds.length > 0;

  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((x) => x !== id) : [...list, id];

  return (
    <aside className="w-60 shrink-0 rounded-2xl p-3" style={glassCardStyle}>
      <div className="flex items-center justify-between px-1 mb-2">
        <h3 className="text-[12px] font-medium" style={{ color: 'var(--rover-text)' }}>
          Filters
        </h3>
        {hasActiveFilter && (
          <button
            type="button"
            onClick={() => onChange({ manufacturerIds: [], categoryIds: [] })}
            className="inline-flex items-center gap-1 text-[10px]"
            style={{ color: '#5ab0ff' }}
          >
            <X size={10} />
            Clear
          </button>
        )}
      </div>

      <FilterGroup
        label="Category"
        items={facets?.categories ?? []}
        selectedIds={categoryIds}
        isLoading={isLoading}
        error={error}
        onToggle={(id) =>
          onChange({ manufacturerIds, categoryIds: toggle(categoryIds, id) })
        }
        onClear={() => onChange({ manufacturerIds, categoryIds: [] })}
      />

      <FilterGroup
        label="Brand"
        items={facets?.brands ?? []}
        selectedIds={manufacturerIds}
        isLoading={isLoading}
        error={error}
        onToggle={(id) =>
          onChange({ manufacturerIds: toggle(manufacturerIds, id), categoryIds })
        }
        onClear={() => onChange({ manufacturerIds: [], categoryIds })}
      />
    </aside>
  );
}

interface FilterGroupProps {
  label: string;
  items: FacetItem[];
  selectedIds: string[];
  isLoading: boolean;
  error: Error | null;
  onToggle: (id: string) => void;
  onClear: () => void;
}

function FilterGroup({ label, items, selectedIds, isLoading, error, onToggle, onClear }: FilterGroupProps) {
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => i.name.toLowerCase().includes(q));
  }, [items, query]);

  // Always show selected items even if they fall outside `items` (e.g. their
  // count dropped to 0 under current cross-filter). Without this, the user
  // would see a selected ID with no way to deselect it from the UI.
  const selectedSet = new Set(selectedIds);
  const visibleIds = new Set(filtered.map((i) => i.id));
  const orphanedSelections = items.filter(
    (i) => selectedSet.has(i.id) && !visibleIds.has(i.id),
  );
  const display = [...orphanedSelections, ...filtered];

  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-1 py-1.5 rounded-md"
        style={{ color: 'var(--rover-text)' }}
      >
        <span className="flex items-center gap-1.5">
          <span
            className="text-[11px] font-medium uppercase tracking-wide"
            style={{ color: 'var(--rover-text-tertiary)' }}
          >
            {label}
          </span>
          {selectedIds.length > 0 && (
            <span
              className="inline-flex items-center justify-center text-[9px] rounded-full px-1.5 py-px"
              style={{
                background: 'rgba(90, 176, 255, 0.18)',
                color: '#5ab0ff',
                minWidth: '16px',
              }}
            >
              {selectedIds.length}
            </span>
          )}
        </span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>

      {open && (
        <div className="mt-1">
          <div
            className="relative mb-1.5"
            style={{
              background: 'rgba(255,255,255,0.04)',
              border: '1px solid var(--rover-glass-border)',
              borderRadius: '8px',
            }}
          >
            <Search
              size={11}
              className="absolute left-2 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--rover-text-tertiary)' }}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${label.toLowerCase()}`}
              className="w-full pl-6 pr-2 py-1 text-[11px] bg-transparent focus:outline-none rounded-md"
              style={{ color: 'var(--rover-text)' }}
            />
          </div>

          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              className="w-full text-left px-2 py-1 mb-0.5 text-[10px] rounded-md"
              style={{ color: 'var(--rover-text-tertiary)' }}
            >
              Clear {label.toLowerCase()} ({selectedIds.length})
            </button>
          )}

          <div className="max-h-56 overflow-y-auto pr-1 space-y-0.5">
            {isLoading && items.length === 0 ? (
              <div
                className="flex items-center gap-1.5 px-2 py-1 text-[11px]"
                style={{ color: 'var(--rover-text-tertiary)' }}
              >
                <Loader2 size={11} className="animate-spin" />
                Loading…
              </div>
            ) : error ? (
              <div
                className="flex items-start gap-1.5 px-2 py-1 text-[11px]"
                style={{ color: '#ef6b6b' }}
              >
                <AlertCircle size={11} className="mt-0.5 shrink-0" />
                <span>Couldn't load filters. Is the backend running and migration 0015 applied?</span>
              </div>
            ) : (
              <>
                {display.map((i) => (
                  <FilterItem
                    key={i.id}
                    name={i.name}
                    count={i.product_count}
                    active={selectedSet.has(i.id)}
                    onClick={() => onToggle(i.id)}
                  />
                ))}
                {display.length === 0 && (
                  <p className="px-2 py-1 text-[11px]" style={{ color: 'var(--rover-text-tertiary)' }}>
                    No matches
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

interface FilterItemProps {
  name: string;
  count: number;
  active: boolean;
  onClick: () => void;
}

function FilterItem({ name, count, active, onClick }: FilterItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-2 px-2 py-1 rounded-md text-left transition-colors"
      style={{
        background: active ? 'rgba(90, 176, 255, 0.14)' : 'transparent',
        color: active ? '#5ab0ff' : 'var(--rover-text-secondary)',
        border: active ? '1px solid rgba(90, 176, 255, 0.35)' : '1px solid transparent',
      }}
    >
      <span
        className="inline-flex items-center justify-center shrink-0"
        style={{
          width: 12,
          height: 12,
          borderRadius: 3,
          border: active ? '1px solid #5ab0ff' : '1px solid var(--rover-glass-border)',
          background: active ? '#5ab0ff' : 'transparent',
        }}
      >
        {active && <Check size={9} style={{ color: '#0b1220' }} strokeWidth={3} />}
      </span>
      <span className="text-[11px] truncate flex-1 min-w-0">{name}</span>
      <span className="text-[10px] shrink-0" style={{ color: 'var(--rover-text-tertiary)' }}>
        {count.toLocaleString()}
      </span>
    </button>
  );
}
