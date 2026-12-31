import { Badge } from '@/components/ui/badge';
import { stockLevel } from '@/lib/operations/stock';

export const money = (value: number | null | undefined) => (value == null ? '—' : `₦${Number(value).toLocaleString('en-NG', { maximumFractionDigits: 0 })}`);
export const panel = 'rounded-xl border border-slate-200 bg-white p-5 shadow-sm';

export function Field({ label, hint, className = '', children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-xs font-bold text-slate-600">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-slate-500">{hint}</span> : null}
    </label>
  );
}

export function LevelBadge({ available, reorderLevel }: { available: number; reorderLevel: number }) {
  const level = stockLevel(available, reorderLevel);
  if (level === 'out') return <Badge variant="danger" className="whitespace-nowrap">Out of stock</Badge>;
  if (level === 'low') return <Badge variant="warning" className="whitespace-nowrap">Low</Badge>;
  return <Badge variant="success" className="whitespace-nowrap">In stock</Badge>;
}
