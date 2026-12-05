// Mağaza modulu — veb üçün ortaq tiplər, RPC çağırışları, səbət.
// Backend: backend/app/services/store.py (RPC-lər: app/compat/rpc_store.py).
import { API_BASE_URL, supabase } from './supabase';

export type OrderStatus =
  | 'pending_payment'
  | 'new'
  | 'preparing'
  | 'ready'
  | 'on_the_way'
  | 'delivered'
  | 'cancelled';

export interface StoreSummary {
  id: string;
  name: string;
  description: string | null;
  logo_url: string | null;
  phone: string | null;
  delivery_fee: number;
  cash_enabled: boolean;
  card_enabled: boolean;
  product_count?: number;
  address?: string | null;
  categories?: string[];
}

export interface Product {
  id: string;
  store_id: string;
  title: string;
  description: string | null;
  category: string | null;
  images: string[];
  price: number;
  discount_pct: number;
  final_price: number;
  stock: number | null;
  in_stock: boolean;
  is_active: boolean;
  sort: number;
  store_name?: string;
  store_logo?: string | null;
  delivery_fee?: number;
  cash_enabled?: boolean;
  card_enabled?: boolean;
  sold?: number;
}

export interface OrderItem {
  product_id: string | null;
  title: string;
  image: string | null;
  original_price: number;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface OrderEvent {
  status: OrderStatus;
  note: string | null;
  created_at: string;
}

export interface OrderDetail {
  id: string;
  order_no: number;
  store_id: string;
  status: OrderStatus;
  status_text: string;
  payment_method: 'card' | 'cash';
  payment_status: 'unpaid' | 'paid' | 'refunded';
  items_total: number;
  discount_total: number;
  delivery_fee: number;
  total: number;
  address: string;
  latitude: number | null;
  longitude: number | null;
  contact_name: string | null;
  contact_phone: string | null;
  note: string | null;
  cancel_reason: string | null;
  cancelled_by: string | null;
  created_at: string;
  delivered_at: string | null;
  items: OrderItem[];
  events: OrderEvent[];
  store: { id: string; name: string; logo_url: string | null; phone: string | null; address: string | null };
  signature_url: string | null;
  // müştəri görünüşü
  can_cancel?: boolean;
  can_pay?: boolean;
  can_confirm?: boolean;
  // şirkət / admin görünüşü
  commission_pct?: number;
  commission_amount?: number;
  next_statuses?: OrderStatus[];
}

export interface OrderRow {
  id: string;
  order_no: number;
  status: OrderStatus;
  status_text: string;
  payment_method: 'card' | 'cash';
  payment_status: string;
  total: number;
  created_at: string;
  delivered_at: string | null;
  item_count?: number;
  store_name?: string;
  store_logo?: string | null;
  image?: string | null;
  address?: string;
  contact_name?: string | null;
  contact_phone?: string | null;
  commission_amount?: number;
  customer_name?: string | null;
}

export interface LedgerEntry {
  id: number;
  type: 'sale' | 'commission' | 'payout' | 'adjustment';
  amount: number;
  balance_after: number;
  note: string | null;
  created_at: string;
  order_no: number | null;
}

export interface Ledger {
  balance: number;
  stats: {
    delivered_count: number;
    delivered_total: number;
    commission_total: number;
    cash_total: number;
    card_total: number;
  };
  entries: LedgerEntry[];
}

export interface PanelStore extends StoreSummary {
  address: string | null;
  commission_pct: number;
  balance: number;
  is_active: boolean;
  member_role: 'owner' | 'staff';
  new_orders: number;
  active_orders: number;
}

type RpcFn = (fn: string, args?: Record<string, unknown>) => Promise<{
  data: unknown;
  error: { message: string } | null;
}>;

/** Mağaza RPC çağırışı — xəta mesajı serverdən (Azərbaycan dilində). */
export async function storeRpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await (supabase.rpc as unknown as RpcFn)(fn, args);
  if (error) throw new Error(error.message || 'Xəta baş verdi');
  return data as T;
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const azn = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0);
  return `${n.toFixed(2).replace(/\.00$/, '')} ₼`;
};

