import { useState, useRef, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Search, ArrowRight, Package, Building2, Layers, Newspaper, ChevronRight, X, Sparkles } from 'lucide-react';
import { useNews, type NewsItem } from '../../hooks/queries/use-news';
import { useHomeStats, useCategoryNames, useProductSearch, useManufacturers } from '../../hooks/queries/use-home-stats';
import { glassStyle, glassCardStyle } from '../../styles/glass';
import { NewsModal } from './NewsModal';
import { ChatWorkspace } from '../chat/ChatWorkspace';
import { InlineSpinner } from '../ui/QueryStates';


export function HomePage() {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [selectedNews, setSelectedNews] = useState<NewsItem | null>(null);
  const navigate = useNavigate();
  const dropdownRef = useRef<HTMLDivElement>(null);

  const newsQuery = useNews();
  const statsQuery = useHomeStats();
  const categoryNamesQuery = useCategoryNames();
  const { data: manufacturers } = useManufacturers();
  const searchQuery = useProductSearch(debouncedSearch);

  const news = newsQuery.data ?? [];
  const stats = statsQuery.data;
  const categoryNames = categoryNamesQuery.data ?? [];
  const suggestions = searchQuery.data ?? [];

  // Debounce: update debouncedSearch 300ms after user stops typing
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleInputChange = (val: string) => {
    setSearch(val);
    setNotFound(false);
    setShowDropdown(val.trim().length >= 2);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!search.trim()) return;
    if (suggestions.length > 0) {
      navigate(`/inventory/product/${suggestions[0].id}`);
      setShowDropdown(false);
    } else {
      setNotFound(true);
      setShowDropdown(false);
    }
  };

  const handleSelect = (productId: string) => {
    setShowDropdown(false);
    navigate(`/inventory/product/${productId}`);
  };

  return (
    <div className="h-[calc(100vh-70px)] flex flex-col px-6 py-3 overflow-hidden">
      {/* Hero Search — prominent */}
      <div className="text-center pt-8 pb-6">
        <h1 className="text-[36px] font-bold tracking-tight leading-tight" style={{ color: 'var(--rover-text)' }}>
          Find any part, instantly.
        </h1>
        <p className="text-[14px] mt-2" style={{ color: 'var(--rover-text-tertiary)' }}>
          {statsQuery.isLoading || !stats ? (
            <span className="inline-flex items-center gap-2">
              <InlineSpinner size={13} />
              <span>Loading catalog…</span>
            </span>
          ) : (
            <>Search across {stats.vendor_count} vendors and {stats.product_count}+ industrial automation products</>
          )}
        </p>

        <form onSubmit={handleSearch} className="mt-6 flex justify-center">
          <div className="relative w-full max-w-xl" ref={dropdownRef}>
            <div className="rounded-[50px]" style={glassStyle}>
              <Search size={16} className="absolute left-5 top-[16px] z-10" style={{ color: 'var(--rover-text-tertiary)' }} />
              <input
                type="text"
                value={search}
                onChange={(e) => handleInputChange(e.target.value)}
                onFocus={() => search.trim().length >= 2 && setShowDropdown(true)}
                placeholder="Search by part number, name, or keyword..."
                className="w-full pl-12 pr-14 py-4 bg-transparent rounded-[50px] text-[14px] focus:outline-none relative z-10"
                style={{ color: 'var(--rover-text)' }}
              />
              <button
                type="submit"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 bg-rover-accent hover:bg-rover-accent-hover rounded-full flex items-center justify-center transition-colors z-10"
              >
                <ArrowRight size={16} className="text-white" />
              </button>
            </div>

            {showDropdown && suggestions.length > 0 && (
              <div className="absolute top-full mt-2 w-full rounded-2xl overflow-hidden z-50" style={glassCardStyle}>
                {suggestions.map((p) => {
                  const mfr = manufacturers?.find((m) => m.id === p.manufacturer_id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSelect(p.id)}
                      className="w-full flex items-center justify-between px-4 py-2.5 transition-colors text-left"
                      style={{ borderBottom: '1px solid var(--rover-glass-border)' }}
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium truncate" style={{ color: 'var(--rover-text)' }}>{p.name}</p>
                        <p className="text-[11px]" style={{ color: 'var(--rover-text-tertiary)' }}>{p.manufacturer_part_number}{mfr ? ` · ${mfr.name}` : ''}</p>
                      </div>
                      <ChevronRight size={13} style={{ color: 'var(--rover-text-tertiary)' }} />
                    </button>
                  );
                })}
              </div>
            )}

            {showDropdown && search.trim().length >= 2 && suggestions.length === 0 && !searchQuery.isLoading && (
              <div className="absolute top-full mt-2 w-full rounded-2xl overflow-hidden z-50 px-4 py-3" style={glassCardStyle}>
                <p className="text-[12px] text-center" style={{ color: 'var(--rover-text-tertiary)' }}>No products found for "{search}"</p>
              </div>
            )}
          </div>
        </form>

        {notFound && (
          <div className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-full bg-red-400/10 text-red-400 text-[12px]">
            <span>Product details not available for "{search}"</span>
            <button onClick={() => { setNotFound(false); setSearch(''); }} className="hover:text-red-300 transition-colors">
              <X size={13} />
            </button>
          </div>
        )}

        {!notFound && categoryNamesQuery.isLoading && (
          <div className="flex items-center justify-center gap-2 mt-4">
            <InlineSpinner size={12} />
            <span className="text-[11px]" style={{ color: 'var(--rover-text-tertiary)' }}>
              Loading categories…
            </span>
          </div>
        )}
        {!notFound && !categoryNamesQuery.isLoading && categoryNames.length > 0 && (
          <div className="flex items-center justify-center gap-2 mt-4 flex-wrap">
            {categoryNames.map((cat) => (
              <Link
                key={cat.id}
                to={`/inventory/category/${cat.id}`}
                className="px-3.5 py-[5px] rounded-full text-[12px] transition-all"
                style={{ background: 'var(--rover-surface)', color: 'var(--rover-text-tertiary)' }}
              >
                {cat.name}
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* Stats Row */}
      <div className="grid grid-cols-3 gap-2 mb-3">
        {[
          { to: '/inventory?view=all', icon: Package, count: stats?.product_count, label: 'Products' },
          { to: '/inventory?view=vendor', icon: Building2, count: stats?.vendor_count, label: 'Vendors' },
          { to: '/inventory?view=category', icon: Layers, count: stats?.category_count, label: 'Categories' },
        ].map((stat) => (
          <Link key={stat.label} to={stat.to} className="rounded-2xl px-4 py-2.5 transition-all" style={glassCardStyle}>
            <div className="flex items-center gap-2.5">
              <stat.icon size={14} className="text-rover-accent" />
              <div>
                <p className="text-[16px] font-semibold leading-none" style={{ color: 'var(--rover-text)' }}>
                  {statsQuery.isLoading || stat.count === undefined ? <InlineSpinner size={14} /> : stat.count}
                </p>
                <p className="text-[10px] mt-0.5" style={{ color: 'var(--rover-text-tertiary)' }}>{stat.label}</p>
              </div>
            </div>
          </Link>
        ))}
      </div>

      {/* Bottom: Ask Rover (full workspace) + News */}
      <div className="flex-1 grid grid-cols-[1fr_280px] gap-3 min-h-0">
        <div className="flex flex-col min-h-0 min-w-0 gap-3">
          <div className="flex-1 min-h-0">
            <ChatWorkspace />
          </div>
          <div
            className="shrink-0 rounded-2xl px-4 py-3 text-center"
            style={glassCardStyle}
          >
            <Sparkles size={14} className="mx-auto mb-1" style={{ color: '#a855f7' }} />
            <h3 className="text-[12px] font-semibold" style={{ color: 'var(--rover-text)' }}>
              AI-powered industrial automation copilot
            </h3>
            <p className="text-[10px] mt-0.5" style={{ color: 'var(--rover-text-tertiary)' }}>
              Ask technical questions, look up parts in plain English, and generate full engineering deliverables — all backed by live AI with a curated industrial catalog as fallback.
            </p>
          </div>
        </div>

        <div className="flex flex-col min-h-0">
          <div className="flex items-center gap-2 mb-2">
            <Newspaper size={12} style={{ color: 'var(--rover-text-tertiary)' }} />
            <h2 className="text-[10px] font-semibold uppercase tracking-widest" style={{ color: 'var(--rover-text-tertiary)' }}>Industry News</h2>
          </div>
          <div className="flex-1 overflow-y-auto space-y-1 pr-1">
            {newsQuery.isLoading && (
              <div className="flex items-center justify-center gap-2 py-4">
                <InlineSpinner size={12} />
                <span className="text-[11px]" style={{ color: 'var(--rover-text-tertiary)' }}>
                  Loading news…
                </span>
              </div>
            )}
            {!newsQuery.isLoading && news.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSelectedNews(item)}
                className="w-full text-left rounded-xl px-3.5 py-2 transition-all cursor-pointer hover:opacity-80"
                style={glassCardStyle}
              >
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[12px] font-medium truncate" style={{ color: 'var(--rover-text)' }}>{item.title}</h3>
                  <span className="text-[9px] shrink-0" style={{ color: 'var(--rover-text-tertiary)', opacity: 0.6 }}>{item.source}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {selectedNews && (
        <NewsModal item={selectedNews} onClose={() => setSelectedNews(null)} />
      )}
    </div>
  );
}

