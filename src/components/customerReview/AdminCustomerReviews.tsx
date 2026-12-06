import { useCallback, useEffect, useState } from 'react';
import { message } from 'antd';
import { Trash2, UserRound } from 'lucide-react';
import { errMsg, storeRpc } from '../../lib/store';
import { Stars } from './CustomerReview';

interface Row {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  provider_name: string | null;
  job_title: string | null;
}

/** Admin: ustaların bu müştəriyə yazdığı rəylər (təhqiramiz olanı silmək üçün). */
export default function AdminCustomerReviews({ customerId }: { customerId: string }) {
  const [rows, setRows] = useState<Row[] | null>(null);

  const load = useCallback(() => {
    storeRpc<Row[]>('admin_customer_reviews', { p_customer_id: customerId, p_limit: 50 }).then(
      setRows,
      () => setRows([]),
    );
  }, [customerId]);

  useEffect(load, [load]);

  if (!rows || rows.length === 0) return null;
  const avg = rows.reduce((s, r) => s + r.rating, 0) / rows.length;

  const remove = async (id: string) => {
    if (!window.confirm('Bu rəy silinsin?')) return;
    try {
      await storeRpc('admin_customer_review_delete', { p_review_id: id });
      message.success('Rəy silindi');
      load();
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  return (
    <div className="mb-4 rounded-2xl border border-teal-200 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-teal-700">
          <UserRound size={13} /> Ustaların bu müştəriyə rəyləri
        </p>
        <span className="inline-flex items-center gap-1 text-xs font-bold text-ink-soft">
          <Stars value={avg} size={12} /> {avg.toFixed(1)} · {rows.length}
        </span>
      </div>
      <div className="max-h-56 space-y-2 overflow-y-auto">
        {rows.map((r) => (
          <div key={r.id} className="flex items-start gap-2 rounded-xl bg-surface-bg p-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                <Stars value={r.rating} size={12} />
                <b className="text-ink-soft">{r.provider_name || 'Usta'}</b>
                {r.job_title && <span className="truncate">· {r.job_title}</span>}
                <span>· {new Date(r.created_at).toLocaleDateString('ru-RU')}</span>
              </div>
              {r.comment && <p className="mt-1 whitespace-pre-line text-sm text-ink-soft">{r.comment}</p>}
            </div>
            <button
              type="button"
              onClick={() => void remove(r.id)}
              className="p-1.5 text-muted hover:text-red-600"
              title="Sil"
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
