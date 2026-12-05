import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { message } from 'antd';
import { ChevronLeft, ChevronRight, Minus, Package, Plus, Search, ShoppingCart, Store as StoreIcon, Truck, X } from 'lucide-react';
import { SEO } from '../../components/SEO';
import {
  addToCart,
  azn,
  cartCount,
  errMsg,
  onCartChange,
  Product,
  readCart,
  storeRpc,
  StoreSummary,
} from '../../lib/store';

/** Mağaza — bütün şirkətlərin məhsulları (/magaza) və ya bir şirkət (/magaza/m/:storeId). */
export default function StoreHome() {
  const { storeId } = useParams();
  const navigate = useNavigate();
  const [stores, setStores] = useState<StoreSummary[]>([]);
  const [info, setInfo] = useState<StoreSummary | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<Product | null>(null);
  const [count, setCount] = useState(cartCount());

  useEffect(() => onCartChange(() => setCount(cartCount())), []);

  useEffect(() => {
    storeRpc<StoreSummary[]>('store_list').then(setStores).catch(() => setStores([]));
  }, []);

  useEffect(() => {
    setCategory('');
    if (!storeId) {
      setInfo(null);
      return;
    }
    storeRpc<StoreSummary>('store_info', { p_store_id: storeId })
      .then(setInfo)
      .catch((e) => {
        message.error(errMsg(e));
        navigate('/magaza');
      });
  }, [storeId, navigate]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setProducts(
        await storeRpc<Product[]>('store_products', {
          p_store_id: storeId || null,
          p_search: q.trim() || null,
          p_category: category || null,
          p_limit: 120,
        }),
      );
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [storeId, q, category]);

  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, q]);

  const add = (p: Product, qty = 1) => {
    if (!addToCart(p, qty)) {
      const other = readCart()[0]?.store_name || 'başqa mağaza';
      if (!window.confirm(`Səbətdə «${other}» mağazasının məhsulları var. Bir sifariş — bir mağaza. Səbət təmizlənib bu məhsul əlavə olunsun?`)) return;
      addToCart(p, qty, true);
    }
    message.success('Səbətə əlavə olundu');
  };

  const title = info ? info.name : 'Mağaza';
  const visibleStores = useMemo(() => stores.filter((s) => (s.product_count ?? 0) > 0), [stores]);

  return (
    <div className="max-w-6xl mx-auto px-4 py-6">
      <SEO title={`${title} — Ellit`} description="Ellit mağazası: məhsullar ünvanınıza çatdırılır, kartla və ya qapıda ödəyin." />
      <div className="flex items-center gap-3 mb-4">
        {info && (
          <Link to="/magaza" className="p-2 rounded-xl hover:bg-surface-alt" aria-label="Geri">
            <ChevronLeft size={20} />
          </Link>
        )}
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-extrabold text-ink truncate">{title}</h1>
          {info ? (
            <p className="text-sm text-muted flex flex-wrap items-center gap-x-3">
              <span className="flex items-center gap-1">
                <Truck size={14} /> Çatdırılma {Number(info.delivery_fee) > 0 ? azn(info.delivery_fee) : 'pulsuz'}
              </span>
              <span>{[info.card_enabled && 'Kartla', info.cash_enabled && 'qapıda nağd'].filter(Boolean).join(' və ya ')} ödəniş</span>
            </p>
          ) : (
            <p className="text-sm text-muted">Məhsullar ünvanınıza çatdırılır — kartla və ya qapıda ödəyin</p>
          )}
        </div>
        <Link to="/magaza/sifarislerim" className="text-sm font-bold text-brand-600 hidden sm:inline">
          Sifarişlərim
        </Link>
      </div>

      {info?.description && <p className="text-sm text-ink-soft mb-4">{info.description}</p>}

      <div className="relative mb-4">
        <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input
          className="w-full pl-10 pr-4 py-3 rounded-2xl bg-surface-alt border-[1.5px] border-border outline-none focus:border-brand-600"
          placeholder="Məhsul axtar..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      {!info && visibleStores.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-2 mb-3">
          {visibleStores.map((s) => (
            <Link
              key={s.id}
              to={`/magaza/m/${s.id}`}
              className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-white border border-border hover:border-brand-300 whitespace-nowrap"
            >
              {s.logo_url ? (
                <img src={s.logo_url} alt="" className="w-7 h-7 rounded-lg object-cover" />
              ) : (
                <StoreIcon size={18} className="text-brand-600" />
              )}
              <span className="text-sm font-bold text-ink">{s.name}</span>
            </Link>
          ))}
        </div>
      )}

      {info && (info.categories?.length ?? 0) > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-2 mb-3">
          {['', ...(info.categories || [])].map((c) => (
            <button
              type="button"
              key={c || 'all'}
              onClick={() => setCategory(c)}
              className={`px-3 py-1.5 rounded-xl text-sm font-bold border whitespace-nowrap ${
                category === c ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-ink-soft border-border'
              }`}
            >
              {c || 'Hamısı'}
            </button>
          ))}
        </div>
      )}

      {loading && products.length === 0 ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="rounded-2xl bg-surface-alt aspect-[3/4] animate-pulse" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="text-center py-16 text-muted">
          <Package size={36} className="mx-auto mb-2" />
          <p className="font-bold">Məhsul tapılmadı</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {products.map((p) => (
            <div key={p.id} className="rounded-2xl bg-white border border-border overflow-hidden flex flex-col">
              <button type="button" className="aspect-square bg-surface-alt relative" onClick={() => setOpen(p)}>
                {p.images?.[0] ? (
                  <img src={p.images[0]} alt={p.title} loading="lazy" className="w-full h-full object-cover" />
                ) : (
                  <Package size={32} className="absolute inset-0 m-auto text-muted" />
                )}
                {Number(p.discount_pct) > 0 && (
                  <span className="absolute top-2 left-2 bg-danger text-white text-xs font-extrabold px-2 py-0.5 rounded-lg">
                    −{Number(p.discount_pct)}%
                  </span>
                )}
                {!p.in_stock && (
                  <span className="absolute inset-0 bg-white/70 flex items-center justify-center font-extrabold text-ink">Stokda yoxdur</span>
                )}
              </button>
              <div className="p-3 flex flex-col flex-1">
                <button type="button" onClick={() => setOpen(p)} className="text-left text-sm font-bold text-ink line-clamp-2">
                  {p.title}
                </button>
                {!storeId && <p className="text-xs text-muted truncate">{p.store_name}</p>}
                <div className="mt-auto pt-2 flex items-center gap-2">
                  <div className="flex-1">
                    <p className="font-extrabold text-ink">{azn(p.final_price)}</p>
                    {Number(p.discount_pct) > 0 && <p className="text-xs text-muted line-through">{azn(p.price)}</p>}
                  </div>
                  <button
                    type="button"
                    disabled={!p.in_stock}
                    onClick={() => add(p)}
                    className="w-9 h-9 rounded-xl bg-brand-600 text-white flex items-center justify-center disabled:opacity-40"
                    aria-label="Səbətə at"
                  >
                    <Plus size={18} />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {count > 0 && (
        <Link
          to="/magaza/sebet"
          className="fixed bottom-5 right-5 z-40 bg-brand-600 text-white rounded-2xl shadow-lg px-5 py-3 font-extrabold flex items-center gap-2"
        >
          <ShoppingCart size={18} /> Səbət ({count})
        </Link>
      )}

      {open && <ProductModal p={open} onClose={() => setOpen(null)} onAdd={(qty) => { add(open, qty); setOpen(null); }} />}
    </div>
  );
}

function ProductModal({ p, onClose, onAdd }: { p: Product; onClose: () => void; onAdd: (qty: number) => void }) {
  const [i, setI] = useState(0);
  const [qty, setQty] = useState(1);
  const imgs = p.images?.length ? p.images : [];
  const max = p.stock == null ? 99 : Math.min(99, p.stock);
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl max-h-[92vh] overflow-y-auto">
        <div className="relative aspect-square bg-surface-alt">
          {imgs.length ? (
            <img src={imgs[i]} alt={p.title} className="w-full h-full object-contain" />
          ) : (
            <Package size={48} className="absolute inset-0 m-auto text-muted" />
          )}
          <button type="button" onClick={onClose} className="absolute top-3 right-3 bg-white/90 rounded-full p-2">
            <X size={18} />
          </button>
          {imgs.length > 1 && (
            <>
              <button type="button" className="absolute left-2 top-1/2 bg-white/90 rounded-full p-1.5" onClick={() => setI((i - 1 + imgs.length) % imgs.length)}>
                <ChevronLeft size={18} />
              </button>
              <button type="button" className="absolute right-2 top-1/2 bg-white/90 rounded-full p-1.5" onClick={() => setI((i + 1) % imgs.length)}>
                <ChevronRight size={18} />
              </button>
            </>
          )}
        </div>
        <div className="p-5 space-y-3">
          <div>
            <h2 className="text-xl font-extrabold text-ink">{p.title}</h2>
            <p className="text-sm text-muted">{p.store_name}{p.category ? ` · ${p.category}` : ''}</p>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-extrabold text-ink">{azn(p.final_price)}</span>
            {Number(p.discount_pct) > 0 && (
              <>
                <span className="text-muted line-through">{azn(p.price)}</span>
                <span className="text-sm font-extrabold text-danger">−{Number(p.discount_pct)}%</span>
              </>
            )}
          </div>
          {p.description && <p className="text-sm text-ink-soft whitespace-pre-line">{p.description}</p>}
          {p.stock != null && p.stock <= 5 && p.stock > 0 && <p className="text-xs font-bold text-amber-700">Son {p.stock} ədəd</p>}
          <div className="flex items-center gap-3 pt-2">
            <div className="flex items-center gap-2 bg-surface-alt rounded-xl p-1">
              <button type="button" className="w-9 h-9 rounded-lg bg-white flex items-center justify-center" onClick={() => setQty(Math.max(1, qty - 1))}>
                <Minus size={16} />
              </button>
              <span className="w-8 text-center font-extrabold">{qty}</span>
              <button type="button" className="w-9 h-9 rounded-lg bg-white flex items-center justify-center" onClick={() => setQty(Math.min(max, qty + 1))}>
                <Plus size={16} />
              </button>
            </div>
            <button
              type="button"
              disabled={!p.in_stock}
              onClick={() => onAdd(qty)}
              className="flex-1 bg-brand-600 text-white rounded-xl py-3 font-extrabold disabled:opacity-40"
            >
              {p.in_stock ? `Səbətə at — ${azn(Number(p.final_price) * qty)}` : 'Stokda yoxdur'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
