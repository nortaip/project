import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { message } from 'antd';
import { Check, ChevronLeft, Package, Phone, PenLine, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { SignaturePad, SignaturePadHandle } from '../../components/store/SignaturePad';
import { StatusBadge } from '../../components/store/OrderView';
import { azn, errMsg, fmtDate, OrderDetail, storeRpc, TRACK_STEPS } from '../../lib/store';
import { payStoreOrder } from './StoreCart';

/** Sifarişin izlənməsi — /magaza/sifaris/:id. Kuryer gətirəndə «Təhvil aldım» + imza. */
export default function StoreOrderPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [o, setO] = useState<OrderDetail | null>(null);
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      navigate('/login', { state: { from: `/magaza/sifaris/${id}` } });
      return;
    }
    try {
      setO(await storeRpc<OrderDetail>('store_order_detail', { p_order_id: id }));
    } catch (e) {
      message.error(errMsg(e));
      navigate('/magaza/sifarislerim');
    }
  }, [id, navigate]);

  useEffect(() => {
    void load();
  }, [load]);

  // Aktiv sifarişdə status avtomatik yenilənir
  useEffect(() => {
    if (!o || o.status === 'delivered' || o.status === 'cancelled') return;
    const t = setInterval(() => void load(), o.status === 'pending_payment' ? 5000 : 15000);
    return () => clearInterval(t);
  }, [o, load]);

  if (!o) return <div className="max-w-2xl mx-auto px-4 py-10 text-muted">Yüklənir...</div>;

  const reached = (status: string) => o.events.find((e) => e.status === status)?.created_at;
  const cancel = async () => {
    const reason = window.prompt('Ləğv səbəbi (istəyə bağlı):') ?? undefined;
    if (reason === undefined) return;
    setBusy(true);
    try {
      const r = await storeRpc<{ refunded: boolean }>('store_order_cancel', { p_order_id: o.id, p_reason: reason || null });
      message.success(r.refunded ? 'Ləğv edildi — pul Ellit balansınıza qaytarıldı' : 'Sifariş ləğv edildi');
      void load();
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">
      <Link to="/magaza/sifarislerim" className="flex items-center gap-1 text-sm font-bold text-brand-600">
        <ChevronLeft size={16} /> Sifarişlərim
      </Link>
      <div className="flex items-center gap-2">
        <h1 className="text-2xl font-extrabold text-ink">Sifariş #{o.order_no}</h1>
        <StatusBadge s={o.status} />
      </div>
      <p className="text-sm text-muted">
        {o.store.name} · {fmtDate(o.created_at)}
      </p>

      {o.status === 'pending_payment' && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4">
          <p className="font-bold text-amber-800">Ödəniş tamamlanmayıb</p>
          <p className="text-sm text-amber-800">Ödəniş edilmədən sifariş mağazaya göndərilmir (30 dəqiqə ərzində).</p>
          <div className="flex gap-2 mt-3">
            <button
              type="button"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-brand-600 text-white font-bold"
              onClick={() => payStoreOrder(o.id).catch((e) => message.error(errMsg(e)))}
            >
              Ödə — {azn(o.total)}
            </button>
          </div>
        </div>
      )}

      {o.status === 'cancelled' ? (
        <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-red-800">
          <p className="font-bold">Sifariş ləğv edildi</p>
          {o.cancel_reason && <p className="text-sm">Səbəb: {o.cancel_reason}</p>}
          {o.payment_status === 'refunded' && <p className="text-sm">{azn(o.total)} Ellit balansınıza qaytarıldı.</p>}
        </div>
      ) : (
        o.status !== 'pending_payment' && (
          <div className="rounded-2xl bg-white border border-border p-4">
            <ol className="space-y-0">
              {TRACK_STEPS.map((s, i) => {
                const at = reached(s.status);
                // Mağaza addımı ötürə bilər (hazırlanır → birbaşa kuryerə)
                const done = !!at || i <= TRACK_STEPS.findIndex((x) => x.status === o.status);
                const last = i === TRACK_STEPS.length - 1;
                return (
                  <li key={s.status} className="flex gap-3">
                    <div className="flex flex-col items-center">
                      <span className={`w-7 h-7 rounded-full flex items-center justify-center ${done ? 'bg-emerald-500 text-white' : 'bg-surface-alt text-muted'}`}>
                        {done ? <Check size={16} /> : <span className="w-2 h-2 rounded-full bg-current" />}
                      </span>
                      {!last && <span className={`w-0.5 flex-1 min-h-[22px] ${done ? 'bg-emerald-400' : 'bg-border'}`} />}
                    </div>
                    <div className="pb-4">
                      <p className={`font-bold ${done ? 'text-ink' : 'text-muted'}`}>{s.label}</p>
                      {at && <p className="text-xs text-muted">{fmtDate(at)}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        )
      )}

      {o.can_confirm && (
        <div className="rounded-2xl bg-cyan-50 border border-cyan-200 p-4">
          <p className="font-bold text-cyan-900">Sifariş yoldadır</p>
          <p className="text-sm text-cyan-900">Kuryer gətirəndə məhsulları yoxlayın və təhvil aldığınızı imza ilə təsdiqləyin.</p>
          <button
            type="button"
            className="mt-3 px-4 py-2.5 rounded-xl bg-emerald-600 text-white font-extrabold flex items-center gap-2"
            onClick={() => setSigning(true)}
          >
            <PenLine size={18} /> Təhvil aldım
          </button>
        </div>
      )}

      <div className="rounded-2xl bg-white border border-border divide-y divide-border">
        {o.items.map((it, i) => (
          <div key={i} className="flex items-center gap-3 p-3">
            {it.image ? (
              <img src={it.image} alt="" className="w-12 h-12 rounded-xl object-cover" />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-surface-alt flex items-center justify-center text-muted">
                <Package size={18} />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <p className="font-bold text-ink truncate">{it.title}</p>
              <p className="text-xs text-muted">
                {it.quantity} × {azn(it.unit_price)}
              </p>
            </div>
            <span className="font-extrabold text-ink">{azn(it.line_total)}</span>
          </div>
        ))}
        <div className="p-3 text-sm space-y-1">
          {Number(o.discount_total) > 0 && (
            <div className="flex justify-between text-emerald-700">
              <span>Endirim</span>
              <span>−{azn(o.discount_total)}</span>
            </div>
          )}
          <div className="flex justify-between text-ink-soft">
            <span>Çatdırılma</span>
            <span>{Number(o.delivery_fee) > 0 ? azn(o.delivery_fee) : 'pulsuz'}</span>
          </div>
          <div className="flex justify-between font-extrabold text-ink">
            <span>Cəmi · {o.payment_method === 'card' ? 'kartla' : 'qapıda nağd'}</span>
            <span>{azn(o.total)}</span>
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-border p-4 text-sm">
        <p className="font-bold text-ink">Çatdırılma ünvanı</p>
        <p className="text-ink-soft">{o.address}</p>
        {o.store.phone && (
          <a href={`tel:${o.store.phone}`} className="mt-2 inline-flex items-center gap-1 text-brand-600 font-bold">
            <Phone size={14} /> Mağazaya zəng: {o.store.phone}
          </a>
        )}
      </div>

      {o.can_cancel && (
        <button type="button" disabled={busy} onClick={() => void cancel()} className="text-sm font-bold text-danger">
          Sifarişi ləğv et
        </button>
      )}

      {signing && (
        <SignModal
          orderId={o.id}
          onClose={() => setSigning(false)}
          onDone={() => {
            setSigning(false);
            message.success('Təşəkkürlər! Sifariş çatdırıldı.');
            void load();
          }}
        />
      )}
    </div>
  );
}

function SignModal({ orderId, onClose, onDone }: { orderId: string; onClose: () => void; onDone: () => void }) {
  const pad = useRef<SignaturePadHandle>(null);
  const [ink, setInk] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const png = pad.current?.toDataUrl();
    if (!png) {
      message.error('Barmağınızla imza atın');
      return;
    }
    setBusy(true);
    try {
      await storeRpc('store_order_confirm_delivery', { p_order_id: orderId, p_signature: png });
      onDone();
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-extrabold text-ink">Təhvil aldım</h3>
          <button type="button" onClick={onClose} className="p-1">
            <X size={18} />
          </button>
        </div>
        <p className="text-sm text-muted">Sifarişi tam və salamat təhvil aldığınızı imza ilə təsdiqləyin.</p>
        <SignaturePad ref={pad} height={200} onChange={setInk} />
        <div className="flex gap-2">
          <button type="button" className="px-4 py-2.5 rounded-xl bg-surface-alt font-bold" onClick={() => pad.current?.clear()}>
            Təmizlə
          </button>
          <button
            type="button"
            disabled={!ink || busy}
            onClick={() => void send()}
            className="flex-1 px-4 py-2.5 rounded-xl bg-emerald-600 text-white font-extrabold disabled:opacity-50"
          >
            {busy ? 'Göndərilir...' : 'Təsdiqlə'}
          </button>
        </div>
      </div>
    </div>
  );
}
