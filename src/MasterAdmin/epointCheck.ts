import { supabase } from '../lib/supabase';

/**
 * Epoint ödənişin nəticəsini serverə göndərməyəndə (məs. kabinetdəki nəticə
 * linki köhnə ünvana baxanda) ödəniş "pending" qalır. Bu modul həmin
 * ödənişləri Epoint-dən soruşur: `verify-payment` (bir ödəniş) və
 * `verify-pending-payments` (admin, toplu). Server eyni ödənişi iki dəfə
 * yazmır və son 30 dəqiqənin ödənişlərinə toplu yoxlamada toxunmur.
 */

/** Epoint-dən soruşulub tamamlana bilən ödəniş növləri (server ilə eyni). */
const VERIFIABLE = ['balance_topup', 'service_promotion', 'store_order'];

export interface CheckablePayment {
  id: string | number;
  amount: number | null;
  status: string;
  provider: string | null;
  metadata: Record<string, unknown> | null;
}

export type CheckTone = 'ok' | 'bad' | 'wait';
export interface CheckResult {
  tone: CheckTone;
  text: string;
}

export const purposeOf = (p: CheckablePayment): string =>
  (p.metadata?.purpose as string | undefined) ?? 'balance_topup';

export const isPendingEpoint = (p: CheckablePayment): boolean =>
  p.status === 'pending' && (p.provider ?? 'epoint') === 'epoint';

export const canCheck = (p: CheckablePayment): boolean =>
  isPendingEpoint(p) && VERIFIABLE.includes(purposeOf(p));

export type Payload = Record<string, unknown>;

/** functions.invoke: 2xx olmayan cavabda serverin `error` mətnini atır. */
export async function invokeFn(name: string, body: Payload): Promise<Payload> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return (data as Payload | null) ?? {};
  const ctx = (error as { context?: unknown }).context;
  const res =
    ctx instanceof Response ? ctx : (ctx as { response?: Response } | undefined)?.response;
  let msg = error.message || 'Naməlum xəta';
  if (res) {
    try {
      const j = (await res.clone().json()) as Payload;
      if (j?.error) msg = String(j.error);
    } catch {
      /* JSON deyil */
    }
  }
  throw new Error(msg);
}

function money(n: unknown): string {
  const v = Number(n);
  return Number.isFinite(v) ? `${v.toFixed(2)} ₼` : '';
}

/** verify-payment cavabını admin üçün oxunaqlı nəticəyə çevirir. */
function describeSingle(d: Payload): CheckResult {
  if (d.ok === true) {
    if (d.already_completed) return { tone: 'ok', text: 'Artıq tamamlanıb' };
    if (d.purpose === 'store_order') return { tone: 'ok', text: 'Tamamlandı — sifariş ödənildi' };
    if (d.purpose === 'service_promotion')
      return { tone: 'ok', text: 'Tamamlandı — təşviq tətbiq olundu' };
    return { tone: 'ok', text: `Tamamlandı — ${money(d.credited_amount)} balansa yazıldı` };
  }
  switch (d.epoint_status) {
    case 'new':
      return { tone: 'wait', text: 'Epoint: müştəri hələ ödəməyib' };
    case 'error':
      return { tone: 'bad', text: 'Epoint: ödəniş uğursuz olub — bağlandı' };
    case 'returned':
      return { tone: 'bad', text: 'Epoint: pul geri qaytarılıb' };
    case 'server_error':
      return { tone: 'wait', text: 'Epoint statusu yoxlaya bilmədi — sonra yenidən yoxlayın' };
  }
  switch (d.error) {
    case 'EPOINT_CONFIG_ERROR':
      return {
        tone: 'bad',
        text: `Epoint sorğunu rədd etdi (${String(d.message ?? '')}) — serverdəki Epoint açarlarını yoxlayın`,
      };
    case 'AMOUNT_MISMATCH':
      return { tone: 'bad', text: 'Məbləğ Epoint-dəki ilə uyğun deyil — balansa yazılmadı' };
    case 'UNSUPPORTED_PURPOSE':
      return { tone: 'wait', text: 'Bu növ ödəniş Epoint-dən yoxlanmır' };
    case 'NOT_PENDING':
      return { tone: 'wait', text: 'Ödəniş artıq gözləmədə deyil' };
    case 'EPOINT_HTTP_ERROR':
      return { tone: 'bad', text: 'Epoint-ə qoşulmaq alınmadı — sonra yenidən yoxlayın' };
    case 'RPC_FAILED':
      return { tone: 'bad', text: 'Epoint ödənildi deyir, amma tamamlamaq alınmadı' };
  }
  return { tone: 'bad', text: String(d.error ?? d.message ?? 'Naməlum nəticə') };
}

export const BULK_TEXT: Record<string, CheckResult> = {
  completed: { tone: 'ok', text: 'Tamamlandı (toplu yoxlama)' },
  failed: { tone: 'bad', text: 'Epoint: ödəniş uğursuz olub — bağlandı' },
  still_pending: { tone: 'wait', text: 'Epoint: hələ ödənilməyib' },
  skipped: { tone: 'wait', text: 'Kart qeydiyyatı — usta kartı yenidən qeyd etməlidir' },
  error: { tone: 'bad', text: 'Yoxlamaq alınmadı — sonra yenidən cəhd edin' },
};

export async function checkOne(paymentId: string | number): Promise<CheckResult> {
  try {
    return describeSingle(await invokeFn('verify-payment', { payment_id: paymentId }));
  } catch (e) {
    return { tone: 'bad', text: (e as Error).message };
  }
}

export const TONE_CLASS: Record<CheckTone, string> = {
  ok: 'text-emerald-700',
  bad: 'text-rose-600',
  wait: 'text-amber-700',
};
