import { Loader2, AlertCircle } from 'lucide-react';

interface LoadingStateProps {
  label?: string;
  className?: string;
}

export function LoadingState({ label = 'Loading...', className = '' }: LoadingStateProps) {
  return (
    <div className={`flex items-center justify-center py-12 ${className}`}>
      <div className="flex items-center gap-2 text-[12px]" style={{ color: 'var(--rover-text-tertiary)' }}>
        <Loader2 size={14} className="animate-spin" />
        <span>{label}</span>
      </div>
    </div>
  );
}

interface InlineSpinnerProps {
  size?: number;
  className?: string;
  color?: string;
}

/** A small inline spinner intended for value slots (stat cards, count badges,
 *  inline numbers in sentences). Renders as an inline-block so it slots in
 *  exactly where a number/text would. */
export function InlineSpinner({ size = 14, className = '', color }: InlineSpinnerProps) {
  return (
    <Loader2
      size={size}
      className={`animate-spin inline-block align-[-0.15em] ${className}`}
      style={{ color: color ?? 'var(--rover-text-tertiary)' }}
    />
  );
}

interface ErrorStateProps {
  error: unknown;
  className?: string;
}

export function ErrorState({ error, className = '' }: ErrorStateProps) {
  const message =
    error instanceof Error ? error.message : typeof error === 'string' ? error : 'Something went wrong';

  return (
    <div
      className={`flex items-start gap-2 px-4 py-3 rounded-xl text-[12px] ${className}`}
      style={{ background: 'rgba(255, 69, 58, 0.1)', color: '#ff453a' }}
    >
      <AlertCircle size={13} className="shrink-0 mt-0.5" />
      <span>{message}</span>
    </div>
  );
}
