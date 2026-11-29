import { FormEvent, useEffect, useState } from 'react';
import {
  Briefcase,
  Cake,
  Check,
  CheckCircle2,
  Copy,
  Edit2,
  MapPin,
  Wallet,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Phone,
  ShieldCheck,
  Shuffle,
  Trash2,
  UserCog,
  X,
} from 'lucide-react';
import { message } from 'antd';
import { supabase, API_BASE_URL } from '../lib/supabase';
import {
  addEntry,
  fmtTimeAgo,
  generatePassword,
  getEntryForUser,
  type ResetEntry,
} from './passwordHistory';
import {
  Button,
  Card,
  Column,
  DataTable,
  Field,
  Input,
} from '../components/ui';
import AdminLayout from './AdminLayout';

interface UserProfile {
  id: string;
  email: string | null;
  name: string | null;
  role: string;
  phone_number: string | null;
  address: string | null;
  status: string | null;
  /** Hesabın aktivliyi (users.is_active) — blokun əsl mənbəyi */
  is_active?: boolean | null;
  is_verified: boolean | null;
  balance: number | null;
  // Provider wallet (provider_wallets cədvəlindən)
  wallet_balance?: number;
  wallet_locked?: number;
  avatar_url: string | null;
  created_at: string | null;
  rating: number | null;
  // RPC-dən gələn əlavə sahələr
  auth_email?: string | null;
  auth_meta?: Record<string, unknown> | null;
  provider?: string | null;
  // Pending provider request (inline)
  provider_request_id?: string | null;
  provider_request_created_at?: string | null;
}

const ROLE_OPTIONS = ['customer', 'provider', 'admin'];

