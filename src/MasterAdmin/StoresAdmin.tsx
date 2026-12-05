import { useCallback, useEffect, useMemo, useState } from 'react';
import { message } from 'antd';
import {
  ArrowLeft,
  Banknote,
  CheckCircle2,
  CreditCard,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  ShoppingBag,
  Store,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { Button, Card, EmptyState } from '../components/ui';
import AdminLayout from './AdminLayout';
import { OrderView, StatusBadge } from '../components/store/OrderView';
import { azn, errMsg, fmtDate, Ledger, OrderDetail, OrderRow, storeRpc } from '../lib/store';

/**
 * Admin → Mağazalar. Şirkət (mağaza) yaradılır, hər birinin ayrıca
 * komissiyası olur; şirkətə panel hesabı verilir (ellit.az/magaza-panel).
 * Komissiya: kartla satışda şirkətin payından, nağdda şirkət balansından.
 */

interface Member {
  user_id: string;
  email: string | null;
  name: string | null;
  role: 'owner' | 'staff';
}

interface AdminStore {
  id: string;
  name: string;
  description: string | null;
  logo_url: string | null;
  phone: string | null;
  address: string | null;
  commission_pct: number;
  delivery_fee: number;
  cash_enabled: boolean;
  card_enabled: boolean;
  balance: number;
  is_active: boolean;
  created_at: string;
  members: Member[];
  product_count: number;
  active_orders: number;
  delivered_orders: number;
  delivered_total: number;
  commission_total: number;
}

interface Detail {
  store: AdminStore;
  ledger: Ledger;
  orders: OrderRow[];
}

const inputCls =
  'w-full px-4 py-2.5 rounded-xl bg-surface-alt border-[1.5px] border-border outline-none text-[15px] text-ink focus:border-brand-600';

const LEDGER_LABEL: Record<string, string> = {
  sale: 'Satış (kart)',
  commission: 'Komissiya',
  payout: 'Şirkətə ödəniş',
  adjustment: 'Düzəliş',
};

export default function StoresAdmin() {
  const [stores, setStores] = useState<AdminStore[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Partial<AdminStore> | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setStores(await storeRpc<AdminStore[]>('admin_store_list'));
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = useMemo(
    () => ({
      sales: stores.reduce((s, x) => s + Number(x.delivered_total || 0), 0),
      commission: stores.reduce((s, x) => s + Number(x.commission_total || 0), 0),
      active: stores.reduce((s, x) => s + (x.active_orders || 0), 0),
    }),
    [stores],
  );

  if (selected) {
    return (
      <AdminLayout title="Mağaza" subtitle="Şirkətin balansı, sifarişləri və hesabları">
        <StoreDetail
          storeId={selected}
          onBack={() => {
            setSelected(null);
            void load();
          }}
          onEdit={(s) => setEditing(s)}
        />
        {editing && (
          <StoreForm
            initial={editing}
            onClose={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void load();
            }}
          />
        )}
      </AdminLayout>
    );
  }

  return (
    <AdminLayout title="Mağazalar" subtitle="Şirkətlər, komissiyalar və satışlar">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <Stat label="Şirkət" value={String(stores.length)} icon={<Store size={18} />} />
        <Stat label="Aktiv sifariş" value={String(totals.active)} icon={<ShoppingBag size={18} />} />
        <Stat label="Satış (çatdırılmış)" value={azn(totals.sales)} icon={<Banknote size={18} />} />
        <Stat label="Komissiya gəliri" value={azn(totals.commission)} icon={<Wallet size={18} />} />
      </div>

      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-extrabold text-ink">Şirkətlər</h2>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => void load()} leftIcon={<RefreshCw size={14} />}>
            Yenilə
          </Button>
          <Button size="sm" onClick={() => setEditing({ commission_pct: 10, delivery_fee: 0, cash_enabled: true, card_enabled: true, is_active: true })} leftIcon={<Plus size={16} />}>
            Yeni şirkət
          </Button>
        </div>
      </div>

      {loading ? (
        <p className="text-muted text-sm">Yüklənir...</p>
      ) : stores.length === 0 ? (
        <EmptyState
          icon={<Store size={28} />}
          title="Hələ şirkət yoxdur"
          description="Şirkət yaradın, komissiyasını yazın və panel hesabı verin."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {stores.map((s) => (
            <Card
              key={s.id}
              padding="md"
              className="cursor-pointer hover:border-brand-300 transition-colors"
              onClick={() => setSelected(s.id)}
            >
              <div className="flex items-start gap-3">
                <Logo url={s.logo_url} name={s.name} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-extrabold text-ink truncate">{s.name}</p>
                    {!s.is_active && (
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-50 text-red-700">
                        Deaktiv
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted truncate">
                    {s.members.map((m) => m.email).join(', ') || 'Panel hesabı verilməyib'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-muted font-bold">Balans</p>
                  <p className={`font-extrabold ${Number(s.balance) < 0 ? 'text-danger' : 'text-emerald-700'}`}>
                    {azn(s.balance)}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-4 gap-2 mt-3 text-center">
                <Mini label="Komissiya" value={`${Number(s.commission_pct)}%`} />
                <Mini label="Məhsul" value={String(s.product_count)} />
                <Mini label="Aktiv sifariş" value={String(s.active_orders)} />
                <Mini label="Satış" value={azn(s.delivered_total)} />
              </div>
            </Card>
          ))}
        </div>
      )}

      {editing && (
        <StoreForm
          initial={editing}
          onClose={() => setEditing(null)}
          onSaved={(id) => {
            setEditing(null);
            void load();
            if (id) setSelected(id);
          }}
        />
      )}
    </AdminLayout>
  );
}

function Stat({ label, value, icon }: { label: string; value: string; icon: React.ReactNode }) {
  return (
    <Card padding="md">
      <div className="flex items-center gap-2 text-muted text-xs font-bold">
        {icon} {label}
      </div>
      <p className="text-xl font-extrabold text-ink mt-1">{value}</p>
    </Card>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface-alt py-2">
      <p className="text-[11px] text-muted font-bold">{label}</p>
      <p className="text-sm font-extrabold text-ink">{value}</p>
    </div>
  );
}

function Logo({ url, name, size = 44 }: { url: string | null; name: string; size?: number }) {
  return url ? (
    <img src={url} alt="" className="rounded-xl object-cover bg-surface-alt" style={{ width: size, height: size }} />
  ) : (
    <div
      className="rounded-xl bg-brand-50 text-brand-700 font-extrabold flex items-center justify-center"
      style={{ width: size, height: size }}
    >
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <Card variant="elevated" padding="lg" className="w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-extrabold text-ink">{title}</h3>
          <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-surface-alt">
            <X size={18} />
          </button>
        </div>
        {children}
      </Card>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 py-2 cursor-pointer">
      <span className="text-sm font-bold text-ink-soft">{label}</span>
      <input type="checkbox" className="w-5 h-5 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function StoreForm({
  initial,
  onClose,
  onSaved,
}: {
  initial: Partial<AdminStore>;
  onClose: () => void;
  onSaved: (id?: string) => void;
}) {
  const isNew = !initial.id;
  const [f, setF] = useState({
    name: initial.name ?? '',
    phone: initial.phone ?? '',
    address: initial.address ?? '',
    description: initial.description ?? '',
    commission_pct: String(initial.commission_pct ?? 10),
    delivery_fee: String(initial.delivery_fee ?? 0),
    cash_enabled: initial.cash_enabled ?? true,
    card_enabled: initial.card_enabled ?? true,
    is_active: initial.is_active ?? true,
  });
  const [owner, setOwner] = useState({ email: '', password: '', name: '' });
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));

  const save = async () => {
    if (isNew && owner.email && owner.password && owner.password.length < 8) {
      message.error('Şifrə ən azı 8 simvol olmalıdır');
      return;
    }
    setBusy(true);
    try {
      const saved = await storeRpc<AdminStore>('admin_store_save', {
        p_store: {
          ...(initial.id ? { id: initial.id } : {}),
          ...f,
          commission_pct: f.commission_pct.replace(',', '.'),
          delivery_fee: f.delivery_fee.replace(',', '.') || '0',
        },
      });
      if (isNew && owner.email.trim()) {
        try {
          const r = await storeRpc<{ created: boolean }>('admin_store_set_owner', {
            p_store_id: saved.id,
            p_email: owner.email.trim(),
            p_password: owner.password || null,
            p_name: owner.name || null,
          });
          message.success(r.created ? 'Şirkət və panel hesabı yaradıldı' : 'Şirkət yaradıldı, mövcud hesaba giriş verildi');
        } catch (e) {
          message.warning(`Şirkət yaradıldı, amma hesab verilmədi: ${errMsg(e)}`);
        }
      } else {
        message.success('Yadda saxlanıldı');
      }
      onSaved(saved.id);
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={isNew ? 'Yeni şirkət' : 'Şirkəti redaktə et'} onClose={onClose}>
      <div className="space-y-3">
        <Labeled label="Şirkətin adı *">
          <input className={inputCls} value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Məs.: Texno Market" />
        </Labeled>
        <div className="grid grid-cols-2 gap-3">
          <Labeled label="Komissiya faizi (%) *">
            <input className={inputCls} inputMode="decimal" value={f.commission_pct} onChange={(e) => set({ commission_pct: e.target.value })} />
          </Labeled>
          <Labeled label="Çatdırılma haqqı (₼)">
            <input className={inputCls} inputMode="decimal" value={f.delivery_fee} onChange={(e) => set({ delivery_fee: e.target.value })} />
          </Labeled>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Labeled label="Telefon">
            <input className={inputCls} value={f.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="+994..." />
          </Labeled>
          <Labeled label="Ünvan">
            <input className={inputCls} value={f.address} onChange={(e) => set({ address: e.target.value })} />
          </Labeled>
        </div>
        <Labeled label="Təsvir">
          <textarea className={inputCls} rows={2} value={f.description} onChange={(e) => set({ description: e.target.value })} />
        </Labeled>
        <div className="rounded-xl bg-surface-alt px-3">
          <Toggle label="Kartla ödəniş" checked={f.card_enabled} onChange={(v) => set({ card_enabled: v })} />
          <Toggle label="Qapıda nağd ödəniş" checked={f.cash_enabled} onChange={(v) => set({ cash_enabled: v })} />
          <Toggle label="Aktiv (müştərilər görür)" checked={f.is_active} onChange={(v) => set({ is_active: v })} />
        </div>
        <p className="text-xs text-muted">
          Komissiya satış anındakı faizlə tutulur: kartla ödənişdə şirkətin payından, qapıda nağdda şirkətin balansından.
          Çatdırılma haqqını şirkət öz panelindən də dəyişə bilər.
        </p>
        {isNew && (
          <div className="rounded-xl border border-border p-3 space-y-2">
            <p className="text-sm font-extrabold text-ink flex items-center gap-2">
              <UserPlus size={16} /> Şirkətin panel hesabı
            </p>
            <p className="text-xs text-muted">
              Şirkət bu e-poçt və şifrə ilə ellit.az/magaza-panel ünvanından daxil olacaq. E-poçt artıq qeydiyyatdadırsa
              şifrə lazım deyil — mövcud hesaba giriş verilir.
            </p>
            <input className={inputCls} type="email" placeholder="E-poçt" value={owner.email} onChange={(e) => setOwner({ ...owner, email: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <input className={inputCls} type="text" placeholder="Şifrə (min. 8)" value={owner.password} onChange={(e) => setOwner({ ...owner, password: e.target.value })} />
              <input className={inputCls} placeholder="Ad (istəyə bağlı)" value={owner.name} onChange={(e) => setOwner({ ...owner, name: e.target.value })} />
            </div>
          </div>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" onClick={onClose}>
            Bağla
          </Button>
          <Button onClick={save} disabled={busy || f.name.trim().length < 2}>
            {busy ? 'Saxlanılır...' : 'Yadda saxla'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs font-bold text-ink-soft mb-1">{label}</span>
      {children}
    </label>
  );
}


function StoreDetail({
  storeId,
  onBack,
  onEdit,
}: {
  storeId: string;
  onBack: () => void;
  onEdit: (s: AdminStore) => void;
}) {
  const [d, setD] = useState<Detail | null>(null);
  const [tab, setTab] = useState<'orders' | 'balance' | 'members'>('orders');
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [adj, setAdj] = useState({ amount: '', kind: 'payout', note: '' });
  const [member, setMember] = useState({ email: '', password: '', role: 'staff' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setD(await storeRpc<Detail>('admin_store_detail', { p_store_id: storeId }));
    } catch (e) {
      message.error(errMsg(e));
    }
  }, [storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openOrder = async (id: string) => {
    try {
      setOrder(await storeRpc<OrderDetail>('admin_store_order', { p_order_id: id }));
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  const orderAction = async (status: 'cancelled' | 'delivered') => {
    if (!order) return;
    const reason = window.prompt(
      status === 'cancelled' ? 'Ləğv səbəbi (müştəriyə göstəriləcək):' : 'Niyə çatdırılmış kimi bağlanır? (məs. müştəri imza ata bilmədi)',
    );
    if (!reason || reason.trim().length < 3) return;
    try {
      setOrder(await storeRpc<OrderDetail>('admin_store_order_set_status', { p_order_id: order.id, p_status: status, p_reason: reason.trim() }));
      message.success('Yeniləndi');
      void load();
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  const adjust = async () => {
    setBusy(true);
    try {
      await storeRpc('admin_store_adjust_balance', {
        p_store_id: storeId,
        p_amount: adj.amount.replace(',', '.'),
        p_kind: adj.kind,
        p_note: adj.note,
      });
      message.success('Balans yeniləndi');
      setAdj({ amount: '', kind: 'payout', note: '' });
      void load();
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const addMember = async () => {
    setBusy(true);
    try {
      const r = await storeRpc<{ created: boolean }>('admin_store_set_owner', {
        p_store_id: storeId,
        p_email: member.email.trim(),
        p_password: member.password || null,
        p_role: member.role,
      });
      message.success(r.created ? 'Hesab yaradıldı və giriş verildi' : 'Mövcud hesaba giriş verildi');
      setMember({ email: '', password: '', role: 'staff' });
      void load();
    } catch (e) {
      message.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (m: Member) => {
    if (!window.confirm(`${m.email} paneldən çıxarılsın?`)) return;
    try {
      await storeRpc('admin_store_remove_member', { p_store_id: storeId, p_user_id: m.user_id });
      void load();
    } catch (e) {
      message.error(errMsg(e));
    }
  };

  if (!d) return <p className="text-muted text-sm">Yüklənir...</p>;
  const s = d.store;
  const tabCls = (on: boolean) =>
    `px-4 py-2 rounded-xl text-sm font-bold ${on ? 'bg-brand-600 text-white' : 'bg-surface-alt text-ink-soft hover:bg-brand-50'}`;

  return (
    <div>
      <button type="button" onClick={onBack} className="flex items-center gap-1 text-sm font-bold text-brand-600 mb-3">
        <ArrowLeft size={16} /> Bütün şirkətlər
      </button>
      <Card padding="lg" className="mb-4">
        <div className="flex flex-wrap items-start gap-4">
          <Logo url={s.logo_url} name={s.name} size={56} />
          <div className="flex-1 min-w-[200px]">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-extrabold text-ink">{s.name}</h2>
              {!s.is_active && <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-red-50 text-red-700">Deaktiv</span>}
            </div>
            <p className="text-sm text-muted">
              {[s.phone, s.address].filter(Boolean).join(' · ') || '—'}
            </p>
            <div className="flex flex-wrap gap-2 mt-2 text-xs font-bold">
              <span className="px-2 py-1 rounded-lg bg-brand-50 text-brand-700">Komissiya {Number(s.commission_pct)}%</span>
              <span className="px-2 py-1 rounded-lg bg-surface-alt text-ink-soft">Çatdırılma {azn(s.delivery_fee)}</span>
              {s.card_enabled && <span className="px-2 py-1 rounded-lg bg-surface-alt text-ink-soft">Kart</span>}
              {s.cash_enabled && <span className="px-2 py-1 rounded-lg bg-surface-alt text-ink-soft">Qapıda nağd</span>}
            </div>
          </div>
          <div className="text-right">
            <p className="text-xs text-muted font-bold">Balans</p>
            <p className={`text-2xl font-extrabold ${Number(s.balance) < 0 ? 'text-danger' : 'text-emerald-700'}`}>{azn(s.balance)}</p>
            <p className="text-[11px] text-muted max-w-[220px]">
              {Number(s.balance) < 0 ? 'Mənfi = şirkətin Ellit-ə komissiya borcu' : 'Şirkətə ödəniləcək məbləğ'}
            </p>
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => onEdit(s)} leftIcon={<Pencil size={14} />}>
              Redaktə
            </Button>
          </div>
        </div>
      </Card>

      <div className="flex gap-2 mb-3">
        <button type="button" className={tabCls(tab === 'orders')} onClick={() => setTab('orders')}>
          Sifarişlər
        </button>
        <button type="button" className={tabCls(tab === 'balance')} onClick={() => setTab('balance')}>
          Balans və hesabat
        </button>
        <button type="button" className={tabCls(tab === 'members')} onClick={() => setTab('members')}>
          Panel hesabları
        </button>
      </div>

      {tab === 'orders' &&
        (d.orders.length === 0 ? (
          <EmptyState icon={<Package size={28} />} title="Sifariş yoxdur" />
        ) : (
          <Card padding="none">
            <div className="divide-y divide-border">
              {d.orders.map((o) => (
                <button
                  type="button"
                  key={o.id}
                  onClick={() => void openOrder(o.id)}
                  className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-surface-alt"
                >
                  <span className="font-extrabold text-ink w-16">#{o.order_no}</span>
                  <StatusBadge s={o.status} />
                  <span className="text-xs text-muted flex items-center gap-1">
                    {o.payment_method === 'card' ? <CreditCard size={12} /> : <Banknote size={12} />}
                    {o.payment_method === 'card' ? 'Kart' : 'Nağd'}
                  </span>
                  <span className="flex-1 text-sm text-ink-soft truncate">{o.customer_name || ''}</span>
                  <span className="text-xs text-muted hidden sm:inline">{fmtDate(o.created_at)}</span>
                  <span className="font-extrabold text-ink">{azn(o.total)}</span>
                </button>
              ))}
            </div>
          </Card>
        ))}

      {tab === 'balance' && (
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-4">
          <Card padding="none">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3">
              <Mini label="Çatdırılmış" value={String(d.ledger.stats.delivered_count)} />
              <Mini label="Satış" value={azn(d.ledger.stats.delivered_total)} />
              <Mini label="Kartla / Nağd" value={`${azn(d.ledger.stats.card_total)} / ${azn(d.ledger.stats.cash_total)}`} />
              <Mini label="Komissiya" value={azn(d.ledger.stats.commission_total)} />
            </div>
            <div className="divide-y divide-border">
              {d.ledger.entries.length === 0 && <p className="p-4 text-sm text-muted">Hələ əməliyyat yoxdur</p>}
              {d.ledger.entries.map((e) => (
                <div key={e.id} className="px-4 py-2.5 flex items-center gap-3 text-sm">
                  <span className="font-bold text-ink w-32">{LEDGER_LABEL[e.type] || e.type}</span>
                  <span className="flex-1 text-muted truncate">{e.note || (e.order_no ? `#${e.order_no}` : '')}</span>
                  <span className="text-xs text-muted hidden sm:inline">{fmtDate(e.created_at)}</span>
                  <span className={`font-extrabold w-24 text-right ${Number(e.amount) < 0 ? 'text-danger' : 'text-emerald-700'}`}>
                    {Number(e.amount) > 0 ? '+' : ''}
                    {azn(e.amount)}
                  </span>
                  <span className="text-xs text-muted w-24 text-right">{azn(e.balance_after)}</span>
                </div>
              ))}
            </div>
          </Card>
          <Card padding="md" className="space-y-2 h-fit">
            <p className="font-extrabold text-ink">Balans əməliyyatı</p>
            <p className="text-xs text-muted">
              «Şirkətə ödəniş» — şirkətə köçürdüyünüz pul balansdan çıxılır. «Düzəliş» — müsbət (məs. şirkət komissiya
              borcunu ödədi) və ya mənfi.
            </p>
            <select className={inputCls} value={adj.kind} onChange={(e) => setAdj({ ...adj, kind: e.target.value })}>
              <option value="payout">Şirkətə ödəniş</option>
              <option value="adjustment">Düzəliş</option>
            </select>
            <input className={inputCls} inputMode="decimal" placeholder="Məbləğ (₼)" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value })} />
            <input className={inputCls} placeholder="Qeyd (məs. bank köçürməsi)" value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} />
            <Button className="w-full" disabled={busy || !adj.amount || adj.note.trim().length < 3} onClick={adjust}>
              Təsdiqlə
            </Button>
          </Card>
        </div>
      )}

      {tab === 'members' && (
        <div className="grid grid-cols-1 xl:grid-cols-[1fr_360px] gap-4">
          <Card padding="none">
            <div className="divide-y divide-border">
              {s.members.length === 0 && <p className="p-4 text-sm text-muted">Panel hesabı yoxdur</p>}
              {s.members.map((m) => (
                <div key={m.user_id} className="px-4 py-3 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-ink truncate">{m.name || m.email}</p>
                    <p className="text-xs text-muted truncate">{m.email}</p>
                  </div>
                  <span className="text-xs font-bold px-2 py-1 rounded-lg bg-surface-alt text-ink-soft">
                    {m.role === 'owner' ? 'Sahib' : 'İşçi'}
                  </span>
                  <button type="button" onClick={() => void removeMember(m)} className="p-1.5 rounded-lg text-danger hover:bg-red-50" title="Çıxar">
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
          </Card>
          <Card padding="md" className="space-y-2 h-fit">
            <p className="font-extrabold text-ink flex items-center gap-2">
              <UserPlus size={16} /> Hesab əlavə et
            </p>
            <input className={inputCls} type="email" placeholder="E-poçt" value={member.email} onChange={(e) => setMember({ ...member, email: e.target.value })} />
            <input className={inputCls} placeholder="Şifrə (yalnız yeni hesab üçün)" value={member.password} onChange={(e) => setMember({ ...member, password: e.target.value })} />
            <select className={inputCls} value={member.role} onChange={(e) => setMember({ ...member, role: e.target.value })}>
              <option value="owner">Sahib</option>
              <option value="staff">İşçi</option>
            </select>
            <Button className="w-full" disabled={busy || !member.email.includes('@')} onClick={addMember}>
              Giriş ver
            </Button>
          </Card>
        </div>
      )}

      {order && (
        <Modal title={`Sifariş #${order.order_no}`} onClose={() => setOrder(null)}>
          <OrderView o={order} />
          {(order.next_statuses?.length ?? 0) > 0 && (
            <div className="flex gap-2 mt-4">
              {order.next_statuses?.includes('delivered') && (
                <Button variant="secondary" onClick={() => void orderAction('delivered')} leftIcon={<CheckCircle2 size={16} />}>
                  Çatdırılmış kimi bağla
                </Button>
              )}
              {order.next_statuses?.includes('cancelled') && (
                <Button variant="danger" onClick={() => void orderAction('cancelled')}>
                  Ləğv et
                </Button>
              )}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
