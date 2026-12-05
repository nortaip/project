import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { message } from 'antd';
import {
  ArrowLeft,
  Banknote,
  CreditCard,
  ImagePlus,
  LogOut,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  ShoppingBag,
  Store as StoreIcon,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Button, Card, EmptyState } from '../../components/ui';
import { OrderView, StatusBadge } from '../../components/store/OrderView';
import {
  azn,
  errMsg,
  fmtDate,
  Ledger,
  OrderDetail,
  OrderRow,
  OrderStatus,
  PanelStore,
  Product,
  storeRpc,
  uploadStoreImage,
} from '../../lib/store';

/**
 * Şirkət paneli — ellit.az/magaza-panel. Admin şirkəti yaradıb bu hesaba
 * giriş verir. Sifarişlər (qəbul → hazırlanır → hazırdır → kuryerə verildi),
 * məhsullar, balans (komissiya), ayarlar (çatdırılma haqqı, ödəniş üsulları).
 */

type Tab = 'orders' | 'products' | 'balance' | 'settings';

const inputCls =
  'w-full px-3.5 py-2.5 rounded-xl bg-surface-alt border-[1.5px] border-border outline-none text-[15px] text-ink focus:border-brand-600';

const ACTION_LABEL: Partial<Record<OrderStatus, string>> = {
  preparing: 'Qəbul et — hazırlanır',
  ready: 'Hazırdır',
  on_the_way: 'Kuryerə verdim',
  cancelled: 'Ləğv et',
};

const LEDGER_LABEL: Record<string, string> = {
  sale: 'Satış (kart)',
  commission: 'Komissiya',
  payout: 'Ellit ödənişi',
  adjustment: 'Düzəliş',
};

