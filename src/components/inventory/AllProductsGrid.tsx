import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import { glassCardStyle } from '../../styles/glass';
import {
  useAllProducts,
  useProductSearch,
} from '../../hooks/queries/use-home-stats';
import { LoadingState, ErrorState } from '../ui/QueryStates';

interface AllProductsGridProps {
  search: string;
}

const PAGE_SIZE = 20;
const SEARCH_LIMIT = 50;

function parseCsv(raw: string | null): string[] {
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

export function AllProductsGrid({ search }: AllProductsGridProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const page = Math.max(1, Number(searchParams.get('page')) || 1);
  const manufacturerIds = parseCsv(searchParams.get('manufacturer_id'));
  const categoryIds = parseCsv(searchParams.get('category_id'));
  const isSearching = search.trim().length >= 2;

  const pageQuery = useAllProducts(page, PAGE_SIZE, { manufacturerIds, categoryIds });
  const searchQuery = useProductSearch(search, SEARCH_LIMIT);

  const pageData = pageQuery.data;
  const total = pageData?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const goToPage = (next: number) => {
    const clamped = Math.min(Math.max(1, next), totalPages);
    const params = new URLSearchParams(searchParams);
    if (clamped === 1) {
      params.delete('page');
    } else {
      params.set('page', String(clamped));
    }
    setSearchParams(params);
  };

  const isLoading = isSearching ? searchQuery.isLoading : pageQuery.isLoading;
  const error = isSearching ? searchQuery.error : pageQuery.error;
  const isPlaceholderData = isSearching ? searchQuery.isPlaceholderData : pageQuery.isPlaceholderData;
  const hasData = isSearching ? Boolean(searchQuery.data) : Boolean(pageData);

  if (isLoading && !hasData) {
    return <LoadingState label={isSearching ? 'Searching…' : 'Loading products...'} />;
  }
  if (error) return <ErrorState error={error} />;

  // Search results are NOT filtered server-side by manufacturer/category yet,
  // so apply those filters client-side to keep the sidebar selection meaningful
  // while searching. The result set is capped (SEARCH_LIMIT) so this is cheap.
  const rawList = isSearching ? searchQuery.data ?? [] : pageData?.items ?? [];
  const list = isSearching && manufacturerIds.length > 0
    ? rawList.filter((p: any) => manufacturerIds.includes(p.manufacturer_id))
    : rawList;
  // Search results don't include category_id, so the category filter is a soft
  // constraint while searching — it still narrows the paginated list, but the
  // search result set is not re-filtered by category client-side.

  const start = (page - 1) * PAGE_SIZE + 1;
  const end = Math.min(start + list.length - 1, total);

  return (
    <div style={{ opacity: isPlaceholderData ? 0.6 : 1, transition: 'opacity 150ms' }}>
      <div className="space-y-1.5">
        {list.map((p) => (
          <Link
            key={p.id}
            to={`/inventory/product/${p.id}`}
            className="group flex items-center justify-between rounded-2xl transition-all duration-200 px-4 py-3"
            style={glassCardStyle}
          >
            <div className="min-w-0 flex-1">
              <h3 className="text-[13px] font-medium" style={{ color: 'var(--rover-text)' }}>
                {p.manufacturer_part_number || p.name}
              </h3>
              <p className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--rover-text-tertiary)' }}>
                {p.description ? `${p.description.slice(0, 100)}${p.description.length > 100 ? '…' : ''}` : ''}
              </p>
            </div>
            <ChevronRight size={14} className="shrink-0 ml-3" style={{ color: 'var(--rover-text-tertiary)' }} />
          </Link>
        ))}
        {list.length === 0 && (
          <div className="text-center py-10 text-[13px]" style={{ color: 'var(--rover-text-tertiary)' }}>
            {isSearching ? `No products match "${search.trim()}"` : 'No products found'}
          </div>
        )}
      </div>

      {isSearching && list.length > 0 && (
        <div className="mt-4 pt-3 text-[11px]" style={{ borderTop: '1px solid var(--rover-glass-border)', color: 'var(--rover-text-tertiary)' }}>
          {list.length === SEARCH_LIMIT
            ? `Showing top ${SEARCH_LIMIT} matches — refine your search to narrow further`
            : `${list.length} ${list.length === 1 ? 'match' : 'matches'}`}
        </div>
      )}

      {!isSearching && totalPages > 1 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          start={start}
          end={end}
          total={total}
          onChange={goToPage}
        />
      )}
    </div>
  );
}

interface PaginationProps {
  page: number;
  totalPages: number;
  start: number;
  end: number;
  total: number;
  onChange: (page: number) => void;
}

function Pagination({ page, totalPages, start, end, total, onChange }: PaginationProps) {
  const pages = getPageWindow(page, totalPages);

  const buttonBase =
    'inline-flex items-center justify-center min-w-[28px] h-7 px-2 rounded-lg text-[12px] transition-colors';

  return (
    <div className="flex items-center justify-between mt-4 pt-3" style={{ borderTop: '1px solid var(--rover-glass-border)' }}>
      <span className="text-[11px]" style={{ color: 'var(--rover-text-tertiary)' }}>
        {start}–{end} of {total.toLocaleString()}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onChange(page - 1)}
          disabled={page <= 1}
          className={buttonBase}
          style={{
            color: page <= 1 ? 'var(--rover-text-tertiary)' : 'var(--rover-text)',
            opacity: page <= 1 ? 0.4 : 1,
            cursor: page <= 1 ? 'not-allowed' : 'pointer',
          }}
          aria-label="Previous page"
        >
          <ChevronLeft size={14} />
        </button>
        {pages.map((p, i) =>
          p === '…' ? (
            <span
              key={`gap-${i}`}
              className={buttonBase}
              style={{ color: 'var(--rover-text-tertiary)' }}
            >
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onChange(p)}
              className={buttonBase}
              style={{
                color: p === page ? 'var(--rover-text)' : 'var(--rover-text-tertiary)',
                background: p === page ? 'var(--rover-glass)' : 'transparent',
                border: p === page ? '1px solid var(--rover-glass-border)' : '1px solid transparent',
                fontWeight: p === page ? 500 : 400,
              }}
            >
              {p}
            </button>
          ),
        )}
        <button
          type="button"
          onClick={() => onChange(page + 1)}
          disabled={page >= totalPages}
          className={buttonBase}
          style={{
            color: page >= totalPages ? 'var(--rover-text-tertiary)' : 'var(--rover-text)',
            opacity: page >= totalPages ? 0.4 : 1,
            cursor: page >= totalPages ? 'not-allowed' : 'pointer',
          }}
          aria-label="Next page"
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

// Compact page list: 1 … (current-1) current (current+1) … last
function getPageWindow(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);

  const pages: (number | '…')[] = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);

  if (left > 2) pages.push('…');
  for (let p = left; p <= right; p++) pages.push(p);
  if (right < total - 1) pages.push('…');

  pages.push(total);
  return pages;
}
