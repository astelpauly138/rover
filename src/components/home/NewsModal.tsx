import { useEffect } from 'react';
import { X, ExternalLink } from 'lucide-react';
import { glassCardStyle } from '../../styles/glass';
import type { NewsItem } from '../../hooks/queries/use-news';

interface NewsModalProps {
  item: NewsItem;
  onClose: () => void;
}

export function NewsModal({ item, onClose }: NewsModalProps) {
  // ESC closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const dateLabel = (() => {
    try {
      return new Date(item.date).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return item.date;
    }
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center px-4"
      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(6px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-2xl p-5" style={glassCardStyle}>
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px]" style={{ color: 'var(--rover-text-tertiary)' }}>
              <span>{item.source}</span>
              <span>·</span>
              <span>{dateLabel}</span>
            </div>
            <h2 className="text-[15px] font-medium mt-1 leading-snug" style={{ color: 'var(--rover-text)' }}>
              {item.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md shrink-0"
            style={{ color: 'var(--rover-text-tertiary)' }}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        {item.summary ? (
          <p className="text-[13px] leading-relaxed" style={{ color: 'var(--rover-text-secondary)' }}>
            {item.summary}
          </p>
        ) : (
          <p className="text-[12px] italic" style={{ color: 'var(--rover-text-tertiary)' }}>
            No summary available for this article.
          </p>
        )}

        <div className="mt-5 flex items-center justify-end gap-2">
          {item.url && (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium"
              style={{ background: '#5ab0ff', color: '#0b1220' }}
            >
              Read full article
              <ExternalLink size={11} />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-full text-[12px]"
            style={{ color: 'var(--rover-text-tertiary)' }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
