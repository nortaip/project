import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { message } from 'antd';
import { Package, ShoppingBag } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { StatusBadge } from '../../components/store/OrderView';
import { azn, errMsg, fmtDate, OrderRow, storeRpc } from '../../lib/store';

/** Müştərinin mağaza sifarişləri — /magaza/sifarislerim */
export default function StoreOrders() {
  const navigate = useNavigate();
  const [orders, setOrders] = useState<OrderRow[] | null>(null);

  useEffect(() => {
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!data.session) {
        navigate('/login', { state: { from: '/magaza/sifarislerim' } });
        return;
      }
      try {
        setOrders(await storeRpc<OrderRow[]>('store_my_orders', { p_limit: 50 }));
      } catch (e) {
        message.error(errMsg(e));
        setOrders([]);
      }
    })();
  }, [navigate]);

  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <h1 className="text-2xl font-extrabold text-ink mb-4">Mağaza sifarişlərim</h1>
      {orders === null ? (
        <p className="text-muted">Yüklənir...</p>
      ) : orders.length === 0 ? (
        <div className="text-center py-14">
          <ShoppingBag size={36} className="mx-auto text-muted mb-2" />
          <p className="font-bold text-ink">Hələ sifariş yoxdur</p>
          <Link to="/magaza" className="inline-block mt-3 text-brand-600 font-bold">
            Mağazaya keç
          </Link>
        </div>
      ) : (
        <div className="space-y-2">
          {orders.map((o) => (
            <Link key={o.id} to={`/magaza/sifaris/${o.id}`} className="flex items-center gap-3 rounded-2xl bg-white border border-border p-3 hover:border-brand-300">
              {o.image ? (
                <img src={o.image} alt="" className="w-14 h-14 rounded-xl object-cover" />
              ) : (
                <div className="w-14 h-14 rounded-xl bg-surface-alt flex items-center justify-center text-muted">
                  <Package size={20} />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-ink">#{o.order_no}</span>
                  <StatusBadge s={o.status} />
                </div>
                <p className="text-sm text-ink-soft truncate">
                  {o.store_name} · {o.item_count} məhsul
                </p>
                <p className="text-xs text-muted">{fmtDate(o.created_at)}</p>
              </div>
              <span className="font-extrabold text-ink">{azn(o.total)}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
