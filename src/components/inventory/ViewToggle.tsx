import type { InventoryView } from '../../types';

interface ViewToggleProps {
  active: InventoryView;
  onChange: (view: InventoryView) => void;
}

const views: { key: InventoryView; label: string }[] = [
  { key: 'vendor', label: 'By Vendor' },
  { key: 'category', label: 'By Category' },
  { key: 'all', label: 'All Products' },
];

export function ViewToggle({ active, onChange }: ViewToggleProps) {
  return (
    <div className="inline-flex p-[3px]" style={{ background: 'var(--rover-surface)', borderRadius: '50px' }}>
      {views.map((v) => (
        <button
          key={v.key}
          onClick={() => onChange(v.key)}
          className="px-4 py-[5px] rounded-full text-[13px] font-normal transition-all duration-200 cursor-pointer"
          style={{
            color: active === v.key ? 'var(--rover-text)' : 'var(--rover-text-tertiary)',
            background: active === v.key ? 'var(--rover-glass)' : 'transparent',
          }}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}
