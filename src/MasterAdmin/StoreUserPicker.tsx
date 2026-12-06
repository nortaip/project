import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Search, UserPlus, UserRound, Users, X } from 'lucide-react';
import { storeRpc } from '../lib/store';

/** Mağaza paneli hesabı: mövcud istifadəçini siyahıdan seç və ya yeni hesab yarat. */
export interface PickUser {
  id: string;
  email: string | null;
  name: string;
  phone: string | null;
  avatar_url: string | null;
  role: string;
  is_member: boolean;
  stores: number;
}

export interface OwnerValue {
  mode: 'existing' | 'new';
  user: PickUser | null;
  email: string;
  password: string;
  name: string;
}

export const emptyOwner = (): OwnerValue => ({ mode: 'existing', user: null, email: '', password: '', name: '' });

/** Formada nə isə seçilib/yazılıbmı */
export const ownerFilled = (v: OwnerValue) => (v.mode === 'existing' ? !!v.user : v.email.trim().includes('@'));

/** admin_store_set_owner arqumentləri */
export const ownerArgs = (v: OwnerValue): Record<string, unknown> =>
  v.mode === 'existing' && v.user
    ? { p_user_id: v.user.id }
    : { p_email: v.email.trim(), p_password: v.password || null, p_name: v.name || null };

const ROLE: Record<string, string> = { customer: 'Müştəri', provider: 'Usta', admin: 'Admin', superadmin: 'Admin' };

const inputCls =
  'w-full px-4 py-2.5 rounded-xl bg-surface-alt border-[1.5px] border-border outline-none text-[15px] text-ink focus:border-brand-600';

function Avatar({ u, size = 36 }: { u: PickUser; size?: number }) {
  const letter = (u.name || u.email || u.phone || '?').trim().charAt(0).toUpperCase();
  return u.avatar_url?.startsWith('http') ? (
    <img src={u.avatar_url} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} />
  ) : (
    <span
      className="rounded-full bg-brand-50 text-brand-600 font-extrabold flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      {letter}
    </span>
  );
}

const contact = (u: PickUser) => [u.email, u.phone].filter(Boolean).join(' · ') || '—';

export default function StoreUserPicker({
  value,
  onChange,
  storeId,
}: {
  value: OwnerValue;
  onChange: (v: OwnerValue) => void;
  /** verilərsə, artıq bu mağazanın üzvü olanlar seçilmir */
  storeId?: string;
}) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<PickUser[] | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const set = (patch: Partial<OwnerValue>) => onChange({ ...value, ...patch });

  useEffect(() => {
    if (value.mode !== 'existing' || value.user) return;
    const my = ++seq.current;
    setLoading(true);
    const t = window.setTimeout(() => {
      storeRpc<PickUser[]>('admin_store_user_search', {
        p_query: q.trim() || null,
        p_store_id: storeId ?? null,
        p_limit: 20,
      })
        .then((r) => my === seq.current && setRows(r))
        .catch(() => my === seq.current && setRows([]))
        .finally(() => my === seq.current && setLoading(false));
    }, 250);
    return () => window.clearTimeout(t);
  }, [q, storeId, value.mode, value.user]);

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-surface-alt">
        {(
          [
            ['existing', 'İstifadəçi seç', <Users key="i" size={15} />],
            ['new', 'Yeni hesab', <UserPlus key="i" size={15} />],
          ] as const
        ).map(([m, label, icon]) => (
          <button
            key={m}
            type="button"
            onClick={() => set({ mode: m })}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-1 rounded-lg text-sm font-bold whitespace-nowrap ${
              value.mode === m ? 'bg-white text-brand-700 shadow-sm' : 'text-muted hover:text-ink'
            }`}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>

      {value.mode === 'existing' ? (
        value.user ? (
          <div className="flex items-center gap-3 p-3 rounded-xl border-[1.5px] border-brand-200 bg-brand-50/50">
            <Avatar u={value.user} />
            <div className="flex-1 min-w-0">
              <p className="font-bold text-ink truncate">{value.user.name || value.user.email || value.user.phone}</p>
              <p className="text-xs text-muted truncate">{contact(value.user)}</p>
            </div>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-white text-ink-soft">
              {ROLE[value.user.role] ?? value.user.role}
            </span>
            <button
              type="button"
              onClick={() => set({ user: null })}
              className="p-1.5 rounded-lg text-muted hover:bg-white hover:text-ink"
              title="Başqasını seç"
            >
              <X size={16} />
            </button>
          </div>
        ) : (
          <>
            <div className="relative">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                className={`${inputCls} pl-10`}
                placeholder="Ad, e-poçt və ya telefonla axtar"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              {loading && <Loader2 size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-muted" />}
            </div>
            <div className="max-h-64 overflow-y-auto rounded-xl border border-border divide-y divide-border">
              {rows === null ? (
                <p className="p-3 text-sm text-muted">Yüklənir...</p>
              ) : rows.length === 0 ? (
                <div className="p-3 text-sm text-muted">
                  Heç kim tapılmadı.{' '}
                  <button type="button" className="font-bold text-brand-600" onClick={() => set({ mode: 'new', email: q.includes('@') ? q.trim() : value.email })}>
                    Yeni hesab yarat
                  </button>
                </div>
              ) : (
                rows.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    disabled={u.is_member}
                    onClick={() => set({ user: u })}
                    className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-surface-alt disabled:opacity-60 disabled:hover:bg-transparent"
                  >
                    <Avatar u={u} size={32} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-ink truncate">{u.name || u.email || u.phone || 'Adsız'}</p>
                      <p className="text-xs text-muted truncate">{contact(u)}</p>
                    </div>
                    {u.is_member ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                        <Check size={12} /> Artıq üzvdür
                      </span>
                    ) : (
                      <span className="flex flex-col items-end gap-0.5">
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-surface-alt text-ink-soft">
                          {ROLE[u.role] ?? u.role}
                        </span>
                        {u.stores > 0 && <span className="text-[10px] text-muted">{u.stores} mağazada</span>}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          </>
        )
      ) : (
        <>
          <input className={inputCls} type="email" placeholder="E-poçt" value={value.email} onChange={(e) => set({ email: e.target.value })} />
          <div className="grid grid-cols-2 gap-2">
            <input className={inputCls} type="text" placeholder="Şifrə (min. 8)" value={value.password} onChange={(e) => set({ password: e.target.value })} />
            <input className={inputCls} placeholder="Ad (istəyə bağlı)" value={value.name} onChange={(e) => set({ name: e.target.value })} />
          </div>
          <p className="text-xs text-muted flex items-start gap-1.5">
            <UserRound size={13} className="mt-0.5 shrink-0" />
            E-poçt artıq qeydiyyatdadırsa şifrə lazım deyil — mövcud hesaba giriş verilir.
          </p>
        </>
      )}
    </div>
  );
}
