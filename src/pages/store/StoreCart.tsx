import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { message } from 'antd';
import { Banknote, ChevronLeft, CreditCard, Minus, Package, Plus, ShoppingCart, Trash2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import LocationPicker from '../../components/store/LocationPicker';
import {
  azn,
  CartLine,
  clearCart,
  errMsg,
  onCartChange,
  readCart,
  setCartQty,
  storeRpc,
  StoreSummary,
} from '../../lib/store';

interface CheckoutResult {
  order_id: string;
  order_no: number;
  total: number;
  needs_payment: boolean;
}

/** Kart ödənişi: Epoint səhifəsinə yönləndir (qayıdanda sifarişin səhifəsi) */
export async function payStoreOrder(orderId: string): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke('create-payment-session', {
    body: {
      purpose: 'store_order',
      store_order_id: orderId,
      channel: 'web',
      return_url: `${window.location.origin}/magaza/sifaris/${orderId}`,
    },
  });
  if (error) throw new Error(error.message);
  const url = (data as { redirect_url?: string | null; message?: string })?.redirect_url;
  if (!url) {
    message.warning((data as { message?: string })?.message || 'Ödəniş sistemi hazırda əlçatan deyil');
    return false;
  }
  window.location.href = url;
  return true;
}

export default function StoreCart() {
  const navigate = useNavigate();
  const [lines, setLines] = useState<CartLine[]>(readCart());
  const [store, setStore] = useState<StoreSummary | null>(null);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [method, setMethod] = useState<'card' | 'cash'>('card');
  const [busy, setBusy] = useState(false);

  useEffect(() => onCartChange(() => setLines(readCart())), []);

  const storeId = lines[0]?.store_id;
  useEffect(() => {
    if (!storeId) return;
    storeRpc<StoreSummary>('store_info', { p_store_id: storeId })
      .then((s) => {
        setStore(s);
        setMethod(s.card_enabled ? 'card' : 'cash');
      })
      .catch(() => setStore(null));
  }, [storeId]);

  useEffect(() => {
    void (async () => {
      const { data } = await supabase.auth.getUser();
      const uid = data.user?.id;
      if (!uid) return;
      const { data: p } = await supabase.from('profiles').select('phone_number, address').eq('id', uid).maybeSingle();
      const row = p as { phone_number?: string | null; address?: string | null } | null;
      if (row?.phone_number) setPhone(row.phone_number);
      if (row?.address) setAddress((a) => a || row.address || '');
    })();
  }, []);

  const itemsTotal = useMemo(() => lines.reduce((s, l) => s + l.unit_price * l.quantity, 0), [lines]);
  const fee = Number(store?.delivery_fee ?? 0);
  const total = Math.round((itemsTotal + fee) * 100) / 100;

  const submit = async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      navigate('/login', { state: { from: '/magaza/sebet' } });
      return;
    }
    if (address.trim().length < 5) {
      message.error('Çatdırılma ünvanını yazın (küçə, bina, mənzil)');
      return;
    }
    setBusy(true);
    try {
      const r = await storeRpc<CheckoutResult>('store_checkout', {
        p_store_id: storeId,
        p_items: lines.map((l) => ({ product_id: l.product_id, quantity: l.quantity })),
        p_payment_method: method,
        p_address: address.trim(),
        p_latitude: pos?.lat ?? null,
        p_longitude: pos?.lng ?? null,
        p_contact_phone: phone.trim() || null,
        p_note: note.trim() || null,
      });
      clearCart();
      if (r.needs_payment) {
        const redirected = await payStoreOrder(r.order_id).catch((e) => {
          message.error(errMsg(e));
          return false;
        });
        if (redirected) return;
      } else {
        message.success(`Sifariş #${r.order_no} göndərildi`);
      }
      navigate(`/magaza/sifaris/${r.order_id}`);
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  if (lines.length === 0) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center">
        <ShoppingCart size={40} className="mx-auto text-muted mb-2" />
        <h1 className="text-xl font-extrabold text-ink">Səbət boşdur</h1>
        <Link to="/magaza" className="inline-block mt-3 text-brand-600 font-bold">
          Mağazaya qayıt
        </Link>
      </div>
    );
  }

  const inputCls = 'w-full px-4 py-3 rounded-2xl bg-surface-alt border-[1.5px] border-border outline-none focus:border-brand-600';
  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      <Link to={`/magaza/m/${storeId}`} className="flex items-center gap-1 text-sm font-bold text-brand-600 mb-3">
        <ChevronLeft size={16} /> {lines[0].store_name || 'Mağaza'}
      </Link>
      <h1 className="text-2xl font-extrabold text-ink mb-4">Səbət</h1>
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-5">
        <div className="space-y-4">
          <div className="rounded-2xl bg-white border border-border divide-y divide-border">
            {lines.map((l) => (
              <div key={l.product_id} className="flex gap-3 p-3">
                {l.image ? <img src={l.image} alt="" className="w-16 h-16 rounded-xl object-cover shrink-0" /> : (
                  <div className="w-16 h-16 rounded-xl bg-surface-alt flex items-center justify-center text-muted shrink-0"><Package size={20} /></div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-ink line-clamp-2">{l.title}</p>
                  <p className="text-sm text-muted">{azn(l.unit_price)}</p>
                  <div className="flex items-center justify-between mt-2">
                <div className="flex items-center gap-1 bg-surface-alt rounded-xl p-1">
                  <button type="button" className="w-8 h-8 rounded-lg bg-white flex items-center justify-center" onClick={() => setCartQty(l.product_id, l.quantity - 1)}>
                    {l.quantity === 1 ? <Trash2 size={14} /> : <Minus size={14} />}
                  </button>
                  <span className="w-7 text-center font-extrabold">{l.quantity}</span>
                  <button type="button" className="w-8 h-8 rounded-lg bg-white flex items-center justify-center" onClick={() => setCartQty(l.product_id, l.quantity + 1)}>
                    <Plus size={14} />
                  </button>
                </div>
                <span className="font-extrabold text-ink">{azn(l.unit_price * l.quantity)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-2xl bg-white border border-border p-4 space-y-3">
            <h2 className="font-extrabold text-ink">Çatdırılma ünvanı</h2>
            <p className="text-xs text-muted">Xəritəni sürüşdürüb pini evinizin üstünə gətirin və ya «Olduğum yer» basın.</p>
            <LocationPicker value={pos} onChange={setPos} />
            <input className={inputCls} placeholder="Ünvan: küçə, bina, mənzil, mərtəbə *" value={address} onChange={(e) => setAddress(e.target.value)} />
            <input className={inputCls} placeholder="Əlaqə telefonu *" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <textarea className={inputCls} rows={2} placeholder="Kuryer üçün qeyd (istəyə bağlı)" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
        </div>

        <div className="space-y-4">
          <div className="rounded-2xl bg-white border border-border p-4 space-y-2">
            <h2 className="font-extrabold text-ink mb-1">Ödəniş üsulu</h2>
            {store?.card_enabled && (
              <MethodOption on={method === 'card'} onClick={() => setMethod('card')} icon={<CreditCard size={18} />} title="Kartla onlayn" sub="Ödəniş təhlükəsiz bank səhifəsində" />
            )}
            {store?.cash_enabled && (
              <MethodOption on={method === 'cash'} onClick={() => setMethod('cash')} icon={<Banknote size={18} />} title="Qapıda nağd" sub="Kuryerə təhvil alanda ödəyin" />
            )}
          </div>
          <div className="rounded-2xl bg-white border border-border p-4 space-y-1.5 text-sm">
            <div className="flex justify-between text-ink-soft"><span>Məhsullar</span><span>{azn(itemsTotal)}</span></div>
            <div className="flex justify-between text-ink-soft"><span>Çatdırılma</span><span>{fee > 0 ? azn(fee) : 'pulsuz'}</span></div>
            <div className="flex justify-between font-extrabold text-ink text-lg pt-1"><span>Cəmi</span><span>{azn(total)}</span></div>
            <button
              type="button"
              disabled={busy || !store}
              onClick={() => void submit()}
              className="w-full mt-3 bg-brand-600 text-white rounded-2xl py-3.5 font-extrabold disabled:opacity-50"
            >
              {busy ? 'Göndərilir...' : method === 'card' ? `Ödə — ${azn(total)}` : `Sifariş ver — ${azn(total)}`}
            </button>
            <p className="text-xs text-muted text-center">Sifarişi təhvil alanda tətbiqdə imza ilə təsdiqləyəcəksiniz.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function MethodOption({ on, onClick, icon, title, sub }: { on: boolean; onClick: () => void; icon: React.ReactNode; title: string; sub: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full text-left rounded-xl border-2 p-3 flex items-center gap-3 ${on ? 'border-brand-600 bg-brand-50' : 'border-border'}`}
    >
      <span className={on ? 'text-brand-700' : 'text-muted'}>{icon}</span>
      <span className="flex-1">
        <span className="block font-bold text-ink">{title}</span>
        <span className="block text-xs text-muted">{sub}</span>
      </span>
      <span className={`w-4 h-4 rounded-full border-2 ${on ? 'border-brand-600 bg-brand-600' : 'border-border'}`} />
    </button>
  );
}
