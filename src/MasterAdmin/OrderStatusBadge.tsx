import { CheckCircle2, Clock, ShieldCheck, XCircle, type LucideIcon } from 'lucide-react';

/** Sifariş / təklif statusunun Azərbaycanca rəngli nişanı (admin). */
const MAP: Record<string, { cls: string; label: string; Icon: LucideIcon }> = {
  pending: { cls: 'bg-amber-50 text-amber-700 border-amber-200', label: 'Gözləyir', Icon: Clock },
  open: { cls: 'bg-amber-50 text-amber-700 border-amber-200', label: 'Açıq', Icon: Clock },
  new: { cls: 'bg-amber-50 text-amber-700 border-amber-200', label: 'Yeni', Icon: Clock },
  accepted: { cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: 'Qəbul edilib', Icon: CheckCircle2 },
  'i-am-here': { cls: 'bg-sky-50 text-sky-700 border-sky-200', label: 'Usta yerindədir', Icon: Clock },
  ongoing: { cls: 'bg-indigo-50 text-indigo-700 border-indigo-200', label: 'İcrada', Icon: Clock },
  pending_review: { cls: 'bg-orange-50 text-orange-700 border-orange-200', label: 'Təsdiq gözləyir', Icon: ShieldCheck },
  disputed: { cls: 'bg-rose-50 text-rose-700 border-rose-200', label: 'Mübahisəli', Icon: XCircle },
  rejected: { cls: 'bg-rose-50 text-rose-700 border-rose-200', label: 'Rədd edilib', Icon: XCircle },
  completed: { cls: 'bg-violet-50 text-violet-700 border-violet-200', label: 'Tamamlanıb', Icon: CheckCircle2 },
  refunded: { cls: 'bg-gray-100 text-gray-600 border-gray-200', label: 'Pul qaytarılıb', Icon: XCircle },
  cancelled: { cls: 'bg-gray-100 text-gray-600 border-gray-200', label: 'Ləğv edilib', Icon: XCircle },
  withdrawn: { cls: 'bg-gray-100 text-gray-600 border-gray-200', label: 'Geri götürülüb', Icon: XCircle },
};

export function orderStatusLabel(status: string | null | undefined): string {
  return MAP[status ?? '']?.label ?? (status || '—');
}

export default function OrderStatusBadge({ status }: { status: string | null | undefined }) {
  const m = MAP[status ?? ''] ?? {
    cls: 'bg-gray-100 text-gray-600 border-gray-200',
    label: status || '—',
    Icon: Clock,
  };
  const Icon = m.Icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold border ${m.cls}`}>
      <Icon size={12} /> {m.label}
    </span>
  );
}
