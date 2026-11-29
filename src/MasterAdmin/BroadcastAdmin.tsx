import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  FlaskConical,
  Link2,
  Megaphone,
  MessageCircle,
  Pause,
  Play,
  RefreshCw,
  Send,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Button, Card, EmptyState } from '../components/ui';
import AdminLayout from './AdminLayout';

/**
 * Admin → Toplu mesaj. Seçilmiş istifadəçilərə tətbiqə push bildiriş və/və ya
 * WhatsApp (öz botumuz) ilə mesaj. Backend: app/services/broadcast.py.
 */

type Channel = 'push' | 'whatsapp';
type Role = 'all' | 'customer' | 'provider' | 'none';
type Activity = 'any' | 'active_7' | 'active_30' | 'inactive_30';

interface Preview {
  users: number;
  push: { recipients: number; with_device: number; notifications_off: number };
  whatsapp: { recipients: number; from_users: number; manual: number; manual_invalid: number };
  sample: string[];
  bot?: { enabled: boolean; status: string | null; daily_cap: number | null };
}

interface Broadcast {
  id: string;
  created_at: string;
  finished_at: string | null;
  title: string;
  body: string;
  link: string | null;
  channels: Channel[];
  audience: { role?: Role; activity?: Activity; categories?: string[]; manual_phones?: number; none?: boolean };
  status: 'sending' | 'done' | 'cancelled' | 'failed';
  error: string | null;
  created_by_name: string | null;
  push: { total: number; done: number; stalled: boolean };
  whatsapp: { total: number; sent: number; failed: number; status: string | null; jobs: number };
}

const TITLE_MAX = 120;
const BODY_MAX = 1000;

const ROLE_OPTS: { v: Role; label: string }[] = [
  { v: 'all', label: 'Hamısı' },
  { v: 'customer', label: 'Müştərilər' },
  { v: 'provider', label: 'Ustalar' },
  { v: 'none', label: 'Yalnız əl ilə nömrələr' },
];
const ACTIVITY_OPTS: { v: Activity; label: string }[] = [
  { v: 'any', label: 'Fərqi yoxdur' },
  { v: 'active_7', label: 'Son 7 gündə aktiv' },
  { v: 'active_30', label: 'Son 30 gündə aktiv' },
  { v: 'inactive_30', label: '30+ gündür girməyənlər' },
];
const BOT_STATUS: Record<string, { label: string; cls: string }> = {
  connected: { label: 'Qoşulub', cls: 'bg-success/10 text-success' },
  qr: { label: 'QR gözləyir — paneldə nömrəni qoşun', cls: 'bg-warning/10 text-warning' },
  connecting: { label: 'Qoşulur…', cls: 'bg-warning/10 text-warning' },
  reconnecting: { label: 'Yenidən qoşulur…', cls: 'bg-warning/10 text-warning' },
};
const WA_STATUS: Record<string, string> = {
  scheduled: 'planlaşdırılıb',
  queued: 'növbədə',
  running: 'göndərilir',
  paused: 'dayandırılıb',
  done: 'bitdi',
  cancelled: 'ləğv edildi',
  failed: 'alınmadı',
};

const pad = (n: number) => String(n).padStart(2, '0');
const fmtDateTime = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const errText = (e: unknown) =>
  e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e);