export default function Users() {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<UserProfile | null>(null);
  const [newPassword, setNewPassword] = useState<UserProfile | null>(null);

  useEffect(() => {
    void load();
  }, []);

  const load = async () => {
    setLoading(true);
    try {
      // Pending provider müraciətlərini paralel yüklə
      const pendingReqsPromise = supabase
        .from('provider_requests')
        .select('id, user_id, created_at')
        .eq('status', 'pending');

      // 1. RPC ilə auth.users metadata-sını birgə yüklə
      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        'admin_list_users_with_meta',
      );

      let userList: UserProfile[];
      if (!rpcErr && rpcData) {
        userList = rpcData as UserProfile[];
      } else {
        // Fallback: yalnız profiles
        const { data, error } = await supabase
          .from('profiles')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(5000);
        if (error) throw error;
        userList = (data ?? []) as UserProfile[];
      }

      const { data: pendingReqs } = await pendingReqsPromise;
      const reqByUser: Record<string, { id: string; created_at: string }> = {};
      for (const r of (pendingReqs ?? []) as Array<{
        id: string;
        user_id: string;
        created_at: string;
      }>) {
        reqByUser[r.user_id] = { id: r.id, created_at: r.created_at };
      }

      // Provider wallet-lərini yüklə — yalnız yüklənmiş user-lərin id-ləri üçün
      const userIds = userList.map((u) => u.id);
      const { data: wallets } = userIds.length
        ? await supabase
            .from('provider_wallets')
            .select('provider_id, balance, locked_balance')
            .in('provider_id', userIds)
        : { data: [] };
      const walletByUser: Record<string, { balance: number; locked: number }> = {};
      for (const w of (wallets ?? []) as Array<{
        provider_id: string;
        balance: number | null;
        locked_balance: number | null;
      }>) {
        walletByUser[w.provider_id] = {
          balance: Number(w.balance ?? 0),
          locked: Number(w.locked_balance ?? 0),
        };
      }

      setUsers(
        userList.map((u) => ({
          ...u,
          provider_request_id: reqByUser[u.id]?.id ?? null,
          provider_request_created_at: reqByUser[u.id]?.created_at ?? null,
          wallet_balance: walletByUser[u.id]?.balance ?? 0,
          wallet_locked: walletByUser[u.id]?.locked ?? 0,
        })),
      );
    } catch (e) {
      message.error(`Yüklənmədi: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  const handleApproveProvider = async (user: UserProfile) => {
    if (!user.provider_request_id) return;
    if (
      !confirm(
        `${user.name ?? user.email ?? 'İstifadəçi'} xidmət verən statusuna keçəcək. Təsdiq edirsən?`,
      )
    )
      return;
    try {
      const { error } = await supabase.rpc('admin_approve_provider_request', {
        p_request_id: user.provider_request_id,
        p_note: null,
      });
      if (error) throw error;
      message.success('Xidmət verən təsdiqləndi');
      await load();
    } catch (e) {
      message.error(`Xəta: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleRejectProvider = async (user: UserProfile) => {
    if (!user.provider_request_id) return;
    const reason = window.prompt(
      `${user.name ?? user.email ?? 'İstifadəçi'} müraciətini imtina et. Səbəb:`,
      '',
    );
    if (reason === null) return;
    if (!reason.trim()) {
      message.warning('İmtina səbəbi məcburidir');
      return;
    }
    try {
      const { error } = await supabase.rpc('admin_reject_provider_request', {
        p_request_id: user.provider_request_id,
        p_reason: reason.trim(),
      });
      if (error) throw error;
      message.success('İmtina edildi');
      await load();
    } catch (e) {
      message.error(`Xəta: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleSave = async (updates: Partial<UserProfile>) => {
    if (!editing) return;
    try {
      // Role dəyişikliyi → SECURITY DEFINER funksiya çağır (audit log ilə)
      if (updates.role && updates.role !== editing.role) {
        const { error: rerror } = await supabase.rpc('admin_set_user_role', {
          p_target_user_id: editing.id,
          p_new_role: updates.role,
        });
        if (rerror) throw rerror;
      }

      // Digər sahələr — server funksiyası: giriş e-poçtu/telefonu da yenilənir,
      // status real bloka bağlıdır, balans dəyişdirilmir, audit log yazılır
      const { role: _omit, ...rest } = updates;
      void _omit;
      if (Object.keys(rest).length > 0) {
        const { error } = await supabase.rpc('admin_update_user', {
          p_user_id: editing.id,
          p_data: rest,
        });
        if (error) throw error;
      }

      message.success('Yeniləndi');
      setEditing(null);
      await load();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handleDelete = async (user: UserProfile) => {
    const typed = window.prompt(
      `${user.name ?? user.email ?? 'İstifadəçi'} hesabı tamamilə silinəcək (auth + profil).\n` +
        'Təsdiq üçün böyük hərflərlə "SİL" yazın:',
      '',
    );
    if (typed === null) return;
    if (typed.trim() !== 'SİL') {
      message.warning('Silmə təsdiqlənmədi — "SİL" yazılmalıdır');
      return;
    }
    try {
      const { data, error } = await supabase.rpc('admin_delete_user', {
        p_user_id: user.id,
      });
      if (error) throw error;
      const res = (data ?? {}) as {
        ok?: boolean;
        deleted?: boolean;
        banned?: boolean;
        error?: string;
      };
      if (!res.ok) {
        const errMap: Record<string, string> = {
          NOT_AUTHORIZED: 'Bu əməliyyat üçün icazəniz yoxdur',
          CANNOT_DELETE_SELF: 'Öz hesabınızı silə bilməzsiniz',
          ONLY_SUPERADMIN_DELETES_ADMINS:
            'Admin hesablarını yalnız superadmin silə bilər',
        };
        throw new Error(errMap[res.error ?? ''] ?? res.error ?? 'Silinmədi');
      }
      if (res.banned) {
        message.warning('Tarixçəsi olduğu üçün hesab bloklandı (silinmədi)');
      } else if (res.deleted) {
        message.success('Hesab silindi');
      }
      await load();
    } catch (e) {
      message.error(`Xəta: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const columns: Column<UserProfile>[] = [
    {
      key: 'user',
      header: 'İstifadəçi',
      cell: (u) => (
        <div className="flex items-center gap-2.5">
          {u.avatar_url ? (
            <img
              src={u.avatar_url}
              alt={u.name ?? ''}
              className="w-9 h-9 rounded-xl object-cover"
            />
          ) : (
            <div className="w-9 h-9 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center font-extrabold text-sm">
              {(u.name ?? u.email ?? '?')[0]?.toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-1 flex-wrap">
              <span className="font-bold text-ink truncate">
                {u.name ?? u.email ?? u.auth_email ?? u.phone_number ?? `ID: ${u.id.slice(0, 8)}`}
              </span>
              {u.is_verified && (
                <CheckCircle2 size={12} className="text-success shrink-0" />
              )}
              {u.provider && u.provider !== 'email' && (
                <span
                  className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md ${
                    u.provider === 'google'
                      ? 'bg-rose-50 text-rose-700'
                      : u.provider === 'phone'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-blue-50 text-blue-700'
                  }`}
                  title={`Qeydiyyat: ${u.provider}`}
                >
                  {u.provider}
                </span>
              )}
              {u.provider_request_id && (
                <span
                  className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-warning/15 text-warning"
                  title="Xidmət verən müraciəti gözləyir"
                >
                  PROVAYDER MÜRACİƏTİ
                </span>
              )}
            </div>
            <span className="text-xs text-muted truncate block">
              {u.email ?? u.auth_email ?? u.phone_number ?? '—'}
            </span>
          </div>
        </div>
      ),
      sortable: true,
      sortAccessor: (u) => (u.name ?? u.email ?? '').toLowerCase(),
    },
    {
      key: 'role',
      header: 'Rol',
      cell: (u) => <RoleBadge role={u.role} />,
      sortable: true,
      sortAccessor: (u) => u.role,
      width: '110px',
    },
    {
      key: 'status',
      header: 'Status',
      cell: (u) =>
        u.is_active === false ? (
          <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-danger/10 text-danger">
            Bloklanıb
          </span>
        ) : (
          <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-success/10 text-success">
            Aktiv
          </span>
        ),
      sortable: true,
      sortAccessor: (u) => (u.is_active === false ? 'blocked' : 'active'),
      width: '100px',
      hideOnMobile: true,
    },
    {
      key: 'balance',
      header: 'Balans',
      cell: (u) => {
        const role = (u.role ?? '').toLowerCase();
        const isProvider = role === 'provider' || role === 'pro' || role === 'seller';
        const customerBal = Number(u.balance ?? 0);
        const walletBal = isProvider ? Number(u.wallet_balance ?? 0) : 0;
        const walletLocked = isProvider ? Number(u.wallet_locked ?? 0) : 0;

        // ⚡ Əsas dəyər:
        //   • Provider → wallet balance (qazanc) — mobile ilə eyni
        //   • Customer/admin → profiles.balance (top-up)
        const main = isProvider ? walletBal : customerBal;
        // Subtitle yalnız provider üçün, əgər əlavə pul varsa
        const hasExtra = isProvider && (walletLocked > 0 || customerBal > 0);

        return (
          <div className="text-right">
            <div className="font-bold text-ink tabular-nums">
              {main.toFixed(2)} ₼
            </div>
            {hasExtra && (
              <div className="text-[11px] text-muted tabular-nums leading-tight mt-0.5">
                {walletLocked > 0 && (
                  <span className="text-warning" title="Escrow (kilidli)">
                    🔒 {walletLocked.toFixed(2)}
                  </span>
                )}
                {customerBal > 0 && (
                  <span className="ml-1" title="Customer top-up (ayrı hesab)">
                    👛 {customerBal.toFixed(2)}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      },
      sortable: true,
      sortAccessor: (u) => {
        const role = (u.role ?? '').toLowerCase();
        const isProvider =
          role === 'provider' || role === 'pro' || role === 'seller';
        return isProvider
          ? Number(u.wallet_balance ?? 0)
          : Number(u.balance ?? 0);
      },
      align: 'right',
      width: '150px',
      hideOnMobile: true,
    },
    {
      key: 'created',
      header: 'Qeydiyyat',
      cell: (u) =>
        u.created_at ? (
          <span className="text-xs text-muted">
            {(() => {
              // 29.11.2026 — brauzerin dil paketindən asılı deyil ("M11" çıxmır)
              const d = new Date(u.created_at);
              const p2 = (n: number) => String(n).padStart(2, '0');
              return `${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()}`;
            })()}
          </span>
        ) : (
          <span className="text-muted">—</span>
        ),
      sortable: true,
      sortAccessor: (u) => u.created_at ?? '',
      width: '120px',
      hideOnMobile: true,
    },
    {
      key: 'actions',
      header: '',
      cell: (u) => (
        <div className="flex items-center justify-end gap-1">
          {u.provider_request_id && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleApproveProvider(u);
                }}
                className="w-8 h-8 rounded-lg bg-success/10 hover:bg-success/20 text-success flex items-center justify-center transition-colors"
                aria-label="Müraciəti təsdiqlə"
                title="Müraciəti təsdiqlə"
              >
                <Check size={16} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleRejectProvider(u);
                }}
                className="w-8 h-8 rounded-lg bg-danger/10 hover:bg-danger/20 text-danger flex items-center justify-center transition-colors"
                aria-label="Müraciəti imtina et"
                title="Müraciəti imtina et"
              >
                <X size={16} />
              </button>
              <span className="w-px h-5 bg-border mx-0.5" />
            </>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setNewPassword(u);
            }}
            className="w-8 h-8 rounded-lg hover:bg-surface-alt text-muted hover:text-brand-600 flex items-center justify-center transition-colors"
            aria-label="Parolu dəyişdir"
            title="Parolu dəyişdir"
          >
            <KeyRound size={16} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setEditing(u);
            }}
            className="w-8 h-8 rounded-lg hover:bg-surface-alt text-muted hover:text-brand-600 flex items-center justify-center transition-colors"
            aria-label="Redaktə"
          >
            <Edit2 size={16} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleDelete(u);
            }}
            className="w-8 h-8 rounded-lg hover:bg-red-50 text-muted hover:text-danger flex items-center justify-center transition-colors"
            aria-label="Sil"
          >
            <Trash2 size={16} />
          </button>
        </div>
      ),
      align: 'right',
      width: '180px',
    },
  ];

  return (
    <AdminLayout
      title="İstifadəçilər"
      subtitle={`${users.length} ümumi istifadəçi`}
    >
      <DataTable
        data={users}
        columns={columns}
        rowKey={(u) => u.id}
        loading={loading}
        searchKeys={['name', 'email', 'phone_number']}
        searchPlaceholder="Ad, email və ya telefon..."
        pageSize={25}
        emptyTitle="İstifadəçi tapılmadı"
      />

      {editing && (
        <EditModal
          user={editing}
          onClose={() => setEditing(null)}
          onSave={handleSave}
        />
      )}

      {newPassword && (
        <ChangePasswordModal
          user={newPassword}
          onClose={() => setNewPassword(null)}
        />
      )}
    </AdminLayout>
  );
}

function RoleBadge({ role }: { role: string }) {
  const map: Record<string, { bg: string; text: string }> = {
    admin: { bg: 'bg-danger/10', text: 'text-danger' },
    master: { bg: 'bg-violet-100', text: 'text-violet-700' },
    superadmin: { bg: 'bg-amber-100', text: 'text-amber-800' },
    provider: { bg: 'bg-brand-50', text: 'text-brand-700' },
    customer: { bg: 'bg-surface-alt', text: 'text-ink-soft' },
  };
  const meta = map[role] ?? map.customer;
  return (
    <span
      className={`text-xs font-bold px-2 py-0.5 rounded-md ${meta.bg} ${meta.text}`}
    >
      {role}
    </span>
  );
}

type EditPayload = Partial<UserProfile> & Record<string, unknown>;

interface FullProfile {
  birth_date: string | null;
  company_name: string | null;
  experience_years: number | null;
  specialties: string[] | null;
  avatar_url: string | null;
  address: string | null;
  balance: number | null;
}

function EditModal({
  user,
  onClose,
  onSave,
}: {
  user: UserProfile;
  onClose: () => void;
  onSave: (data: EditPayload) => Promise<void>;
}) {
  // UUID-yə bənzəyən ad-ları boş göstər (köhnə handle_new_user bug-ından qalan)
  const initialName = user.name && user.name !== user.id ? user.name : '';
  const initialEmail = user.email ?? user.auth_email ?? '';
  const initialStatus = user.is_active === false ? 'blocked' : 'active';
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail);
  const [phone, setPhone] = useState(user.phone_number ?? '');
  const [address, setAddress] = useState(user.address ?? '');
  const [birthDate, setBirthDate] = useState('');
  const [company, setCompany] = useState('');
  const [experience, setExperience] = useState('');
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [role, setRole] = useState(user.role);
  const [status, setStatus] = useState(initialStatus);
  const [full, setFull] = useState<FullProfile | null>(null);
  const [categories, setCategories] = useState<{ id: string; label: string }[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // master/superadmin rolları UI-dan dəyişdirilmir (təsadüfi demote qarşısı)
  const isProtectedRole = user.role === 'master' || user.role === 'superadmin';

  // Siyahı yalnız əsas sahələri gətirir — tam profil açılanda yüklənir
  useEffect(() => {
    void (async () => {
      const [{ data: prof }, { data: cats }] = await Promise.all([
        supabase
          .from('profiles')
          .select(
            'birth_date, company_name, experience_years, specialties, avatar_url, address, balance',
          )
          .eq('id', user.id)
          .maybeSingle(),
        supabase.from('service_categories').select('id, label').order('sort_order'),
      ]);
      const p = (prof ?? null) as FullProfile | null;
      setFull(p);
      setCategories((cats ?? []) as { id: string; label: string }[]);
      if (p) {
        setBirthDate(p.birth_date ? p.birth_date.slice(0, 10) : '');
        setCompany(p.company_name ?? '');
        setExperience(p.experience_years ? String(p.experience_years) : '');
        setSpecialties(p.specialties ?? []);
        setAddress(p.address ?? user.address ?? '');
      }
    })();
  }, [user.id, user.address]);

  const catName = (s: string) => categories.find((c) => c.id === s || c.label === s)?.label;
  const hasSpecialty = (c: { id: string; label: string }) =>
    specialties.includes(c.id) || specialties.includes(c.label);
  const toggleSpecialty = (c: { id: string; label: string }) =>
    setSpecialties((prev) =>
      hasSpecialty(c) ? prev.filter((x) => x !== c.id && x !== c.label) : [...prev, c.id],
    );
  // Silinmiş kateqoriyalar və ya köhnə mətn dəyərləri — silinə bilsin deyə göstərilir
  const unknownSpecialties = specialties.filter((s) => !catName(s));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // Yalnız dəyişən sahələr göndərilir
    const diff: EditPayload = {};
    if (name.trim() !== initialName) diff.name = name.trim();
    if (email.trim().toLowerCase() !== initialEmail.toLowerCase()) diff.email = email.trim() || null;
    if (phone.trim() !== (user.phone_number ?? '')) diff.phone = phone.trim() || null;
    if (full) {
      if (address.trim() !== (full.address ?? '')) diff.address = address.trim() || null;
      if (birthDate !== (full.birth_date ? full.birth_date.slice(0, 10) : ''))
        diff.birth_date = birthDate || null;
      if (company.trim() !== (full.company_name ?? '')) diff.company_name = company.trim() || null;
      const exp = experience.trim() === '' ? 0 : Number(experience);
      if (exp !== (full.experience_years ?? 0)) diff.experience_years = exp;
      const before = JSON.stringify([...(full.specialties ?? [])].sort());
      if (JSON.stringify([...specialties].sort()) !== before) diff.specialties = specialties;
      if (removeAvatar && full.avatar_url) diff.avatar_url = null;
    }
    if (status !== initialStatus) diff.status = status;
    if (role !== user.role) diff.role = role;
    if (Object.keys(diff).length === 0) {
      onClose();
      return;
    }
    setSubmitting(true);
    try {
      await onSave(diff);
    } finally {
      setSubmitting(false);
    }
  };

  const selectCls =
    'w-full pl-12 pr-4 py-4 rounded-2xl bg-surface-alt border-[1.5px] border-border focus:border-brand-600 outline-none text-[15px] font-medium text-ink disabled:opacity-60 disabled:cursor-not-allowed';

  return (
    <ModalShell title="İstifadəçini redaktə et" onClose={onClose} wide>
      <form onSubmit={handleSubmit}>
        {/* Şəkil + balans (yalnız baxış) */}
        <div className="flex items-center gap-3 mb-4 p-3 rounded-2xl bg-surface-alt">
          {full?.avatar_url && !removeAvatar ? (
            <img src={full.avatar_url} alt="" className="w-14 h-14 rounded-2xl object-cover" />
          ) : (
            <div className="w-14 h-14 rounded-2xl bg-brand-50 text-brand-600 flex items-center justify-center font-extrabold text-xl">
              {(name || email || '?')[0]?.toUpperCase()}
            </div>
          )}
          <div className="flex-1 min-w-0">
            <p className="text-sm font-bold text-ink flex items-center gap-1.5">
              <Wallet size={14} className="text-muted" /> Balans:{' '}
              {Number(full?.balance ?? user.balance ?? 0).toFixed(2)} ₼
            </p>
            <p className="text-xs text-muted">
              Balans buradan dəyişdirilmir — Nağdlaşdırma bölməsindəki balans əməliyyatları ilə.
            </p>
          </div>
          {full?.avatar_url && (
            <button
              type="button"
              onClick={() => setRemoveAvatar((v) => !v)}
              className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold border ${
                removeAvatar
                  ? 'bg-danger/10 text-danger border-danger/30'
                  : 'bg-white text-ink-soft border-border hover:border-danger/40'
              }`}
            >
              {removeAvatar ? 'Şəkil silinəcək ✓' : 'Şəkli sil'}
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
          <Field label="Ad Soyad" icon={<UserCog size={20} />}>
            <Input hasIcon value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="E-poçt" hint="Giriş e-poçtu da dəyişir" icon={<Mail size={20} />}>
            <Input hasIcon type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Telefon" hint="Giriş telefonu da dəyişir" icon={<Phone size={20} />}>
            <Input
              hasIcon
              type="tel"
              placeholder="+994 50 123 45 67"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <Field label="Doğum tarixi" icon={<Cake size={20} />}>
            <Input
              hasIcon
              type="date"
              value={birthDate}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setBirthDate(e.target.value)}
            />
          </Field>
          <Field label="Ünvan" icon={<MapPin size={20} />} className="sm:col-span-2">
            <Input hasIcon value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
          <Field
            label="Rol"
            hint={
              isProtectedRole
                ? 'master/superadmin rolu UI-dan dəyişdirilə bilməz'
                : 'Dəyişiklik audit log-a yazılır'
            }
            icon={<ShieldCheck size={20} />}
          >
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              disabled={isProtectedRole}
              className={selectCls}
            >
              {(ROLE_OPTIONS.includes(user.role) ? ROLE_OPTIONS : [user.role, ...ROLE_OPTIONS]).map(
                (r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ),
              )}
            </select>
          </Field>
          <Field
            label="Status"
            hint={status === 'blocked' ? 'Bloklanan hesab daxil ola və işləyə bilmir' : undefined}
            icon={<Check size={20} />}
          >
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={selectCls}>
              <option value="active">Aktiv</option>
              <option value="blocked">Bloklanıb</option>
            </select>
          </Field>
          <Field label="Şirkət" icon={<Briefcase size={20} />}>
            <Input hasIcon value={company} onChange={(e) => setCompany(e.target.value)} />
          </Field>
          <Field label="Təcrübə (il)" icon={<Briefcase size={20} />}>
            <Input
              hasIcon
              type="number"
              min={0}
              max={80}
              value={experience}
              onChange={(e) => setExperience(e.target.value)}
            />
          </Field>
        </div>

        <div className="mb-4">
          <p className="mb-1.5 text-sm font-bold text-ink-soft">İxtisaslar (ustanın sahələri)</p>
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => {
              const on = hasSpecialty(c);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggleSpecialty(c)}
                  className={`px-3 py-1.5 rounded-xl text-sm font-bold border transition-all ${
                    on
                      ? 'bg-brand-600 text-white border-brand-600'
                      : 'bg-white text-ink-soft border-border hover:border-brand-300'
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
            {unknownSpecialties.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSpecialties((prev) => prev.filter((x) => x !== s))}
                className="px-3 py-1.5 rounded-xl text-sm font-bold border bg-surface-alt text-muted border-border"
                title="Kateqoriya tapılmadı — silmək üçün basın"
              >
                {/^[0-9a-f-]{36}$/i.test(s) ? 'Silinmiş kateqoriya' : s} ✕
              </button>
            ))}
          </div>
        </div>

        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            size="lg"
            fullWidth
            onClick={onClose}
            disabled={submitting}
          >
            Ləğv
          </Button>
          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
            Yadda saxla
          </Button>
        </div>
      </form>
    </ModalShell>
  );
}

function ChangePasswordModal({
  user,
  onClose,
}: {
  user: UserProfile;
  onClose: () => void;
}) {
  const [pwd, setPwd] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [lastEntry, setLastEntry] = useState<ResetEntry | null>(null);
  const [revealLast, setRevealLast] = useState(false);

  // Açılanda bu istifadəçi üçün son set edilmiş parolu yoxla (24 saatlıq pəncərə)
  useEffect(() => {
    setLastEntry(getEntryForUser(user.id));
  }, [user.id]);

  function fillGenerated() {
    const next = generatePassword();
    setPwd(next);
    setConfirm(next);
    setShowPwd(true);
  }

  function copyText(text: string) {
    navigator.clipboard.writeText(text);
    message.success('Kopyalandı');
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (pwd.length < 6) {
      message.error('Minimum 6 simvol');
      return;
    }
    if (pwd !== confirm) {
      message.error('Parollar uyğun gəlmir');
      return;
    }
    setSubmitting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Sessiya tapılmadı');

      const url = `${API_BASE_URL}/functions/v1/admin-change-password`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ user_id: user.id, new_password: pwd }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result?.error ?? 'Parol dəyişmədi');

      // localStorage tarixçəsinə əlavə et
      addEntry({
        userId: user.id,
        displayName: user.name ?? user.email ?? user.id.slice(0, 8),
        email: user.email,
        password: pwd,
        setAt: Date.now(),
      });
      setLastEntry({
        userId: user.id,
        displayName: user.name ?? user.email ?? user.id.slice(0, 8),
        email: user.email,
        password: pwd,
        setAt: Date.now(),
      });

      message.success('Parol yeniləndi və 24 saat tarixçədə saxlandı');
      // Modal-ı bağlamırıq ki, admin yeni parolu kopyalaya bilsin
      setPwd('');
      setConfirm('');
      setRevealLast(true);
    } catch (e) {
      message.error(`Xəta: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell title="Parolu dəyişdir" onClose={onClose}>
      <p className="mb-4 text-sm text-muted">
        <span className="font-bold text-ink">{user.name ?? user.email}</span>{' '}
        üçün yeni parol təyin edin.
      </p>

      {/* Köhnə (admin tərəfindən təyin edilmiş) parol — 24 saatlıq pəncərə */}
      {lastEntry && (
        <div className="mb-4 rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-bold text-amber-800">
              📌 Mənim əvvəlcə təyin etdiyim parol
            </p>
            <span className="text-[11px] font-bold text-amber-700">
              {fmtTimeAgo(lastEntry.setAt)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <code
              className={`flex-1 font-mono text-sm rounded-lg px-3 py-2 border ${
                revealLast
                  ? 'bg-white border-amber-300 text-ink'
                  : 'bg-white border-amber-200 text-muted'
              } select-all`}
            >
              {revealLast ? lastEntry.password : '••••••••••••'}
            </code>
            <button
              type="button"
              onClick={() => setRevealLast((v) => !v)}
              className="p-2 rounded-lg bg-white border border-amber-200 text-amber-700 hover:bg-amber-100"
              title={revealLast ? 'Gizlət' : 'Göstər'}
            >
              {revealLast ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
            <button
              type="button"
              onClick={() => copyText(lastEntry.password)}
              className="p-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white"
              title="Kopyala"
            >
              <Copy size={14} />
            </button>
          </div>
          <p className="text-[11px] text-amber-700 mt-2 italic">
            Yalnız bu brauzerdə görünür · 24 saat sonra avtomatik silinir
          </p>
        </div>
      )}

      {/* Generate düyməsi */}
      <button
        type="button"
        onClick={fillGenerated}
        className="mb-4 w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-violet-50 border border-violet-200 text-violet-700 font-bold text-sm hover:bg-violet-100"
      >
        <Shuffle size={14} /> Təhlükəsiz parol generate et
      </button>

      <form onSubmit={handleSubmit}>
        <Field label="Yeni parol" icon={<KeyRound size={20} />}>
          <Input
            hasIcon
            type={showPwd ? 'text' : 'password'}
            placeholder="Min. 6 simvol"
            value={pwd}
            onChange={(e) => setPwd(e.target.value)}
          />
        </Field>
        <Field label="Təkrar daxil et" icon={<KeyRound size={20} />}>
          <Input
            hasIcon
            type={showPwd ? 'text' : 'password'}
            placeholder="Eyni parol"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>
        <div className="flex gap-3">
          <Button
            type="button"
            variant="outline"
            size="lg"
            fullWidth
            onClick={onClose}
            disabled={submitting}
          >
            Ləğv
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="lg"
            fullWidth
            loading={submitting}
          >
            Yenilə
          </Button>
        </div>
      </form>
    </ModalShell>
  );
}

function ModalShell({
  title,
  onClose,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <Card
        variant="elevated"
        padding="lg"
        className={`w-full ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'} max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl animate-slide-up`}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-extrabold text-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-surface-alt hover:bg-border text-muted flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </Card>
    </div>
  );
}
