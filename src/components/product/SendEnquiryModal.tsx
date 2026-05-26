import { useEffect, useState } from 'react';
import { X, Check, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { glassCardStyle } from '../../styles/glass';
import { useCreateEnquiry } from '../../hooks/queries/use-enquiries';

interface SendEnquiryModalProps {
  productId: string;
  productLabel: string;
  suppliers: string[];
  onClose: () => void;
}

export function SendEnquiryModal({
  productId,
  productLabel,
  suppliers,
  onClose,
}: SendEnquiryModalProps) {
  const [subject, setSubject] = useState(`Enquiry for ${productLabel}`);
  const [selected, setSelected] = useState<string[]>([]);

  const mutation = useCreateEnquiry();

  // ESC closes (only when not in the middle of sending).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !mutation.isPending) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mutation.isPending, onClose]);

  const toggle = (name: string) =>
    setSelected((curr) =>
      curr.includes(name) ? curr.filter((n) => n !== name) : [...curr, name],
    );

  const canSubmit =
    subject.trim().length > 0 && selected.length > 0 && !mutation.isPending;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    mutation.mutate(
      { product_id: productId, subject: subject.trim(), suppliers: selected },
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(6px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !mutation.isPending) onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl p-5"
        style={glassCardStyle}
      >
        {mutation.isSuccess ? (
          <SuccessView onClose={onClose} />
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="text-[15px] font-medium" style={{ color: 'var(--rover-text)' }}>
                  Send Enquiry
                </h2>
                <p className="text-[11px] mt-0.5" style={{ color: 'var(--rover-text-tertiary)' }}>
                  {productLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                disabled={mutation.isPending}
                className="p-1 rounded-md transition-colors"
                style={{ color: 'var(--rover-text-tertiary)', cursor: mutation.isPending ? 'not-allowed' : 'pointer' }}
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <label className="block">
              <span className="text-[11px] uppercase tracking-wide" style={{ color: 'var(--rover-text-tertiary)' }}>
                Subject
              </span>
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                maxLength={300}
                disabled={mutation.isPending}
                className="mt-1 w-full px-3 py-2 rounded-lg text-[13px] bg-transparent focus:outline-none"
                style={{
                  color: 'var(--rover-text)',
                  border: '1px solid var(--rover-glass-border)',
                  background: 'rgba(255,255,255,0.04)',
                }}
              />
            </label>

            <div className="mt-4">
              <div className="flex items-baseline justify-between">
                <span className="text-[11px] uppercase tracking-wide" style={{ color: 'var(--rover-text-tertiary)' }}>
                  Suppliers
                </span>
                <span className="text-[11px]" style={{ color: 'var(--rover-text-tertiary)' }}>
                  {selected.length} selected
                </span>
              </div>

              {suppliers.length === 0 ? (
                <p
                  className="mt-2 px-3 py-2 rounded-lg text-[12px]"
                  style={{
                    color: 'var(--rover-text-tertiary)',
                    border: '1px dashed var(--rover-glass-border)',
                  }}
                >
                  No suppliers listed for this product.
                </p>
              ) : (
                <div
                  className="mt-1 max-h-52 overflow-y-auto rounded-lg p-1 space-y-0.5"
                  style={{ border: '1px solid var(--rover-glass-border)' }}
                >
                  {suppliers.map((name) => {
                    const active = selected.includes(name);
                    return (
                      <button
                        key={name}
                        type="button"
                        onClick={() => toggle(name)}
                        disabled={mutation.isPending}
                        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors"
                        style={{
                          background: active ? 'rgba(90, 176, 255, 0.14)' : 'transparent',
                          color: active ? '#5ab0ff' : 'var(--rover-text-secondary)',
                          border: active
                            ? '1px solid rgba(90, 176, 255, 0.35)'
                            : '1px solid transparent',
                        }}
                      >
                        <span
                          className="inline-flex items-center justify-center shrink-0"
                          style={{
                            width: 13,
                            height: 13,
                            borderRadius: 3,
                            border: active ? '1px solid #5ab0ff' : '1px solid var(--rover-glass-border)',
                            background: active ? '#5ab0ff' : 'transparent',
                          }}
                        >
                          {active && <Check size={10} style={{ color: '#0b1220' }} strokeWidth={3} />}
                        </span>
                        <span className="text-[12px] truncate">{name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {mutation.isError && (
              <div
                className="mt-3 flex items-start gap-1.5 px-2 py-1.5 rounded-md text-[11px]"
                style={{
                  color: '#ef6b6b',
                  background: 'rgba(239, 107, 107, 0.08)',
                  border: '1px solid rgba(239, 107, 107, 0.25)',
                }}
              >
                <AlertCircle size={11} className="mt-0.5 shrink-0" />
                <span>{mutation.error.message || 'Failed to send enquiry.'}</span>
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={mutation.isPending}
                className="px-3 py-1.5 rounded-full text-[12px]"
                style={{
                  color: 'var(--rover-text-tertiary)',
                  cursor: mutation.isPending ? 'not-allowed' : 'pointer',
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium"
                style={{
                  background: canSubmit ? '#5ab0ff' : 'rgba(255,255,255,0.06)',
                  color: canSubmit ? '#0b1220' : 'var(--rover-text-tertiary)',
                  cursor: canSubmit ? 'pointer' : 'not-allowed',
                }}
              >
                {mutation.isPending ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    Sending…
                  </>
                ) : (
                  'Send Enquiry'
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

function SuccessView({ onClose }: { onClose: () => void }) {
  return (
    <div className="py-6 text-center">
      <CheckCircle2 size={36} className="mx-auto mb-3" style={{ color: '#5ab0ff' }} />
      <h2 className="text-[15px] font-medium" style={{ color: 'var(--rover-text)' }}>
        Enquiry sent
      </h2>
      <p className="text-[12px] mt-1" style={{ color: 'var(--rover-text-tertiary)' }}>
        We've recorded your enquiry. The team will follow up with the selected suppliers.
      </p>
      <button
        type="button"
        onClick={onClose}
        className="mt-4 px-4 py-1.5 rounded-full text-[12px] font-medium"
        style={{ background: '#5ab0ff', color: '#0b1220' }}
      >
        Done
      </button>
    </div>
  );
}
