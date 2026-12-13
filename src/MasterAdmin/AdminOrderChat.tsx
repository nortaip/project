import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { message } from 'antd';
import { ExternalLink, Loader2, Phone, Send, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { refreshAdminAlerts } from './adminAlerts';

/* Admin sifarişin tərəfinə (müştəri və ya usta) yazır. Mesaj "Ellit Dəstək"
   adından istifadəçinin "Dəstək → Sifariş" söhbətinə düşür (telefonda push
   bildirişi ilə), cavabı burada və Dəstək çatı səhifəsində görünür.
   Backend: app/services/admin_order_chat.py */

interface ChatMessage {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
  read_at: string | null;
  from_support: boolean;
}

interface Thread {
  conversation_id: string | null;
  user: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    role: 'customer' | 'provider';
    accepted: boolean;
    offer_status: string | null;
  };
  order: { id: string; code: string; title: string; status: string | null };
  messages: ChatMessage[];
}

type RpcFn = (fn: string, args?: Record<string, unknown>) => Promise<{
  data: unknown;
  error: { message: string } | null;
}>;

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await (supabase.rpc as unknown as RpcFn)(fn, args);
  if (error) throw new Error(error.message || 'Xəta baş verdi');
  return data as T;
}

const time = (iso: string) => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export default function AdminOrderChat({
  opportunityId,
  userId,
  onClose,
}: {
  opportunityId: string;
  userId: string;
  onClose: () => void;
}) {
  const [t, setT] = useState<Thread | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const lastCount = useRef(0);

  const load = useCallback(async () => {
    try {
      const r = await call<Thread>('admin_order_chat_thread', {
        p_opportunity_id: opportunityId,
        p_user_id: userId,
      });
      setT(r);
      setError(null);
      if (r.messages.length !== lastCount.current) {
        lastCount.current = r.messages.length;
        // Pəncərə istifadəçinin mesajlarını oxunmuş edir — menyudakı
        // "Dəstək çatı" sayı da yenilənsin
        void refreshAdminAlerts();
        setTimeout(() => bottom.current?.scrollIntoView({ behavior: 'smooth' }), 30);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [opportunityId, userId]);

  useEffect(() => {
    void load();
    // İstifadəçinin cavabı gəlsin deyə pəncərə açıq ikən hər 5 s yenilə
    const id = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(id);
  }, [load]);

  useEffect(() => {
    // Escape əvvəlcə bu pəncərəni bağlasın (altındakı detallar açıq qalsın)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      await call('admin_order_chat_send', {
        p_opportunity_id: opportunityId,
        p_user_id: userId,
        p_body: body,
      });
      setText('');
      await load();
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const u = t?.user;
  const roleLabel = u?.role === 'customer' ? 'Müştəri' : u?.accepted ? 'Sifarişi qəbul edən usta' : 'Təklif verən usta';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="bg-white w-full sm:max-w-lg h-[88vh] sm:h-[80vh] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl">
        {/* Başlıq */}
        <div className="px-5 pt-4 pb-3 border-b border-border">
          <div className="flex items-start gap-3">
            <span className="w-11 h-11 rounded-full bg-brand-50 text-brand-600 font-extrabold flex items-center justify-center shrink-0 text-lg">
              {(u?.name || '?').charAt(0).toUpperCase()}
            </span>
            <div className="flex-1 min-w-0">
              <p className="font-extrabold text-ink truncate">{u?.name ?? 'Yüklənir...'}</p>
              {u && (
                <p className="text-xs text-muted flex flex-wrap items-center gap-x-2">
                  <span
                    className={`font-bold px-1.5 py-0.5 rounded-md ${
                      u.role === 'customer' ? 'bg-sky-50 text-sky-700' : 'bg-emerald-50 text-emerald-700'
                    }`}
                  >
                    {roleLabel}
                  </span>
                  {u.phone && (
                    <a href={`tel:${u.phone}`} className="inline-flex items-center gap-1 hover:text-brand-600">
                      <Phone size={11} /> {u.phone}
                    </a>
                  )}
                  {!u.phone && u.email && <span className="truncate">{u.email}</span>}
                </p>
              )}
            </div>
            <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-muted hover:bg-surface-alt" aria-label="Bağla">
              <X size={18} />
            </button>
          </div>
          {t && (
            <p className="mt-2 text-xs text-ink-soft truncate">
              📦 Sifariş <b>{t.order.code}</b> · {t.order.title}
            </p>
          )}
        </div>

        {/* Mesajlar */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2 bg-surface-alt/60">
          {error ? (
            <p className="text-sm text-red-600 p-3">{error}</p>
          ) : !t ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="animate-spin text-brand-600" />
            </div>
          ) : t.messages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center px-6">
              <p className="text-sm text-muted">
                Hələ yazışma yoxdur. Mesajınız istifadəçiyə bildiriş kimi və tətbiqdə
                <b> Dəstək → Sifariş</b> bölməsində <b>«Ellit Dəstək»</b> adından görünəcək.
              </p>
            </div>
          ) : (
            t.messages.map((m) => (
              <div key={m.id} className={`flex ${m.from_support ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm whitespace-pre-line break-words ${
                    m.from_support ? 'bg-brand-600 text-white rounded-br-md' : 'bg-white text-ink border border-border rounded-bl-md'
                  }`}
                >
                  {m.body}
                  <div className={`mt-1 text-[10px] text-right ${m.from_support ? 'text-white/70' : 'text-muted'}`}>
                    {m.from_support ? 'Ellit Dəstək · ' : ''}
                    {time(m.created_at)}
                    {m.from_support && m.read_at ? ' · oxunub' : ''}
                  </div>
                </div>
              </div>
            ))
          )}
          <div ref={bottom} />
        </div>

        {/* Yazmaq */}
        <div className="p-3 border-t border-border bg-white">
          <div className="flex items-end gap-2">
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={2}
              maxLength={2000}
              placeholder={u ? `${u.name} üçün mesaj...` : 'Mesaj...'}
              className="flex-1 resize-none rounded-2xl bg-surface-alt border-[1.5px] border-border px-3 py-2 text-sm outline-none focus:border-brand-600"
            />
            <button
              type="button"
              onClick={() => void send()}
              disabled={!text.trim() || sending || !t}
              className="h-11 w-11 rounded-2xl bg-brand-600 text-white flex items-center justify-center disabled:opacity-40 shrink-0"
              aria-label="Göndər"
            >
              {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted">
            <span>Enter — göndər, Shift+Enter — yeni sətir</span>
            <Link to="/Administrator/support" className="inline-flex items-center gap-1 hover:text-brand-600">
              Dəstək çatında aç <ExternalLink size={11} />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