export default function BroadcastAdmin() {
  const [channels, setChannels] = useState<Channel[]>(['push']);
  const [role, setRole] = useState<Role>('all');
  const [activity, setActivity] = useState<Activity>('any');
  const [cats, setCats] = useState<string[]>([]);
  const [phones, setPhones] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [link, setLink] = useState('');
  const [categories, setCategories] = useState<{ id: string; label: string }[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [history, setHistory] = useState<Broadcast[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [testing, setTesting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const wa = channels.includes('whatsapp');
  const push = channels.includes('push');
  const audience = useMemo(
    () => ({ role: role === 'none' ? 'all' : role, activity, categories: cats, none: role === 'none' }),
    [role, activity, cats],
  );

  useEffect(() => {
    void supabase
      .from('service_categories')
      .select('id, label')
      .order('sort_order')
      .then(({ data }) => setCategories((data ?? []) as { id: string; label: string }[]));
  }, []);

  // "Yalnız əl ilə nömrələr" yalnız WhatsApp ilə mümkündür
  useEffect(() => {
    if (role === 'none' && !wa) setChannels((c) => (c.includes('whatsapp') ? c : [...c, 'whatsapp']));
  }, [role, wa]);

  // Alıcı sayları — seçim dəyişəndə (bir az gözləyib)
  useEffect(() => {
    if (channels.length === 0) {
      setPreview(null);
      return;
    }
    setPreviewing(true);
    const t = setTimeout(async () => {
      const { data, error } = await supabase.rpc('admin_broadcast_preview', {
        p_audience: audience,
        p_channels: channels,
        p_phones: wa ? phones : null,
      });
      setPreviewing(false);
      if (error) message.error(errText(error));
      else setPreview(data as Preview);
    }, 400);
    return () => clearTimeout(t);
  }, [audience, channels, phones, wa]);

  const loadHistory = useCallback(async () => {
    const { data, error } = await supabase.rpc('admin_broadcast_list', { p_limit: 30 });
    if (error) message.error(errText(error));
    else setHistory((data ?? []) as Broadcast[]);
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Gedən göndəriş varsa tarixçə 10 saniyədən bir yenilənir
  const anySending = history.some((h) => h.status === 'sending');
  useEffect(() => {
    if (!anySending) return;
    const t = setInterval(() => void loadHistory(), 10000);
    return () => clearInterval(t);
  }, [anySending, loadHistory]);

  const toggleChannel = (c: Channel) =>
    setChannels((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]));
  const toggleCat = (id: string) =>
    setCats((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const insertName = () => {
    const el = bodyRef.current;
    const token = '{{name}}';
    if (!el) return setBody((b) => b + token);
    const s = el.selectionStart ?? body.length;
    const e = el.selectionEnd ?? body.length;
    const next = body.slice(0, s) + token + body.slice(e);
    setBody(next.slice(0, BODY_MAX));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(s + token.length, s + token.length);
    });
  };

  const pushCount = push ? preview?.push.recipients ?? 0 : 0;
  const waCount = wa ? preview?.whatsapp.recipients ?? 0 : 0;
  const total = pushCount + waCount;
  const textOk = title.trim().length > 0 && body.trim().length >= 2;
  const linkOk = !link.trim() || /^(https?:\/\/|\/)/.test(link.trim());
  const botDown = wa && preview?.bot && (!preview.bot.enabled || preview.bot.status !== 'connected');
  const canSend = channels.length > 0 && textOk && linkOk && total > 0 && !previewing;
  const waDays = preview?.bot?.daily_cap && waCount ? Math.ceil(waCount / preview.bot.daily_cap) : null;
  const previewName = preview?.sample?.[0]?.split(' ')[0] ?? 'Aysel';
  const rendered = body.replace(/\{\{\s*name\s*\}\}/g, previewName);

  const sendTest = async () => {
    if (!textOk || !linkOk) return message.warning('Başlıq və mətni yazın');
    setTesting(true);
    const { data, error } = await supabase.rpc('admin_broadcast_test', {
      p_title: title,
      p_body: body,
      p_channels: channels,
      p_link: link.trim() || null,
    });
    setTesting(false);
    if (error) return message.error(errText(error));
    const r = data as { push?: string; whatsapp?: string };
    if (r.push === 'sent') message.success('Test bildirişi sizə göndərildi');
    if (r.whatsapp === 'sent') message.success('Test WhatsApp mesajı sizə göndərildi');
    else if (r.whatsapp) message.warning(`WhatsApp: ${r.whatsapp}`);
  };

  const send = async () => {
    setSending(true);
    const { error } = await supabase.rpc('admin_broadcast_send', {
      p_title: title,
      p_body: body,
      p_channels: channels,
      p_audience: audience,
      p_phones: wa ? phones : null,
      p_link: link.trim() || null,
    });
    setSending(false);
    setConfirm(false);
    if (error) return message.error(errText(error));
    message.success('Toplu mesaj göndərilməyə başladı');
    setTitle('');
    setBody('');
    setLink('');
    setPhones('');
    void loadHistory();
  };

  const control = async (b: Broadcast, action: 'pause' | 'resume' | 'cancel') => {
    if (action === 'cancel' && !window.confirm('Göndəriş dayandırılsın? Qalan alıcılara getməyəcək.')) return;
    setBusyId(b.id);
    const { error } = await supabase.rpc('admin_broadcast_control', { p_id: b.id, p_action: action });
    setBusyId(null);
    if (error) message.error(errText(error));
    void loadHistory();
  };

  const chip = (on: boolean) =>
    `px-3 py-1.5 rounded-xl text-sm font-bold border transition-all ${
      on ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-ink-soft border-border hover:border-brand-300'
    }`;
  const inputCls =
    'w-full px-4 py-3 rounded-2xl bg-surface-alt border-[1.5px] border-border outline-none text-[15px] text-ink focus:border-brand-600';

  return (
    <AdminLayout title="Toplu mesaj" subtitle="İstifadəçilərə push bildiriş və WhatsApp ilə toplu mesaj">
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_380px] gap-5">
        {/* ── Forma ── */}
        <Card variant="default" padding="lg" className="space-y-6">
          <section>
            <h3 className="text-sm font-extrabold text-ink mb-2">1. Kanal</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <ChannelCard
                on={push}
                onClick={() => toggleChannel('push')}
                icon={<Bell size={20} />}
                title="Tətbiqə bildiriş (push)"
                text="Pulsuz və dərhal çatır. Tətbiqdəki Bildirişlər siyahısına da düşür."
                disabled={role === 'none'}
              />
              <ChannelCard
                on={wa}
                onClick={() => role !== 'none' && toggleChannel('whatsapp')}
                icon={<MessageCircle size={20} />}
                title="WhatsApp"
                text="Telefon nömrəsinə, öz botumuzla. Bot gündəlik limitlə, insan ritmində göndərir."
              />
            </div>
          </section>

          <section>
            <h3 className="text-sm font-extrabold text-ink mb-2">2. Kimə</h3>
            <div className="flex flex-wrap gap-2 mb-3">
              {ROLE_OPTS.map((o) => (
                <button key={o.v} type="button" className={chip(role === o.v)} onClick={() => setRole(o.v)}>
                  {o.label}
                </button>
              ))}
            </div>
            {role !== 'none' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                  <label className="block">
                    <span className="block mb-1 text-xs font-bold text-muted uppercase tracking-wide">Aktivlik</span>
                    <select
                      value={activity}
                      onChange={(e) => setActivity(e.target.value as Activity)}
                      className={inputCls}
                    >
                      {ACTIVITY_OPTS.map((o) => (
                        <option key={o.v} value={o.v}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="mb-1 text-xs font-bold text-muted uppercase tracking-wide">
                  Sahə (istəyə bağlı)
                </p>
                <p className="text-xs text-muted mb-2">
                  Ustalar — bu sahədə işləyənlər; müştərilər — bu sahədə sifariş verənlər.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((c) => (
                    <button key={c.id} type="button" className={chip(cats.includes(c.id))} onClick={() => toggleCat(c.id)}>
                      {c.label}
                    </button>
                  ))}
                </div>
              </>
            )}
            {wa && (
              <div className="mt-4">
                <span className="block mb-1 text-xs font-bold text-muted uppercase tracking-wide">
                  Əlavə nömrələr (WhatsApp, istəyə bağlı)
                </span>
                <textarea
                  rows={3}
                  value={phones}
                  onChange={(e) => setPhones(e.target.value)}
                  placeholder={'0501234567\n+994 55 123 45 67'}
                  className={inputCls}
                />
                <p className="text-xs text-muted mt-1">Hər sətirdə bir nömrə və ya vergüllə ayırın. Təkrarlar çıxarılır.</p>
              </div>
            )}
          </section>

          <section>
            <h3 className="text-sm font-extrabold text-ink mb-2">3. Mesaj</h3>
            <label className="block mb-3">
              <span className="block mb-1 text-xs font-bold text-muted uppercase tracking-wide">Başlıq</span>
              <input
                value={title}
                maxLength={TITLE_MAX}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Məs.: Bu həftə kombi təmirinə 20% endirim"
                className={inputCls}
              />
            </label>
            <label className="block">
              <span className="flex items-center justify-between mb-1">
                <span className="text-xs font-bold text-muted uppercase tracking-wide">Mətn</span>
                <button type="button" onClick={insertName} className="text-xs font-bold text-brand-600 hover:underline">
                  + alıcının adı
                </button>
              </span>
              <textarea
                ref={bodyRef}
                rows={5}
                value={body}
                maxLength={BODY_MAX}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Salam {{name}}! …"
                className={inputCls}
              />
              <span className="flex justify-between text-xs text-muted mt-1">
                <span>{'{{name}}'} — hər alıcının öz adı ilə əvəz olunur</span>
                <span>
                  {body.length}/{BODY_MAX}
                </span>
              </span>
            </label>
            <label className="block mt-3">
              <span className="block mb-1 text-xs font-bold text-muted uppercase tracking-wide">Link (istəyə bağlı)</span>
              <div className="relative">
                <Link2 size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  value={link}
                  onChange={(e) => setLink(e.target.value)}
                  placeholder="https://ellit.az/... və ya /order"
                  className={`${inputCls} pl-10 ${linkOk ? '' : 'border-danger'}`}
                />
              </div>
              {!linkOk && <p className="text-xs text-danger mt-1">Link https:// və ya / ilə başlamalıdır</p>}
            </label>
          </section>

          {(title || body) && (
            <section>
              <h3 className="text-sm font-extrabold text-ink mb-2">Necə görünəcək</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {push && (
                  <div className="rounded-2xl bg-surface-alt p-3">
                    <p className="text-[11px] font-bold text-muted mb-2 flex items-center gap-1">
                      <Smartphone size={12} /> Telefonda bildiriş
                    </p>
                    <div className="rounded-xl bg-white shadow-card p-3">
                      <p className="text-xs text-muted">Ellit · indi</p>
                      <p className="font-bold text-ink text-sm mt-0.5">{title || 'Başlıq'}</p>
                      <p className="text-sm text-ink-soft line-clamp-3 whitespace-pre-line">{rendered}</p>
                    </div>
                  </div>
                )}
                {wa && (
                  <div className="rounded-2xl bg-[#e7ded5] p-3">
                    <p className="text-[11px] font-bold text-[#54656f] mb-2 flex items-center gap-1">
                      <MessageCircle size={12} /> WhatsApp
                    </p>
                    <div className="rounded-xl bg-[#d9fdd3] p-3 text-sm text-[#111b21] whitespace-pre-line max-w-[95%]">
                      <b>{title || 'Başlıq'}</b>
                      {'\n'}
                      {rendered}
                      {link.trim().startsWith('http') && (
                        <>
                          {'\n'}
                          <span className="text-[#027eb5] underline">{link.trim()}</span>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </Card>

        {/* ── Alıcılar və göndərmə ── */}
        <div className="space-y-4 xl:sticky xl:top-4 self-start">
          <Card variant="elevated" padding="lg">
            <h3 className="text-sm font-extrabold text-ink mb-3 flex items-center gap-2">
              <Users size={16} /> Alıcılar
              {previewing && <RefreshCw size={14} className="animate-spin text-muted" />}
            </h3>
            {!preview || channels.length === 0 ? (
              <p className="text-sm text-muted">Kanal seçin.</p>
            ) : (
              <div className="space-y-3 text-sm">
                {role !== 'none' && (
                  <Row label="Seçimə uyğun istifadəçi" value={preview.users} strong />
                )}
                {push && (
                  <div className="rounded-xl bg-surface-alt p-3">
                    <Row label="Push bildiriş" value={preview.push.recipients} strong />
                    <p className="text-xs text-muted mt-1">
                      {preview.push.with_device} nəfərin telefonunda tətbiq qeydiyyatdadır — push dərhal çatır;
                      qalanları tətbiqi açanda Bildirişlərdə görəcək.
                      {preview.push.notifications_off > 0 &&
                        ` ${preview.push.notifications_off} nəfər bildirişləri söndürüb — onlara getmir.`}
                    </p>
                  </div>
                )}
                {wa && (
                  <div className="rounded-xl bg-surface-alt p-3">
                    <Row label="WhatsApp" value={preview.whatsapp.recipients} strong />
                    <p className="text-xs text-muted mt-1">
                      {preview.whatsapp.from_users} istifadəçi nömrəsi
                      {preview.whatsapp.manual > 0 && ` + ${preview.whatsapp.manual} əl ilə`}
                      {preview.whatsapp.from_users + preview.whatsapp.manual > preview.whatsapp.recipients &&
                        ' (təkrarlar çıxarıldı)'}
                      {preview.whatsapp.manual_invalid > 0 && (
                        <span className="text-danger"> · {preview.whatsapp.manual_invalid} yanlış nömrə</span>
                      )}
                    </p>
                    {preview.bot && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded-md ${
                            !preview.bot.enabled
                              ? 'bg-danger/10 text-danger'
                              : BOT_STATUS[preview.bot.status ?? '']?.cls ?? 'bg-danger/10 text-danger'
                          }`}
                        >
                          Bot:{' '}
                          {!preview.bot.enabled
                            ? 'serverdə qoşulmayıb'
                            : BOT_STATUS[preview.bot.status ?? '']?.label ?? preview.bot.status}
                        </span>
                        {waDays && waDays > 1 && (
                          <span className="text-xs font-bold text-warning flex items-center gap-1">
                            <Clock size={12} /> təxminən {waDays} gün çəkəcək ({preview.bot.daily_cap}/gün)
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {botDown && preview.bot?.enabled && (
                  <p className="text-xs text-warning flex items-start gap-1.5">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    Bot qoşulmayanda mesajlar növbədə gözləyir və qoşulan kimi gedir.
                  </p>
                )}
                {preview.sample.length > 0 && (
                  <p className="text-xs text-muted">Məs.: {preview.sample.join(', ')}…</p>
                )}
              </div>
            )}
            <div className="mt-5 space-y-2">
              <Button
                variant="primary"
                size="lg"
                fullWidth
                leftIcon={<Send size={18} />}
                disabled={!canSend || (wa && preview?.bot?.enabled === false)}
                onClick={() => setConfirm(true)}
              >
                Göndər
              </Button>
              <Button
                variant="outline"
                size="md"
                fullWidth
                leftIcon={<FlaskConical size={16} />}
                loading={testing}
                disabled={!textOk || !linkOk || channels.length === 0}
                onClick={sendTest}
              >
                Özümə test göndər
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {/* ── Tarixçə ── */}
      <div className="mt-8">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-extrabold text-ink flex items-center gap-2">
            <Megaphone size={18} /> Göndərilənlər
          </h2>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="text-sm font-bold text-brand-600 flex items-center gap-1 hover:underline"
          >
            <RefreshCw size={14} /> Yenilə
          </button>
        </div>
        {history.length === 0 ? (
          <EmptyState icon={<Megaphone size={28} />} title="Hələ toplu mesaj göndərilməyib" />
        ) : (
          <div className="space-y-3">
            {history.map((h) => (
              <HistoryCard key={h.id} b={h} busy={busyId === h.id} onControl={control} />
            ))}
          </div>
        )}
      </div>

      {confirm && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={(e) => e.target === e.currentTarget && !sending && setConfirm(false)}
        >
          <Card variant="elevated" padding="lg" className="w-full max-w-md">
            <h3 className="text-lg font-extrabold text-ink mb-2">Göndərilsin?</h3>
            <p className="text-sm text-ink-soft mb-3">“{title}”</p>
            <ul className="text-sm text-ink-soft space-y-1 mb-4">
              {push && (
                <li>
                  <Bell size={14} className="inline mr-1.5" />
                  {pushCount} nəfərə push bildiriş
                </li>
              )}
              {wa && (
                <li>
                  <MessageCircle size={14} className="inline mr-1.5" />
                  {waCount} nömrəyə WhatsApp{waDays && waDays > 1 ? ` (~${waDays} gün)` : ''}
                </li>
              )}
            </ul>
            <p className="text-xs text-muted mb-4">
              Göndərilən bildirişlər geri alınmır. WhatsApp göndərişini sonradan dayandırmaq olar.
            </p>
            <div className="flex gap-3">
              <Button variant="outline" size="lg" fullWidth disabled={sending} onClick={() => setConfirm(false)}>
                Ləğv
              </Button>
              <Button variant="primary" size="lg" fullWidth loading={sending} onClick={send}>
                Bəli, göndər
              </Button>
            </div>
          </Card>
        </div>
      )}
    </AdminLayout>
  );
}

function ChannelCard({
  on,
  onClick,
  icon,
  title,
  text,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  text: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`text-left rounded-2xl border-2 p-4 transition-all disabled:opacity-50 ${
        on ? 'border-brand-600 bg-brand-50/60' : 'border-border bg-white hover:border-brand-300'
      }`}
    >
      <span className="flex items-center justify-between">
        <span className={`flex items-center gap-2 font-extrabold ${on ? 'text-brand-700' : 'text-ink'}`}>
          {icon} {title}
        </span>
        <span
          className={`w-5 h-5 rounded-md border-2 flex items-center justify-center ${
            on ? 'bg-brand-600 border-brand-600 text-white' : 'border-border'
          }`}
        >
          {on && <CheckCircle2 size={14} />}
        </span>
      </span>
      <span className="block text-xs text-muted mt-1.5">{text}</span>
    </button>
  );
}

function Row({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-ink-soft">{label}</span>
      <span className={strong ? 'font-extrabold text-ink text-base' : 'text-ink'}>{value}</span>
    </div>
  );
}

function Progress({ done, total, tone = 'brand' }: { done: number; total: number; tone?: 'brand' | 'green' }) {
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return (
    <div className="h-2 rounded-full bg-surface-alt overflow-hidden">
      <div
        className={`h-full rounded-full ${tone === 'green' ? 'bg-emerald-500' : 'bg-brand-600'}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

const STATUS_BADGE: Record<Broadcast['status'], { label: string; cls: string }> = {
  sending: { label: 'Göndərilir', cls: 'bg-brand-50 text-brand-700' },
  done: { label: 'Bitdi', cls: 'bg-success/10 text-success' },
  cancelled: { label: 'Ləğv edildi', cls: 'bg-surface-alt text-muted' },
  failed: { label: 'Alınmadı', cls: 'bg-danger/10 text-danger' },
};

function HistoryCard({
  b,
  busy,
  onControl,
}: {
  b: Broadcast;
  busy: boolean;
  onControl: (b: Broadcast, action: 'pause' | 'resume' | 'cancel') => void;
}) {
  const st = STATUS_BADGE[b.status] ?? STATUS_BADGE.sending;
  const aud = b.audience ?? {};
  const audText = aud.none
    ? 'yalnız əl ilə nömrələr'
    : [
        ROLE_OPTS.find((o) => o.v === (aud.role ?? 'all'))?.label,
        aud.activity && aud.activity !== 'any' ? ACTIVITY_OPTS.find((o) => o.v === aud.activity)?.label : null,
        aud.categories?.length ? `${aud.categories.length} sahə` : null,
        aud.manual_phones ? `+${aud.manual_phones} nömrə` : null,
      ]
        .filter(Boolean)
        .join(' · ');
  const sending = b.status === 'sending';
  const waActive = sending && b.whatsapp.jobs > 0 && !['done', 'cancelled', 'failed'].includes(b.whatsapp.status ?? '');
  return (
    <Card variant="default" padding="md">
      <div className="flex flex-col md:flex-row md:items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-extrabold text-ink">{b.title}</h3>
            <span className={`text-xs font-bold px-2 py-0.5 rounded-md ${st.cls}`}>{st.label}</span>
          </div>
          <p className="text-xs text-muted mt-0.5">
            {fmtDateTime(b.created_at)} · {b.created_by_name ?? 'admin'} · {audText}
          </p>
          <p className="text-sm text-ink-soft mt-2 whitespace-pre-line line-clamp-3">{b.body}</p>
          {b.error && (
            <p className="text-xs text-danger mt-1 flex items-start gap-1">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" /> {b.error}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
            {b.channels.includes('push') && (
              <div>
                <p className="text-xs font-bold text-muted mb-1 flex items-center gap-1">
                  <Bell size={12} /> Push: {b.push.done}/{b.push.total}
                  {b.push.stalled && <span className="text-warning"> · yarımçıq qalıb</span>}
                </p>
                <Progress done={b.push.done} total={b.push.total} />
              </div>
            )}
            {b.channels.includes('whatsapp') && (
              <div>
                <p className="text-xs font-bold text-muted mb-1 flex items-center gap-1">
                  <MessageCircle size={12} /> WhatsApp: {b.whatsapp.sent}/{b.whatsapp.total}
                  {b.whatsapp.failed > 0 && <span className="text-danger"> · {b.whatsapp.failed} alınmadı</span>}
                  {b.whatsapp.status && <span> · {WA_STATUS[b.whatsapp.status] ?? b.whatsapp.status}</span>}
                </p>
                <Progress done={b.whatsapp.sent + b.whatsapp.failed} total={b.whatsapp.total} tone="green" />
              </div>
            )}
          </div>
        </div>
        {sending && (
          <div className="flex md:flex-col gap-2 shrink-0">
            {waActive && b.whatsapp.status !== 'paused' && (
              <Button size="sm" variant="outline" leftIcon={<Pause size={14} />} disabled={busy} onClick={() => onControl(b, 'pause')}>
                Dayandır
              </Button>
            )}
            {(b.whatsapp.status === 'paused' || b.push.stalled) && (
              <Button size="sm" variant="outline" leftIcon={<Play size={14} />} disabled={busy} onClick={() => onControl(b, 'resume')}>
                Davam et
              </Button>
            )}
            <Button size="sm" variant="ghost" leftIcon={<X size={14} />} disabled={busy} onClick={() => onControl(b, 'cancel')}>
              Ləğv et
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
