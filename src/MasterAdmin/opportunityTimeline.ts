// Admin: fürsətin mərhələləri — siyahıdakı qısa zolaq (stepper) üçün hesablama
// və tarixçə pəncərəsi üçün köməkçilər.

/** Sifarişin qısa nömrəsi: id-nin ilk 8 simvolu (müştəri/usta da bunu görür). */
export function orderNumber(id: string): string {
  return id.slice(0, 8).toUpperCase();
}

/** "#ab12 cd34" / "AB12CD34" / tam uuid → axtarış üçün kiçik hərfli prefiks. */
export function normalizeOrderNumber(raw: string): string {
  return raw.trim().replace(/^#/, '').replace(/\s+/g, '').toLowerCase();
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 29.12.2026 14:05 (yerli vaxt); withSeconds → 14:05:09 */
export function parseTs(iso: string): Date {
  // Bəzi sütunlar saat qurşaqsızdır (UTC saxlanılır) — yerli vaxt kimi oxunmasın
  const naive = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(iso);
  return new Date(naive ? `${iso.replace(' ', 'T')}Z` : iso);
}

export function fmtDateTime(iso: string | null | undefined, withSeconds = false): string {
  if (!iso) return '—';
  const d = parseTs(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const base = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return withSeconds ? `${base}:${pad(d.getSeconds())}` : base;
}

/** <input type="datetime-local"> dəyəri (yerli vaxt) → ISO (UTC). Son sərhəd dəqiqənin sonunadək. */
export function localInputToIso(value: string, endOfMinute = false): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  if (endOfMinute) d.setSeconds(59, 999);
  return d.toISOString();
}

export const ROLE_LABEL: Record<string, string> = {
  customer: 'Müştəri',
  provider: 'Usta',
  admin: 'Admin',
  master: 'Superadmin',
  superadmin: 'Superadmin',
  support: 'Dəstək',
  system: 'Sistem (avtomatik)',
};

export interface StepperInput {
  status?: string | null;
  created_at: string;
  accepted_offer_id?: string | null;
  navigation_started_at?: string | null;
  work_started_at?: string | null;
  work_ended_at?: string | null;
  completed_at?: string | null;
}

export interface StepperOffer {
  id: string;
  status: string;
  created_at: string;
  paid_at?: string | null;
}

export interface Step {
  key: string;
  label: string;
  at: string | null;
  done: boolean;
  current: boolean;
  tone: 'ok' | 'bad';
}

const STATUS_RANK: Record<string, number> = {
  pending: 0, open: 0, new: 0, active: 0,
  accepted: 2, 'i-am-here': 3, ongoing: 4, pending_review: 5, disputed: 5, completed: 6,
};

/**
 * Sifarişin zolağı: Yaradıldı → Təklif → Qəbul/ödəniş → Yola çıxdı → İş başladı →
 * Yoxlamada → Tamamlandı. Ləğv / geri qaytarılma çatdığı mərhələdən sonra qırmızı
 * son addım kimi göstərilir.
 */
export function buildSteps(op: StepperInput, offers: StepperOffer[]): Step[] {
  const status = op.status ?? 'pending';
  const firstOffer = [...offers].sort((a, b) => parseTs(a.created_at).getTime() - parseTs(b.created_at).getTime())[0];
  const accepted = offers.find((o) => o.id === op.accepted_offer_id)
    ?? offers.find((o) => o.status === 'accepted' || o.status === 'completed');
  const rank = STATUS_RANK[status];
  const reached = (r: number, at: string | null | undefined) =>
    Boolean(at) || (rank !== undefined && rank >= r);

  const raw: Array<Omit<Step, 'current' | 'tone'>> = [
    { key: 'created', label: 'Yaradıldı', at: op.created_at, done: true },
    { key: 'offer', label: offers.length ? `Təklif (${offers.length})` : 'Təklif', at: firstOffer?.created_at ?? null, done: offers.length > 0 },
    { key: 'accepted', label: 'Qəbul / ödəniş', at: accepted?.paid_at ?? null, done: Boolean(op.accepted_offer_id) || reached(2, accepted?.paid_at) },
    { key: 'navigation', label: 'Yola çıxdı', at: op.navigation_started_at ?? null, done: reached(3, op.navigation_started_at) },
    { key: 'work', label: 'İş başladı', at: op.work_started_at ?? null, done: reached(4, op.work_started_at) },
    { key: 'review', label: 'Yoxlamada', at: op.work_ended_at ?? null, done: reached(5, op.work_ended_at) },
    { key: 'completed', label: 'Tamamlandı', at: op.completed_at ?? null, done: status === 'completed' },
  ];
  // Sonrakı addım edilibsə, əvvəlkilər də keçilib (məs. köhnə sifarişdə vaxt yoxdur)
  for (let i = raw.length - 2; i >= 0; i--) {
    if (raw[i + 1].done) raw[i].done = true;
  }
  let steps: Step[] = raw.map((s) => ({ ...s, current: false, tone: 'ok' as const }));
  if (status === 'cancelled' || status === 'refunded' || status === 'rejected') {
    const lastDone = steps.reduce((acc, s, i) => (s.done ? i : acc), 0);
    steps = steps.slice(0, lastDone + 1);
    steps.push({
      key: status,
      label: status === 'refunded' ? 'Pul qaytarıldı' : status === 'rejected' ? 'Rədd edildi' : 'Ləğv edildi',
      at: null, done: true, current: true, tone: 'bad',
    });
    return steps;
  }
  const lastDone = steps.reduce((acc, s, i) => (s.done ? i : acc), 0);
  steps[lastDone].current = true;
  return steps;
}