export default function StorePanel() {
  const navigate = useNavigate();
  const params = useParams();
  const sub = (params['*'] || '').split('/');
  const [stores, setStores] = useState<PanelStore[] | null>(null);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(sub[0] === 'mehsullar' ? 'products' : sub[0] === 'balans' ? 'balance' : sub[0] === 'ayarlar' ? 'settings' : 'orders');
  const [openOrderId, setOpenOrderId] = useState<string | null>(sub[0] === 'sifarisler' && sub[1] ? sub[1] : null);

  const loadStores = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      navigate('/login', { state: { from: '/magaza-panel' } });
      return;
    }
    try {
      const list = await storeRpc<PanelStore[]>('store_panel_me');
      setStores(list);
      setStoreId((cur) => cur || list[0]?.id || null);
    } catch (e) {
      message.error(errMsg(e));
      setStores([]);
    }
  }, [navigate]);

  useEffect(() => {
    void loadStores();
  }, [loadStores]);

  const store = useMemo(() => stores?.find((s) => s.id === storeId) || null, [stores, storeId]);

  if (stores === null) {
    return <div className="min-h-screen flex items-center justify-center text-muted">Yüklənir...</div>;
  }
  if (!store) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-surface-alt">
        <Card padding="lg" className="max-w-md text-center">
          <StoreIcon className="mx-auto text-brand-600" size={36} />
          <h1 className="text-xl font-extrabold text-ink mt-2">Mağaza paneli</h1>
          <p className="text-sm text-muted mt-1">
            Bu hesaba hələ mağaza paneli verilməyib. Şirkətinizin Ellit-də mağaza açması üçün Ellit ilə əlaqə saxlayın.
          </p>
          <Link to="/" className="inline-block mt-4 text-brand-600 font-bold">
            Ana səhifə
          </Link>
        </Card>
      </div>
    );
  }

  const tabs: { key: Tab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { key: 'orders', label: 'Sifarişlər', icon: <ShoppingBag size={16} />, badge: store.new_orders },
    { key: 'products', label: 'Məhsullar', icon: <Package size={16} /> },
    { key: 'balance', label: 'Balans', icon: <Wallet size={16} /> },
    { key: 'settings', label: 'Ayarlar', icon: <Settings size={16} /> },
  ];

  return (
    <div className="min-h-screen bg-surface-alt">
      <header className="bg-white border-b border-border sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          {store.logo_url ? (
            <img src={store.logo_url} alt="" className="w-10 h-10 rounded-xl object-cover" />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-700 font-extrabold flex items-center justify-center">
              {store.name.slice(0, 1)}
            </div>
          )}
          <div className="flex-1 min-w-0">
            {stores.length > 1 ? (
              <select className="font-extrabold text-ink bg-transparent" value={store.id} onChange={(e) => setStoreId(e.target.value)}>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : (
              <p className="font-extrabold text-ink truncate">{store.name}</p>
            )}
            <p className="text-xs text-muted">
              Mağaza paneli · komissiya {Number(store.commission_pct)}%{!store.is_active && ' · DEAKTİV'}
            </p>
          </div>
          <div className="text-right hidden sm:block">
            <p className="text-[11px] text-muted font-bold">Balans</p>
            <p className={`font-extrabold ${Number(store.balance) < 0 ? 'text-danger' : 'text-emerald-700'}`}>{azn(store.balance)}</p>
          </div>
          <button
            type="button"
            title="Çıxış"
            className="p-2 rounded-xl hover:bg-surface-alt text-muted"
            onClick={async () => {
              await supabase.auth.signOut();
              navigate('/login');
            }}
          >
            <LogOut size={18} />
          </button>
        </div>
        <nav className="max-w-6xl mx-auto px-4 flex gap-1 overflow-x-auto">
          {tabs.map((t) => (
            <button
              type="button"
              key={t.key}
              onClick={() => {
                setTab(t.key);
                setOpenOrderId(null);
              }}
              className={`flex items-center gap-1.5 px-3 py-2.5 text-sm font-bold border-b-2 whitespace-nowrap ${
                tab === t.key ? 'border-brand-600 text-brand-700' : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              {t.icon} {t.label}
              {!!t.badge && <span className="ml-1 px-1.5 rounded-full bg-danger text-white text-[11px]">{t.badge}</span>}
            </button>
          ))}
        </nav>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-5">
        {!store.is_active && (
          <div className="mb-4 rounded-xl bg-red-50 text-red-700 text-sm font-bold p-3">
            Mağaza hazırda deaktivdir — müştərilər məhsullarınızı görmür. Ellit ilə əlaqə saxlayın.
          </div>
        )}
        {tab === 'orders' && (
          <OrdersTab store={store} openId={openOrderId} setOpenId={setOpenOrderId} onChanged={loadStores} />
        )}
        {tab === 'products' && <ProductsTab store={store} />}
        {tab === 'balance' && <BalanceTab store={store} />}
        {tab === 'settings' && <SettingsTab store={store} onSaved={loadStores} />}
      </main>
    </div>
  );
}

// ── Sifarişlər ────────────────────────────────────────────────────
function OrdersTab({
  store,
  openId,
  setOpenId,
  onChanged,
}: {
  store: PanelStore;
  openId: string | null;
  setOpenId: (id: string | null) => void;
  onChanged: () => void;
}) {
  const [filter, setFilter] = useState<'new' | 'active' | 'done' | ''>('');
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const lastNew = useRef<number>(store.new_orders);

  const load = useCallback(async () => {
    try {
      setOrders(await storeRpc<OrderRow[]>('store_panel_orders', { p_store_id: store.id, p_status: filter || null }));
    } catch (e) {
      message.error(errMsg(e));
    }
  }, [store.id, filter]);

  useEffect(() => {
    void load();
    const t = setInterval(() => {
      void load();
      onChanged();
    }, 20000);
    return () => clearInterval(t);
  }, [load, onChanged]);

  useEffect(() => {
    if (store.new_orders > lastNew.current) message.info('Yeni sifariş gəldi!');
    lastNew.current = store.new_orders;
  }, [store.new_orders]);

  useEffect(() => {
    if (!openId) {
      setOrder(null);
      return;
    }
    storeRpc<OrderDetail>('store_panel_order', { p_order_id: openId })
      .then(setOrder)
      .catch((e) => {
        message.error(errMsg(e));
        setOpenId(null);
      });
  }, [openId, setOpenId]);

  const act = async (status: OrderStatus) => {
    if (!order) return;
    let reason: string | null = null;
    if (status === 'cancelled') {
      reason = window.prompt('Ləğv səbəbi (müştəriyə göstəriləcək):');
      if (!reason || reason.trim().length < 3) return;
    }
    setBusy(true);
    try {
      setOrder(await storeRpc<OrderDetail>('store_panel_set_status', { p_order_id: order.id, p_status: status, p_reason: reason }));
      message.success('Status yeniləndi — müştəriyə bildiriş getdi');
      void load();
      onChanged();
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  if (order) {
    return (
      <div className="max-w-2xl">
        <button type="button" onClick={() => setOpenId(null)} className="flex items-center gap-1 text-sm font-bold text-brand-600 mb-3">
          <ArrowLeft size={16} /> Sifarişlər
        </button>
        <Card padding="lg">
          <h2 className="text-xl font-extrabold text-ink mb-3">Sifariş #{order.order_no}</h2>
          <OrderView o={order} />
          {order.status === 'on_the_way' && (
            <p className="mt-4 text-sm rounded-xl bg-cyan-50 text-cyan-800 p-3">
              Kuryer sifarişi təhvil verəndə müştəri Ellit tətbiqində «Təhvil aldım» basıb imza atır — sifariş avtomatik
              «Çatdırıldı» olur.
            </p>
          )}
          {(order.next_statuses?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-2 mt-4">
              {order.next_statuses!
                .filter((s) => s !== 'cancelled')
                .map((s) => (
                  <Button key={s} disabled={busy} onClick={() => void act(s)}>
                    {ACTION_LABEL[s] || s}
                  </Button>
                ))}
              {order.next_statuses!.includes('cancelled') && (
                <Button variant="danger" disabled={busy} onClick={() => void act('cancelled')}>
                  Ləğv et
                </Button>
              )}
            </div>
          )}
        </Card>
      </div>
    );
  }

  const chip = (on: boolean) =>
    `px-3 py-1.5 rounded-xl text-sm font-bold border ${on ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-ink-soft border-border'}`;

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <button type="button" className={chip(filter === '')} onClick={() => setFilter('')}>
          Hamısı
        </button>
        <button type="button" className={chip(filter === 'new')} onClick={() => setFilter('new')}>
          Yeni {store.new_orders ? `(${store.new_orders})` : ''}
        </button>
        <button type="button" className={chip(filter === 'active')} onClick={() => setFilter('active')}>
          Aktiv
        </button>
        <button type="button" className={chip(filter === 'done')} onClick={() => setFilter('done')}>
          Bitmiş
        </button>
        <button type="button" className="ml-auto text-sm font-bold text-brand-600 flex items-center gap-1" onClick={() => void load()}>
          <RefreshCw size={14} /> Yenilə
        </button>
      </div>
      {orders.length === 0 ? (
        <EmptyState icon={<ShoppingBag size={28} />} title="Sifariş yoxdur" description="Yeni sifarişlər burada görünəcək." />
      ) : (
        <div className="space-y-2">
          {orders.map((o) => (
            <button
              type="button"
              key={o.id}
              onClick={() => setOpenId(o.id)}
              className={`w-full text-left rounded-2xl bg-white border p-3 hover:border-brand-300 ${o.status === 'new' ? 'border-blue-300 ring-2 ring-blue-100' : 'border-border'}`}
            >
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-ink">#{o.order_no}</span>
                <StatusBadge s={o.status} />
                <span className="text-xs text-muted flex items-center gap-1">
                  {o.payment_method === 'card' ? <CreditCard size={12} /> : <Banknote size={12} />}
                  {o.payment_method === 'card' ? 'Kart (ödənilib)' : 'Qapıda nağd'}
                </span>
                <span className="ml-auto font-extrabold text-ink">{azn(o.total)}</span>
              </div>
              <p className="text-sm text-ink-soft mt-1 truncate">
                {o.item_count} məhsul · {o.contact_name || 'Müştəri'} · {o.address}
              </p>
              <p className="text-xs text-muted">{fmtDate(o.created_at)}</p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Məhsullar ─────────────────────────────────────────────────────
function ProductsTab({ store }: { store: PanelStore }) {
  const [items, setItems] = useState<Product[]>([]);
  const [editing, setEditing] = useState<Partial<Product> | null>(null);
  const [q, setQ] = useState('');

  const load = useCallback(async () => {
    try {
      setItems(await storeRpc<Product[]>('store_panel_products', { p_store_id: store.id }));
    } catch (e) {
      message.error(errMsg(e));
    }
  }, [store.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const categories = useMemo(
    () => Array.from(new Set(items.map((p) => p.category).filter(Boolean) as string[])).sort(),
    [items],
  );
  const shown = items.filter((p) => !q || p.title.toLowerCase().includes(q.toLowerCase()));

  const toggle = async (p: Product) => {
    try {
      await storeRpc('store_panel_product_save', { p_store_id: store.id, p_product: { ...p, is_active: !p.is_active } });
      void load();
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <input className={`${inputCls} max-w-xs`} placeholder="Axtar..." value={q} onChange={(e) => setQ(e.target.value)} />
        <Button className="ml-auto" onClick={() => setEditing({ is_active: true, discount_pct: 0, images: [] })} leftIcon={<Plus size={16} />}>
          Yeni məhsul
        </Button>
      </div>
      {items.length === 0 ? (
        <EmptyState
          icon={<Package size={28} />}
          title="Hələ məhsul yoxdur"
          description="Məhsul əlavə edin — qiymət, endirim və stok yazın, şəkil yükləyin."
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {shown.map((p) => (
            <Card key={p.id} padding="none" className={`overflow-hidden ${p.is_active ? '' : 'opacity-60'}`}>
              <div className="aspect-[4/3] bg-surface-alt">
                {p.images?.[0] ? (
                  <img src={p.images[0]} alt="" className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-muted">
                    <Package size={32} />
                  </div>
                )}
              </div>
              <div className="p-3">
                <p className="font-extrabold text-ink truncate">{p.title}</p>
                <p className="text-xs text-muted">{p.category || 'Kateqoriyasız'}</p>
                <div className="flex items-baseline gap-2 mt-1">
                  <span className="font-extrabold text-ink">{azn(p.final_price)}</span>
                  {Number(p.discount_pct) > 0 && (
                    <>
                      <span className="text-xs text-muted line-through">{azn(p.price)}</span>
                      <span className="text-xs font-bold text-danger">−{Number(p.discount_pct)}%</span>
                    </>
                  )}
                </div>
                <p className="text-xs text-muted mt-1">
                  Stok: {p.stock == null ? 'limitsiz' : p.stock} · Satılıb: {p.sold ?? 0}
                </p>
                <div className="flex gap-2 mt-2">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(p)} leftIcon={<Pencil size={14} />}>
                    Redaktə
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void toggle(p)}>
                    {p.is_active ? 'Gizlət' : 'Satışa çıxar'}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && (
        <ProductForm
          store={store}
          initial={editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function ProductForm({
  store,
  initial,
  categories,
  onClose,
  onSaved,
}: {
  store: PanelStore;
  initial: Partial<Product>;
  categories: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [f, setF] = useState({
    title: initial.title ?? '',
    category: initial.category ?? '',
    description: initial.description ?? '',
    price: initial.price != null ? String(initial.price) : '',
    discount_pct: String(initial.discount_pct ?? 0),
    stock: initial.stock == null ? '' : String(initial.stock),
    is_active: initial.is_active ?? true,
    images: initial.images ?? [],
  });
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const price = Number(f.price.replace(',', '.')) || 0;
  const disc = Number(f.discount_pct.replace(',', '.')) || 0;
  const final = Math.round(price * (100 - disc)) / 100;

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const urls: string[] = [];
      for (const file of Array.from(files).slice(0, 8 - f.images.length)) {
        if (file.size > 5 * 1024 * 1024) {
          message.error(`${file.name}: 5 MB-dan böyükdür`);
          continue;
        }
        urls.push(await uploadStoreImage(store.id, file));
      }
      set({ images: [...f.images, ...urls] });
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await storeRpc('store_panel_product_save', {
        p_store_id: store.id,
        p_product: {
          ...(initial.id ? { id: initial.id } : {}),
          title: f.title,
          category: f.category,
          description: f.description,
          price: f.price.replace(',', '.'),
          discount_pct: f.discount_pct.replace(',', '.') || 0,
          stock: f.stock === '' ? null : f.stock,
          is_active: f.is_active,
          images: f.images,
        },
      });
      message.success('Yadda saxlanıldı');
      onSaved();
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!initial.id || !window.confirm('Məhsul silinsin? Köhnə sifarişlərdə adı qalacaq.')) return;
    try {
      await storeRpc('store_panel_product_delete', { p_product_id: initial.id });
      onSaved();
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <Card variant="elevated" padding="lg" className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-b-none sm:rounded-b-3xl">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-lg font-extrabold text-ink">{initial.id ? 'Məhsulu redaktə et' : 'Yeni məhsul'}</h3>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-surface-alt">
            <X size={18} />
          </button>
        </div>
        <div className="space-y-3">
          <div>
            <p className="text-xs font-bold text-ink-soft mb-1">Şəkillər (ən çox 8)</p>
            <div className="flex flex-wrap gap-2">
              {f.images.map((u, i) => (
                <div key={u} className="relative w-20 h-20 rounded-xl overflow-hidden bg-surface-alt">
                  <img src={u} alt="" className="w-full h-full object-cover" />
                  <button
                    type="button"
                    className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-0.5"
                    onClick={() => set({ images: f.images.filter((_, j) => j !== i) })}
                  >
                    <X size={12} />
                  </button>
                  {i === 0 && <span className="absolute bottom-0 inset-x-0 text-[10px] text-center bg-black/50 text-white">Əsas</span>}
                </div>
              ))}
              {f.images.length < 8 && (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="w-20 h-20 rounded-xl border-2 border-dashed border-border flex flex-col items-center justify-center text-muted text-[11px] font-bold"
                  disabled={uploading}
                >
                  <ImagePlus size={20} />
                  {uploading ? 'Yüklənir' : 'Əlavə et'}
                </button>
              )}
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => void upload(e.target.files)} />
            </div>
          </div>
          <label className="block">
            <span className="block text-xs font-bold text-ink-soft mb-1">Adı *</span>
            <input className={inputCls} value={f.title} onChange={(e) => set({ title: e.target.value })} />
          </label>
          <label className="block">
            <span className="block text-xs font-bold text-ink-soft mb-1">Kateqoriya</span>
            <input className={inputCls} list="store-cats" value={f.category} onChange={(e) => set({ category: e.target.value })} placeholder="Məs.: Aksesuar" />
            <datalist id="store-cats">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <div className="grid grid-cols-3 gap-2">
            <label className="block">
              <span className="block text-xs font-bold text-ink-soft mb-1">Qiymət (₼) *</span>
              <input className={inputCls} inputMode="decimal" value={f.price} onChange={(e) => set({ price: e.target.value })} />
            </label>
            <label className="block">
              <span className="block text-xs font-bold text-ink-soft mb-1">Endirim (%)</span>
              <input className={inputCls} inputMode="decimal" value={f.discount_pct} onChange={(e) => set({ discount_pct: e.target.value })} />
            </label>
            <label className="block">
              <span className="block text-xs font-bold text-ink-soft mb-1">Stok</span>
              <input className={inputCls} inputMode="numeric" placeholder="limitsiz" value={f.stock} onChange={(e) => set({ stock: e.target.value.replace(/\D/g, '') })} />
            </label>
          </div>
          {price > 0 && (
            <p className="text-sm text-ink-soft">
              Müştəri ödəyəcək: <b className="text-ink">{azn(final)}</b>
              {disc > 0 && <span className="text-muted"> (əvvəl {azn(price)})</span>} · Ellit komissiyası ~{azn((final * Number(store.commission_pct)) / 100)}
            </p>
          )}
          <label className="block">
            <span className="block text-xs font-bold text-ink-soft mb-1">Təsvir</span>
            <textarea className={inputCls} rows={4} value={f.description} onChange={(e) => set({ description: e.target.value })} />
          </label>
          <label className="flex items-center justify-between py-1">
            <span className="text-sm font-bold text-ink-soft">Satışdadır (müştərilər görür)</span>
            <input type="checkbox" className="w-5 h-5 accent-brand-600" checked={f.is_active} onChange={(e) => set({ is_active: e.target.checked })} />
          </label>
          <div className="flex gap-2 pt-1">
            {initial.id && (
              <Button variant="ghost" onClick={() => void remove()} leftIcon={<Trash2 size={16} />}>
                Sil
              </Button>
            )}
            <Button className="ml-auto" disabled={busy || uploading || f.title.trim().length < 2 || price <= 0} onClick={() => void save()}>
              {busy ? 'Saxlanılır...' : 'Yadda saxla'}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

// ── Balans ────────────────────────────────────────────────────────
function BalanceTab({ store }: { store: PanelStore }) {
  const [l, setL] = useState<Ledger | null>(null);
  useEffect(() => {
    storeRpc<Ledger>('store_panel_ledger', { p_store_id: store.id })
      .then(setL)
      .catch((e) => message.error(errMsg(e)));
  }, [store.id]);
  if (!l) return <p className="text-muted text-sm">Yüklənir...</p>;
  const neg = Number(l.balance) < 0;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card padding="md">
          <p className="text-xs font-bold text-muted">Balans</p>
          <p className={`text-2xl font-extrabold ${neg ? 'text-danger' : 'text-emerald-700'}`}>{azn(l.balance)}</p>
          <p className="text-[11px] text-muted">{neg ? 'Ellit-ə komissiya borcunuz' : 'Ellit sizə ödəyəcək'}</p>
        </Card>
        <Card padding="md">
          <p className="text-xs font-bold text-muted">Çatdırılmış sifariş</p>
          <p className="text-2xl font-extrabold text-ink">{l.stats.delivered_count}</p>
        </Card>
        <Card padding="md">
          <p className="text-xs font-bold text-muted">Satış</p>
          <p className="text-xl font-extrabold text-ink">{azn(l.stats.delivered_total)}</p>
          <p className="text-[11px] text-muted">
            kart {azn(l.stats.card_total)} · nağd {azn(l.stats.cash_total)}
          </p>
        </Card>
        <Card padding="md">
          <p className="text-xs font-bold text-muted">Komissiya ({Number(store.commission_pct)}%)</p>
          <p className="text-xl font-extrabold text-ink">{azn(l.stats.commission_total)}</p>
        </Card>
      </div>
      <p className="text-sm text-muted">
        Kartla ödənən sifarişin pulu Ellit-ə gəlir — çatdırılanda balansınıza (məbləğ − komissiya) yazılır. Qapıda nağd
        ödənişdə pulu kuryeriniz alır — komissiya balansınızdan çıxılır. Hesablaşmanı Ellit admini aparır.
      </p>
      <Card padding="none">
        <div className="divide-y divide-border">
          {l.entries.length === 0 && <p className="p-4 text-sm text-muted">Hələ əməliyyat yoxdur</p>}
          {l.entries.map((e) => (
            <div key={e.id} className="px-4 py-2.5 flex items-center gap-3 text-sm">
              <span className="font-bold text-ink w-28">{LEDGER_LABEL[e.type] || e.type}</span>
              <span className="flex-1 text-muted truncate">{e.note}</span>
              <span className="text-xs text-muted hidden sm:inline">{fmtDate(e.created_at)}</span>
              <span className={`font-extrabold w-24 text-right ${Number(e.amount) < 0 ? 'text-danger' : 'text-emerald-700'}`}>
                {Number(e.amount) > 0 ? '+' : ''}
                {azn(e.amount)}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

// ── Ayarlar ───────────────────────────────────────────────────────
function SettingsTab({ store, onSaved }: { store: PanelStore; onSaved: () => void }) {
  const [f, setF] = useState({
    description: store.description ?? '',
    phone: store.phone ?? '',
    address: store.address ?? '',
    delivery_fee: String(store.delivery_fee ?? 0),
    cash_enabled: store.cash_enabled,
    card_enabled: store.card_enabled,
    logo_url: store.logo_url ?? '',
  });
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  const save = async () => {
    setBusy(true);
    try {
      await storeRpc('store_panel_update', {
        p_store_id: store.id,
        p_patch: { ...f, delivery_fee: f.delivery_fee.replace(',', '.') || '0' },
      });
      message.success('Yadda saxlanıldı');
      onSaved();
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card padding="lg" className="max-w-xl space-y-3">
      <div className="flex items-center gap-3">
        {f.logo_url ? (
          <img src={f.logo_url} alt="" className="w-16 h-16 rounded-2xl object-cover" />
        ) : (
          <div className="w-16 h-16 rounded-2xl bg-surface-alt flex items-center justify-center text-muted">
            <StoreIcon size={24} />
          </div>
        )}
        <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()} leftIcon={<ImagePlus size={14} />}>
          Loqo yüklə
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          onChange={async (e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              set({ logo_url: await uploadStoreImage(store.id, file) });
            } catch (err) {
              message.error(errMsg(err));
            }
          }}
        />
      </div>
      <label className="block">
        <span className="block text-xs font-bold text-ink-soft mb-1">Haqqında</span>
        <textarea className={inputCls} rows={3} value={f.description} onChange={(e) => set({ description: e.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="block text-xs font-bold text-ink-soft mb-1">Telefon</span>
          <input className={inputCls} value={f.phone} onChange={(e) => set({ phone: e.target.value })} />
        </label>
        <label className="block">
          <span className="block text-xs font-bold text-ink-soft mb-1">Çatdırılma haqqı (₼)</span>
          <input className={inputCls} inputMode="decimal" value={f.delivery_fee} onChange={(e) => set({ delivery_fee: e.target.value })} />
        </label>
      </div>
      <label className="block">
        <span className="block text-xs font-bold text-ink-soft mb-1">Ünvan</span>
        <input className={inputCls} value={f.address} onChange={(e) => set({ address: e.target.value })} />
      </label>
      <div className="rounded-xl bg-surface-alt px-3">
        <label className="flex items-center justify-between py-2">
          <span className="text-sm font-bold text-ink-soft">Kartla ödəniş qəbul edirəm</span>
          <input type="checkbox" className="w-5 h-5 accent-brand-600" checked={f.card_enabled} onChange={(e) => set({ card_enabled: e.target.checked })} />
        </label>
        <label className="flex items-center justify-between py-2">
          <span className="text-sm font-bold text-ink-soft">Qapıda nağd ödəniş qəbul edirəm</span>
          <input type="checkbox" className="w-5 h-5 accent-brand-600" checked={f.cash_enabled} onChange={(e) => set({ cash_enabled: e.target.checked })} />
        </label>
      </div>
      <p className="text-xs text-muted">Komissiya faizini ({Number(store.commission_pct)}%) Ellit admini təyin edir.</p>
      <Button onClick={() => void save()} disabled={busy}>
        {busy ? 'Saxlanılır...' : 'Yadda saxla'}
      </Button>
    </Card>
  );
}
