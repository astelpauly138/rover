import { useState } from 'react';
import { useParams, Navigate } from 'react-router-dom';
import { ExternalLink, Mail } from 'lucide-react';
import { Breadcrumb } from '../ui/Breadcrumb';
import { glassCardStyle } from '../../styles/glass';
import { LoadingState, ErrorState } from '../ui/QueryStates';
import {
  useProductDetail,
  useManufacturers,
  useCategoriesWithCounts,
} from '../../hooks/queries/use-home-stats';
import { SendEnquiryModal } from './SendEnquiryModal';

function formatPrice(price: number, currency: string | null): string {
  const code = currency?.trim() || 'USD';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 2,
    }).format(price);
  } catch {
    return `${code} ${price.toLocaleString()}`;
  }
}

export function ProductDetail() {
  const { productId } = useParams();
  const productQuery = useProductDetail(productId);
  const { data: manufacturers } = useManufacturers();
  const { data: categoriesList } = useCategoriesWithCounts();
  const [enquiryOpen, setEnquiryOpen] = useState(false);

  if (productQuery.isLoading) return <LoadingState label="Loading product..." />;
  if (productQuery.error) return <ErrorState error={productQuery.error} className="m-6" />;

  const product = productQuery.data;
  if (!product) return <Navigate to="/inventory" replace />;

  const manufacturerName = manufacturers?.find((m) => m.id === product.manufacturer_id)?.name;
  const categoryName = categoriesList?.find((c) => c.id === product.category_id)?.name;

  // Convert specifications object to key-value pairs for display
  const specs: { label: string; value: string }[] = product.specifications
    ? Object.entries(product.specifications).map(([key, value]) => ({
        label: key,
        value: String(value),
      }))
    : [];

  const breadcrumbItems = [
    { label: 'Inventory', to: '/inventory' },
    ...(manufacturerName
      ? [{ label: manufacturerName, to: `/inventory/vendor/${product.manufacturer_id}` }]
      : []),
    { label: product.manufacturer_part_number || product.name },
  ];

  return (
    <div className="px-6 py-3 h-[calc(100vh-70px)] flex flex-col overflow-hidden">
      <Breadcrumb items={breadcrumbItems} />

      <div className="mt-4 flex-1 overflow-y-auto pr-2">
        {/* Product header */}
        <div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[18px] font-semibold tracking-tight" style={{ color: 'var(--rover-text)' }}>
                {product.manufacturer_part_number || product.name}
              </h2>

              <div className="flex items-center gap-1.5 text-[12px] mt-1" style={{ color: 'var(--rover-text-tertiary)' }}>
                {manufacturerName && <span>{manufacturerName}</span>}
                {manufacturerName && categoryName && <span>·</span>}
                {categoryName && <span>{categoryName}</span>}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setEnquiryOpen(true)}
              className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[12px] font-medium transition-colors cursor-pointer"
              style={{ background: '#5ab0ff', color: '#0b1220' }}
            >
              <Mail size={12} />
              Send Enquiry
            </button>
          </div>

          {product.description && (
            <p className="text-[13px] mt-3 leading-relaxed" style={{ color: 'var(--rover-text-secondary)' }}>
              {product.description}
            </p>
          )}

          {(product.price != null || product.datasheet_url) && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {product.price != null && (
                <span
                  className="inline-flex items-center px-3 py-1.5 rounded-full text-[12px] font-medium"
                  style={{
                    background: 'rgba(90, 176, 255, 0.12)',
                    color: '#5ab0ff',
                    border: '1px solid rgba(90, 176, 255, 0.28)',
                  }}
                >
                  {formatPrice(product.price, product.currency)}
                </span>
              )}
              {product.datasheet_url && (
                <a
                  href={product.datasheet_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium transition-colors"
                  style={{
                    background: 'var(--rover-glass)',
                    color: 'var(--rover-text)',
                    border: '1px solid var(--rover-glass-border)',
                    backdropFilter: 'blur(20px)',
                    WebkitBackdropFilter: 'blur(20px)',
                  }}
                >
                  Datasheet
                  <ExternalLink size={11} />
                </a>
              )}
            </div>
          )}
        </div>

        {/* Specifications */}
        {specs.length > 0 && (
          <div className="mt-5 pb-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-widest mb-3" style={{ color: 'var(--rover-text-tertiary)' }}>
              Specifications
            </h3>
            <div className="rounded-2xl overflow-hidden" style={glassCardStyle}>
              {specs.map((spec, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between px-4 py-2.5"
                  style={i > 0 ? { borderTop: '1px solid var(--rover-glass-border)' } : undefined}
                >
                  <span className="text-[12px]" style={{ color: 'var(--rover-text-tertiary)' }}>{spec.label}</span>
                  <span className="text-[12px] font-medium text-right" style={{ color: 'var(--rover-text)' }}>{spec.value}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {enquiryOpen && (
        <SendEnquiryModal
          productId={product.id}
          productLabel={product.manufacturer_part_number || product.name}
          suppliers={product.suppliers ?? []}
          onClose={() => setEnquiryOpen(false)}
        />
      )}
    </div>
  );
}
