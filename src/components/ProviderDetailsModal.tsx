import { FormEvent, useEffect, useState } from 'react';
import { message } from 'antd';
import { Phone, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Button, Card, Field, Input } from './ui';
import ProviderDetailsForm, {
  emptyProviderDetails,
  providerDetailsPayload,
  validateProviderDetails,
  type ProviderDetails,
} from './ProviderDetailsForm';

/**
 * mode = 'apply' — müştəri (hansı yolla daxil olmasından asılı olmayaraq:
 *   e-poçt, telefon, Google, Apple) usta olmaq üçün ətraflı müraciət göndərir;
 *   gözləyən müraciəti varsa onu düzəldir (p_update).
 * mode = 'edit'  — usta öz sahələrini və "haqqında" mətnini dəyişir.
 */
export default function ProviderDetailsModal({
  mode,
  userId,
  onClose,
  onDone,
}: {
  mode: 'apply' | 'edit';
  userId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [details, setDetails] = useState<ProviderDetails>(emptyProviderDetails);
  const [phone, setPhone] = useState('');
  const [hasPending, setHasPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      const { data: p } = await supabase
        .from('profiles')
        .select('phone_number, specialties, about, experience_years, company_name')
        .eq('id', userId)
        .maybeSingle();
      let src = p as {
        phone_number: string | null;
        specialties: string[] | null;
        about: string | null;
        experience_years: number | null;
        company_name: string | null;
      } | null;
      if (mode === 'apply') {
        const { data: req } = await supabase
          .from('provider_requests')
          .select('specialties, about, experience_years, company_name, phone')
          .eq('user_id', userId)
          .eq('status', 'pending')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (req) {
          setHasPending(true);
          const r = req as typeof src & { phone: string | null };
          src = {
            phone_number: src?.phone_number || r?.phone || null,
            specialties: r?.specialties?.length ? r.specialties : src?.specialties ?? [],
            about: r?.about ?? src?.about ?? null,
            experience_years: r?.experience_years ?? src?.experience_years ?? null,
            company_name: r?.company_name ?? src?.company_name ?? null,
          };
        }
      }
      setPhone(src?.phone_number ?? '');
      setDetails({
        specialties: src?.specialties ?? [],
        about: src?.about ?? '',
        experience: src?.experience_years ? String(src.experience_years) : '',
        company: src?.company_name ?? '',
      });
      setLoading(false);
    })();
  }, [mode, userId]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs = validateProviderDetails(details);
    const digits = phone.replace(/\D/g, '');
    if (mode === 'apply' && !(digits.length === 12 && digits.startsWith('994')) && !(digits.length === 10 && digits.startsWith('0')) && digits.length !== 9)
      errs.phone = 'Telefon: +994XXXXXXXXX';
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    const pl = providerDetailsPayload(details);
    setSaving(true);
    try {
      if (mode === 'apply') {
        const { error } = await supabase.rpc('request_provider_role', {
          p_message: null,
          p_company_name: pl.company_name,
          p_experience_years: pl.experience_years,
          p_specialties: pl.specialties,
          p_about: pl.about,
          p_phone: phone.trim(),
          p_update: true,
        });
        if (error) throw error;
        message.success(
          hasPending
            ? 'Müraciətiniz yeniləndi'
            : 'Müraciətiniz göndərildi — admin təsdiqindən sonra usta kimi sifariş qəbul edəcəksiniz',
        );
      } else {
        const { error } = await supabase
          .from('profiles')
          .update({
            specialties: pl.specialties,
            about: pl.about,
            experience_years: pl.experience_years ?? 0,
            company_name: pl.company_name,
          })
          .eq('id', userId);
        if (error) throw error;
        message.success('Yadda saxlanıldı');
      }
      onDone();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const title =
    mode === 'edit' ? 'Sahələrim və haqqımda' : hasPending ? 'Usta müraciətimi düzəlt' : 'Usta ol';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <Card
        variant="elevated"
        padding="lg"
        className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl"
      >
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-lg font-extrabold text-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-surface-alt hover:bg-border text-muted flex items-center justify-center"
            aria-label="Bağla"
          >
            <X size={18} />
          </button>
        </div>
        <p className="text-sm text-muted mb-4">
          {mode === 'edit'
            ? 'Müştərilər sahələrinizi və işiniz haqqında yazdığınızı profilinizdə görür.'
            : hasPending
              ? 'Müraciətiniz yoxlanılır. Sahənizi və ya təsvirinizi buradan düzəldə bilərsiniz.'
              : 'Gördüyünüz işi ətraflı yazın — admin yoxlayıb təsdiqləyəcək.'}
        </p>
        {loading ? (
          <div className="flex justify-center py-10">
            <span className="inline-block w-8 h-8 border-[3px] border-brand-600 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <form onSubmit={submit}>
            {mode === 'apply' && (
              <Field label="Əlaqə telefonu *" icon={<Phone size={20} />} error={errors.phone}>
                <Input
                  hasIcon
                  type="tel"
                  placeholder="+994 50 123 45 67"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </Field>
            )}
            <ProviderDetailsForm value={details} onChange={setDetails} errors={errors} />
            <div className="flex gap-3 pt-2">
              <Button type="button" variant="outline" size="lg" fullWidth onClick={onClose} disabled={saving}>
                Ləğv
              </Button>
              <Button type="submit" variant="primary" size="lg" fullWidth loading={saving}>
                {mode === 'apply' ? (hasPending ? 'Yenilə' : 'Müraciət göndər') : 'Yadda saxla'}
              </Button>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