export const fmtDate = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export const STATUS_LABEL: Record<OrderStatus, string> = {
  pending_payment: 'Ödəniş gözlənilir',
  new: 'Təsdiq gözləyir',
  preparing: 'Hazırlanır',
  ready: 'Hazırdır',
  on_the_way: 'Kuryerə verildi',
  delivered: 'Çatdırıldı',
  cancelled: 'Ləğv edildi',
};

export const STATUS_TONE: Record<OrderStatus, string> = {
  pending_payment: 'bg-amber-50 text-amber-700 border-amber-200',
  new: 'bg-blue-50 text-blue-700 border-blue-200',
  preparing: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  ready: 'bg-violet-50 text-violet-700 border-violet-200',
  on_the_way: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  delivered: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  cancelled: 'bg-red-50 text-red-700 border-red-200',
};

/** İzləmə addımları (müştəri ekranındakı zaman xətti) */
export const TRACK_STEPS: { status: OrderStatus; label: string }[] = [
  { status: 'new', label: 'Sifariş qəbul olundu' },
  { status: 'preparing', label: 'Hazırlanır' },
  { status: 'ready', label: 'Hazırdır' },
  { status: 'on_the_way', label: 'Kuryerə verildi' },
  { status: 'delivered', label: 'Çatdırıldı' },
];

/** Serverin qaytardığı nisbi ünvan (/storage/v1/...) → tam ünvan */
export const absUrl = (u?: string | null) => (u && u.startsWith('/') ? `${API_BASE_URL}${u}` : u || '');

/** Məhsul şəkli yüklə (store-media/stores/{store}/...) → ictimai ünvan */
export async function uploadStoreImage(storeId: string, file: File): Promise<string> {
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = `stores/${storeId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from('store-media').upload(path, file, {
    contentType: file.type || 'image/jpeg',
    upsert: false,
  });
  if (error) throw new Error(error.message);
  return supabase.storage.from('store-media').getPublicUrl(path).data.publicUrl;
}

// ── Səbət (brauzerdə; bir sifariş = bir mağaza) ─────────────────────
export interface CartLine {
  product_id: string;
  store_id: string;
  store_name: string;
  title: string;
  image: string | null;
  unit_price: number;
  quantity: number;
}

const CART_KEY = 'ellit_store_cart_v1';
const listeners = new Set<() => void>();

export function readCart(): CartLine[] {
  try {
    const raw = localStorage.getItem(CART_KEY);
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function writeCart(lines: CartLine[]) {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(lines));
  } catch {
    /* gizli rejim — səbət yalnız bu səhifədə */
  }
  listeners.forEach((l) => l());
}

export function onCartChange(fn: () => void): () => void {
  listeners.add(fn);
  const storage = (e: StorageEvent) => e.key === CART_KEY && fn();
  window.addEventListener('storage', storage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', storage);
  };
}

/** Səbətə əlavə et. Başqa mağazanın məhsulu varsa false qaytarır (təsdiq lazımdır). */
export function addToCart(p: Product, qty = 1, replaceOtherStore = false): boolean {
  let lines = readCart();
  if (lines.length && lines[0].store_id !== p.store_id) {
    if (!replaceOtherStore) return false;
    lines = [];
  }
  const cur = lines.find((l) => l.product_id === p.id);
  const max = p.stock == null ? 99 : Math.min(99, p.stock);
  if (cur) {
    cur.quantity = Math.min(max, cur.quantity + qty);
    cur.unit_price = Number(p.final_price);
  } else {
    lines.push({
      product_id: p.id,
      store_id: p.store_id,
      store_name: p.store_name || '',
      title: p.title,
      image: p.images?.[0] || null,
      unit_price: Number(p.final_price),
      quantity: Math.min(max, qty),
    });
  }
  writeCart(lines);
  return true;
}

export function setCartQty(productId: string, qty: number) {
  const lines = readCart()
    .map((l) => (l.product_id === productId ? { ...l, quantity: Math.max(0, Math.min(99, qty)) } : l))
    .filter((l) => l.quantity > 0);
  writeCart(lines);
}

export function clearCart() {
  writeCart([]);
}

export const cartCount = (lines = readCart()) => lines.reduce((s, l) => s + l.quantity, 0);
