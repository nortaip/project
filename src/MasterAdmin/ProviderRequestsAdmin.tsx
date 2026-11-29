import { useEffect, useState } from 'react';
import { message } from 'antd';
import {
  AlertTriangle,
  BadgeCheck,
  Briefcase,
  Cake,
  Calendar,
  Check,
  History,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  ShoppingBag,
  Wrench,
  User as UserIcon,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Button, Card, EmptyState, Textarea } from '../components/ui';
import { refreshAdminAlerts } from './adminAlerts';

interface ProviderRequest {
  id: string;
  user_id: string;
  message: string | null;
  company_name: string | null;
  experience_years: number | null;
  specialties: string[];
  /** Müraciətdə yazılan "gördüyü iş haqqında" mətni */
  about?: string | null;
  /** Müraciətdəki əlaqə telefonu (Google/Apple ilə girənlərdə profildə olmur) */
  phone?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  admin_note: string | null;
  created_at: string;
  decided_at: string | null;
  applicant?: Applicant | null;
  /** Müştəri kimi verdiyi sifarişlər və əvvəlki müraciətləri */
  history?: { orders: number; previous: { status: string; created_at: string }[] };
}

interface Applicant {
  id: string;
  name: string | null;
  email: string | null;
  phone_number: string | null;
  avatar_url: string | null;
  address: string | null;
  birth_date: string | null;
  created_at: string | null;
  verification_status: string | null;
  is_verified: boolean | null;
  experience_years: number | null;
  company_name: string | null;
}

/** Kateqoriya / alt kateqoriya ID-si → ad (mobil ID göndərir, veb qeydiyyatı ad). */
type SpecialtyNames = Record<string, string>;

const pad2 = (n: number) => String(n).padStart(2, '0');
/** 29.11.2026 20:12 — brauzerin dil paketindən asılı deyil ("M11" çıxmır). */
function fmtDateTime(iso: string | null, withTime = true): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`;
  return withTime ? `${date} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : date;
}

function ageOf(birth: string | null): number | null {
  if (!birth) return null;
  const b = new Date(birth);
  if (Number.isNaN(b.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - b.getFullYear();
  if (now < new Date(now.getFullYear(), b.getMonth(), b.getDate())) age -= 1;
  return age >= 0 && age < 120 ? age : null;
}

const KYC_LABEL: Record<string, { label: string; cls: string }> = {
  approved: { label: 'KYC təsdiqlənib', cls: 'bg-success/15 text-success' },
  pending: { label: 'KYC yoxlamada', cls: 'bg-warning/15 text-warning' },
  rejected: { label: 'KYC rədd edilib', cls: 'bg-danger/15 text-danger' },
  resubmit_required: { label: 'KYC təkrar istənib', cls: 'bg-warning/15 text-warning' },
  not_submitted: { label: 'KYC göndərilməyib', cls: 'bg-surface-alt text-muted' },
};

const REQ_STATUS_LABEL: Record<string, string> = {
  pending: 'gözləyir',
  approved: 'təsdiqlənib',
  rejected: 'rədd edilib',
  cancelled: 'ləğv edilib',
};

const STATUS_FILTERS = [
  { value: 'pending', label: 'Gözləyən' },
  { value: 'approved', label: 'Təsdiqlənmiş' },
  { value: 'rejected', label: 'İmtina edilmiş' },
  { value: 'all', label: 'Hamısı' },
] as const;

type StatusFilter = (typeof STATUS_FILTERS)[number]['value'];

export default function ProviderRequestsAdmin() {
  const [reqs, setReqs] = useState<ProviderRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<StatusFilter>('pending');
  const [decisionFor, setDecisionFor] = useState<{
    req: ProviderRequest;
    action: 'approve' | 'reject';
  } | null>(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [names, setNames] = useState<SpecialtyNames>({});

  // Kateqoriya adları — bir dəfə
  useEffect(() => {
    void (async () => {
      const [{ data: cats }, { data: subs }] = await Promise.all([
        supabase.from('service_categories').select('id, label'),
        supabase.from('service_subcategories').select('id, label, category_id'),
      ]);
      const map: SpecialtyNames = {};
      for (const c of (cats ?? []) as { id: string; label: string }[]) map[c.id] = c.label;
      for (const sc of (subs ?? []) as { id: string; label: string; category_id: string }[]) {
        const parent = map[sc.category_id];
        map[sc.id] = parent ? `${parent} › ${sc.label}` : sc.label;
      }
      setNames(map);
    })();
  }, []);

  useEffect(() => {
    void load();
  }, [filter]);

  const load = async () => {
    setLoading(true);
    try {
      // Gözləyən sayı filtrdən asılı olmasın — ayrıca count sorğusu
      const pendingCountPromise = supabase
        .from('provider_requests')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'pending');

      let query = supabase
        .from('provider_requests')
        .select('*')
        .order('created_at', { ascending: false });
      if (filter !== 'all') query = query.eq('status', filter);
      const { data, error } = await query.limit(200);
      if (error) throw error;

      const rows = (data ?? []) as ProviderRequest[];
      const userIds = Array.from(new Set(rows.map((r) => r.user_id)));
      let profMap: Record<string, Applicant> = {};
      const orders: Record<string, number> = {};
      const previous: Record<string, { id: string; status: string; created_at: string }[]> = {};
      if (userIds.length > 0) {
        const [{ data: profs }, { data: opps }, { data: allReqs }] = await Promise.all([
          supabase
            .from('profiles')
            .select(
              'id, name, email, phone_number, avatar_url, address, birth_date, created_at,' +
                ' verification_status, is_verified, experience_years, company_name',
            )
            .in('id', userIds),
          supabase.from('opportunities').select('created_by').in('created_by', userIds).limit(5000),
          supabase
            .from('provider_requests')
            .select('id, user_id, status, created_at')
            .in('user_id', userIds)
            .order('created_at', { ascending: false }),
        ]);
        profMap = Object.fromEntries(
          ((profs ?? []) as unknown as Applicant[]).map((p) => [p.id, p]),
        );
        for (const o of (opps ?? []) as { created_by: string }[]) {
          orders[o.created_by] = (orders[o.created_by] ?? 0) + 1;
        }
        for (const r of (allReqs ?? []) as {
          id: string;
          user_id: string;
          status: string;
          created_at: string;
        }[]) {
          (previous[r.user_id] ??= []).push(r);
        }
      }
      setReqs(
        rows.map((r) => ({
          ...r,
          applicant: profMap[r.user_id] ?? null,
          history: {
            orders: orders[r.user_id] ?? 0,
            previous: (previous[r.user_id] ?? []).filter((p) => p.id !== r.id),
          },
        })),
      );

      const { count } = await pendingCountPromise;
      setPendingCount(count ?? 0);
    } catch (e) {
      message.error(`Yüklənmədi: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  const counts = { pending: pendingCount };

  return (
    <div className="space-y-5">
      <div className="flex gap-2 flex-wrap">
        {STATUS_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setFilter(f.value)}
            className={`px-3 py-1.5 rounded-xl text-sm font-bold transition-all border ${
              filter === f.value
                ? 'bg-brand-600 text-white border-brand-600'
                : 'bg-white text-ink-soft border-border hover:border-brand-300'
            }`}
          >
            {f.label}
            {f.value === 'pending' && counts.pending > 0 && (
              <span
                className={`ml-1.5 px-1.5 py-0.5 rounded-md text-xs ${
                  filter === f.value
                    ? 'bg-white/20'
                    : 'bg-warning/15 text-warning'
                }`}
              >
                {counts.pending}
              </span>
            )}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-20">
          <span className="inline-block w-10 h-10 border-[3px] border-brand-600 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : reqs.length === 0 ? (
        <Card variant="default" padding="lg">
          <EmptyState
            icon={<Briefcase size={32} />}
            title="Müraciət yoxdur"
            description="Bu filtrə uyğun provayder müraciəti tapılmadı."
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {reqs.map((req) => (
            <RequestRow
              key={req.id}
              req={req}
              names={names}
              onApprove={() => setDecisionFor({ req, action: 'approve' })}
              onReject={() => setDecisionFor({ req, action: 'reject' })}
            />
          ))}
        </div>
      )}

      {decisionFor && (
        <DecisionModal
          req={decisionFor.req}
          action={decisionFor.action}
          onClose={() => setDecisionFor(null)}
          onDone={async () => {
            setDecisionFor(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function RequestRow({
  req,
  names,
  onApprove,
  onReject,
}: {
  req: ProviderRequest;
  names: SpecialtyNames;
  onApprove: () => void;
  onReject: () => void;
}) {
  const app = req.applicant;
  const age = ageOf(app?.birth_date ?? null);
  // profildəki 0 standart dəyərdir — "qeyd edilməyib" sayılır
  const experience = req.experience_years ?? (app?.experience_years || null);
  const company = req.company_name || app?.company_name || null;
  const kyc = KYC_LABEL[app?.verification_status ?? 'not_submitted'] ?? KYC_LABEL.not_submitted;
  const phone = app?.phone_number || req.phone || null;
  const phoneDigits = (phone ?? '').replace(/\D/g, '');
  // ID → ad; veb qeydiyyatı adın özünü göndərir — olduğu kimi göstərilir
  const fields = (req.specialties ?? []).map((s) => ({
    key: s,
    label: names[s] ?? s,
    unknown: !names[s] && /^[0-9a-f-]{36}$/i.test(s),
  }));

  return (
    <Card variant="default" padding="md">
      <div className="flex flex-col lg:flex-row lg:items-start gap-4">
        <div className="flex items-start gap-3 flex-1 min-w-0">
          {app?.avatar_url ? (
            <img
              src={app.avatar_url}
              alt={app.name ?? ''}
              className="w-14 h-14 rounded-2xl object-cover shrink-0"
            />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center shrink-0 font-extrabold text-xl">
              {(app?.name ?? app?.email ?? '?')[0]?.toUpperCase()}
            </div>
          )}
          <div className="flex-1 min-w-0 space-y-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-extrabold text-ink text-lg">
                  {app?.name ?? app?.email ?? `ID: ${req.user_id.slice(0, 8)}`}
                </h3>
                <StatusBadge status={req.status} />
                <span className={`text-xs font-bold px-2 py-0.5 rounded-md ${kyc.cls}`}>
                  {kyc.label}
                </span>
              </div>
              <p className="text-xs text-muted mt-0.5 inline-flex items-center gap-1">
                <Calendar size={12} /> Müraciət: {fmtDateTime(req.created_at)}
              </p>
            </div>

            {/* Nə ustası olmaq istəyir */}
            <div className="rounded-xl border border-brand-100 bg-brand-50/50 p-3">
              <p className="text-xs font-bold text-brand-700 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                <Wrench size={13} /> İşləmək istədiyi sahələr
              </p>
              {fields.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {fields.map((f) => (
                    <span
                      key={f.key}
                      className={`text-sm px-2.5 py-1 rounded-lg font-bold ${
                        f.unknown
                          ? 'bg-surface-alt text-muted'
                          : 'bg-white text-brand-700 border border-brand-200'
                      }`}
                      title={f.unknown ? 'Bu kateqoriya silinib və ya tapılmadı' : undefined}
                    >
                      {f.unknown ? 'Silinmiş kateqoriya' : f.label}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-warning font-semibold flex items-start gap-1.5">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  <span>Sahə seçilməyib — təsdiqləməzdən əvvəl istifadəçidən soruşun.</span>
                </p>
              )}
            </div>

            {req.about?.trim() && (
              <div className="rounded-xl border border-border bg-white p-3">
                <p className="text-xs font-bold text-muted uppercase tracking-wide mb-1">
                  Gördüyü iş haqqında
                </p>
                <p className="text-sm text-ink whitespace-pre-line leading-relaxed">{req.about.trim()}</p>
              </div>
            )}

            {req.message && (
              <blockquote className="text-sm text-ink-soft border-l-4 border-brand-200 pl-3 italic">
                “{req.message}”
              </blockquote>
            )}

            {/* Ətraflı məlumat */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-2 text-sm">
              <Detail icon={<Phone size={14} />} label="Telefon">
                {phone ?? '—'}
              </Detail>
              <Detail icon={<Mail size={14} />} label="E-poçt">
                {app?.email ?? '—'}
              </Detail>
              <Detail icon={<MapPin size={14} />} label="Ünvan">
                {app?.address || '—'}
              </Detail>
              <Detail icon={<Cake size={14} />} label="Doğum tarixi">
                {app?.birth_date
                  ? `${fmtDateTime(app.birth_date, false)}${age != null ? ` (${age} yaş)` : ''}`
                  : '—'}
              </Detail>
              <Detail icon={<UserIcon size={14} />} label="Təcrübə">
                {experience != null ? `${experience} il` : '—'}
              </Detail>
              <Detail icon={<Briefcase size={14} />} label="Şirkət">
                {company ?? '—'}
              </Detail>
              <Detail icon={<BadgeCheck size={14} />} label="Qeydiyyat">
                {fmtDateTime(app?.created_at ?? null, false)}
              </Detail>
              <Detail icon={<ShoppingBag size={14} />} label="Müştəri kimi sifarişləri">
                {req.history?.orders ?? 0}
              </Detail>
              <Detail icon={<History size={14} />} label="Əvvəlki müraciətlər">
                {req.history && req.history.previous.length > 0
                  ? req.history.previous
                      .map(
                        (p) =>
                          `${fmtDateTime(p.created_at, false)} — ${REQ_STATUS_LABEL[p.status] ?? p.status}`,
                      )
                      .join(', ')
                  : 'yoxdur'}
              </Detail>
            </div>

            {req.admin_note && req.status !== 'pending' && (
              <p className="text-xs text-ink-soft bg-surface-alt rounded-lg px-2 py-1">
                <span className="font-bold">Admin qeydi:</span> {req.admin_note}
              </p>
            )}
          </div>
        </div>

        <div className="flex lg:flex-col gap-2 shrink-0 flex-wrap">
          {req.status === 'pending' && (
            <>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Check size={14} />}
                onClick={onApprove}
              >
                Təsdiqlə
              </Button>
              <Button
                variant="outline"
                size="sm"
                leftIcon={<X size={14} />}
                onClick={onReject}
              >
                İmtina
              </Button>
            </>
          )}
          {phoneDigits && (
            <>
              <a
                href={`tel:+${phoneDigits}`}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-border text-sm font-bold text-ink-soft hover:border-brand-300"
              >
                <Phone size={14} /> Zəng et
              </a>
              <a
                href={`https://wa.me/${phoneDigits}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-border text-sm font-bold text-emerald-700 hover:border-emerald-300"
              >
                <MessageCircle size={14} /> WhatsApp
              </a>
            </>
          )}
          {app?.email && (
            <a
              href={`mailto:${app.email}`}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-border text-sm font-bold text-ink-soft hover:border-brand-300"
            >
              <Mail size={14} /> E-poçt
            </a>
          )}
        </div>
      </div>
    </Card>
  );
}

function Detail({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-2 min-w-0">
      <span className="text-muted mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0">
        <p className="text-[11px] font-bold text-muted uppercase tracking-wide">{label}</p>
        <p className="text-ink break-words">{children}</p>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: ProviderRequest['status'] }) {
  const cls =
    status === 'pending'
      ? 'bg-warning/15 text-warning'
      : status === 'approved'
      ? 'bg-success/15 text-success'
      : status === 'rejected'
      ? 'bg-danger/15 text-danger'
      : 'bg-muted/15 text-muted';
  const label =
    status === 'pending'
      ? 'Gözləyir'
      : status === 'approved'
      ? 'Təsdiqlənmiş'
      : status === 'rejected'
      ? 'İmtina'
      : 'Ləğv edildi';
  return (
    <span className={`text-xs font-bold px-2 py-0.5 rounded-md ${cls}`}>
      {label}
    </span>
  );
}

function DecisionModal({
  req,
  action,
  onClose,
  onDone,
}: {
  req: ProviderRequest;
  action: 'approve' | 'reject';
  onClose: () => void;
  onDone: () => void;
}) {
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const isApprove = action === 'approve';

  const handleSubmit = async () => {
    setSubmitting(true);
    try {
      if (isApprove) {
        const { error } = await supabase.rpc('admin_approve_provider_request', {
          p_request_id: req.id,
          p_note: note.trim() || null,
        });
        if (error) throw error;
        message.success('Provayder təsdiqləndi');
        void refreshAdminAlerts();
      } else {
        if (!note.trim()) {
          message.warning('İmtina səbəbini qeyd edin');
          setSubmitting(false);
          return;
        }
        const { error } = await supabase.rpc('admin_reject_provider_request', {
          p_request_id: req.id,
          p_reason: note.trim(),
        });
        if (error) throw error;
        message.success('İmtina edildi');
        void refreshAdminAlerts();
      }
      onDone();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-card-lg max-h-[92vh] overflow-y-auto animate-slide-up p-5">
        <h2 className="text-lg font-extrabold text-ink mb-2">
          {isApprove ? 'Provayder təsdiqi' : 'Müraciəti imtina et'}
        </h2>
        <p className="text-sm text-muted mb-4">
          {isApprove ? (
            <>
              <span className="font-bold text-ink">
                {req.applicant?.name ?? req.applicant?.email ?? '—'}
              </span>{' '}
              provayder statusuna keçəcək.
            </>
          ) : (
            <>İmtina səbəbini qeyd edin — istifadəçiyə bildiriləcək.</>
          )}
        </p>

        <Textarea
          placeholder={
            isApprove ? 'Daxili qeyd (istəyə bağlı)' : 'İmtina səbəbi (məcburi)'
          }
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
        />

        <div className="flex gap-3 pt-4">
          <Button
            type="button"
            variant="outline"
            size="lg"
            fullWidth
            onClick={onClose}
            disabled={submitting}
          >
            Ləğv et
          </Button>
          <Button
            type="button"
            variant={isApprove ? 'primary' : 'danger'}
            size="lg"
            fullWidth
            loading={submitting}
            onClick={handleSubmit}
          >
            {isApprove ? 'Təsdiqlə' : 'İmtina et'}
          </Button>
        </div>
      </div>
    </div>
  );
}
