import { useEffect, useMemo, useState } from 'react';
import { Briefcase, Wrench } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { Field, Input } from './ui';

/**
 * Ustanın ətraflı məlumatı — qeydiyyat, Google/Apple ilə girişdən sonra
 * profili tamamlama, "Usta ol" müraciəti və ustanın öz profil redaktəsi üçün
 * ORTAQ forma: iş sahələri (+ alt sahələr), "xidmətləriniz haqqında" sərbəst
 * mətni, təcrübə və şirkət.
 *
 * Sahələr kateqoriya / alt kateqoriya ID-ləri kimi saxlanır (mobil də belədir);
 * köhnə qeydiyyatlardakı ad (label) dəyərləri yüklənəndə ID-yə çevrilir.
 * Alt sahə seçiləndə onun əsas kateqoriyası da avtomatik seçilir — sifarişlər
 * kateqoriya üzrə çatmağa davam edir, alt sahə isə dəqiqlik verir.
 */

export interface ProviderDetails {
  specialties: string[];
  about: string;
  experience: string;
  company: string;
}

export const emptyProviderDetails: ProviderDetails = {
  specialties: [],
  about: '',
  experience: '',
  company: '',
};

export const ABOUT_MAX = 1500;
export const ABOUT_MIN = 10;

interface Category {
  id: string;
  label: string;
}
interface Subcategory {
  id: string;
  label: string;
  category_id: string;
}

export function validateProviderDetails(v: ProviderDetails): Record<string, string> {
  const e: Record<string, string> = {};
  if (v.specialties.length === 0) e.specialties = 'Ən azı bir iş sahəsi seçin';
  if (v.about.trim().length < ABOUT_MIN)
    e.about = `Gördüyünüz işi qısaca yazın (ən az ${ABOUT_MIN} simvol)`;
  if (v.experience && (Number(v.experience) < 0 || Number(v.experience) > 80))
    e.experience = 'Təcrübə 0–80 il';
  return e;
}

/** request_provider_role / profiles yeniləməsi üçün dəyərlər. */
export function providerDetailsPayload(v: ProviderDetails) {
  return {
    specialties: v.specialties,
    about: v.about.trim() || null,
    experience_years: v.experience.trim() === '' ? null : Number(v.experience),
    company_name: v.company.trim() || null,
  };
}

export default function ProviderDetailsForm({
  value,
  onChange,
  errors = {},
}: {
  value: ProviderDetails;
  onChange: (v: ProviderDetails) => void;
  errors?: Record<string, string>;
}) {
  const [cats, setCats] = useState<Category[]>([]);
  const [subs, setSubs] = useState<Subcategory[]>([]);

  useEffect(() => {
    void (async () => {
      const [{ data: c }, { data: s }] = await Promise.all([
        supabase.from('service_categories').select('id, label').order('sort_order'),
        supabase.from('service_subcategories').select('id, label, category_id').order('label'),
      ]);
      setCats((c ?? []) as Category[]);
      setSubs((s ?? []) as Subcategory[]);
    })();
  }, []);

  // Köhnə ad (label) dəyərlərini ID-yə çevir — kateqoriyalar və ya dəyər gələndə
  // (admin pəncərəsində profil kateqoriyalardan sonra yüklənir)
  useEffect(() => {
    if (cats.length === 0) return;
    const mapped = value.specialties.map(
      (s) => cats.find((c) => c.label === s)?.id ?? subs.find((x) => x.label === s)?.id ?? s,
    );
    if (mapped.some((m, i) => m !== value.specialties[i])) {
      onChange({ ...value, specialties: Array.from(new Set(mapped)) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cats, subs, value.specialties]);

  const selected = useMemo(() => new Set(value.specialties), [value.specialties]);
  const set = (patch: Partial<ProviderDetails>) => onChange({ ...value, ...patch });

  const toggleCat = (c: Category) => {
    if (selected.has(c.id)) {
      // kateqoriya çıxanda onun alt sahələri də çıxır
      const childIds = new Set(subs.filter((s) => s.category_id === c.id).map((s) => s.id));
      set({ specialties: value.specialties.filter((x) => x !== c.id && !childIds.has(x)) });
    } else {
      set({ specialties: [...value.specialties, c.id] });
    }
  };
  // "Hamısı" — kateqoriyanın seçilmiş alt növlərini təmizlə (bütün sifarişlər gəlir)
  const selectAllSubs = (catId: string) => {
    const childIds = new Set(subs.filter((s) => s.category_id === catId).map((s) => s.id));
    set({ specialties: value.specialties.filter((x) => !childIds.has(x)) });
  };
  const toggleSub = (s: Subcategory) => {
    if (selected.has(s.id)) {
      set({ specialties: value.specialties.filter((x) => x !== s.id) });
    } else {
      const next = [...value.specialties, s.id];
      if (!selected.has(s.category_id)) next.push(s.category_id);
      set({ specialties: next });
    }
  };

  const chip = (on: boolean) =>
    `px-3 py-1.5 rounded-xl text-sm font-bold transition-all border ${
      on
        ? 'bg-brand-600 text-white border-brand-600'
        : 'bg-white text-ink-soft border-border hover:border-brand-300'
    }`;
  const selectedCats = cats.filter((c) => selected.has(c.id));
  // Silinmiş kateqoriya və ya tanınmayan köhnə dəyər — görünsün və silinə bilsin
  const unknown =
    cats.length === 0
      ? []
      : value.specialties.filter((x) => !cats.some((c) => c.id === x) && !subs.some((s) => s.id === x));

  return (
    <div>
      <div className="mb-4">
        <label className="block mb-1.5 text-sm font-bold text-ink-soft">
          İş sahələriniz <span className="text-danger">*</span>
        </label>
        <p className="text-xs text-muted mb-2">Gördüyünüz bütün işləri seçin — birdən çox ola bilər.</p>
        <div className="flex flex-wrap gap-2">
          {cats.map((c) => (
            <button key={c.id} type="button" onClick={() => toggleCat(c)} className={chip(selected.has(c.id))}>
              {c.label}
            </button>
          ))}
          {unknown.map((x) => (
            <button
              key={x}
              type="button"
              onClick={() => set({ specialties: value.specialties.filter((v) => v !== x) })}
              className="px-3 py-1.5 rounded-xl text-sm font-bold border bg-surface-alt text-muted border-border"
              title="Kateqoriya tapılmadı — silmək üçün basın"
            >
              {/^[0-9a-f-]{36}$/i.test(x) ? 'Silinmiş kateqoriya' : x} ✕
            </button>
          ))}
        </div>
        {errors.specialties && <p className="text-danger text-xs mt-1.5">{errors.specialties}</p>}
      </div>

      {selectedCats.some((c) => subs.some((s) => s.category_id === c.id)) && (
        <div className="mb-4 rounded-2xl bg-surface-alt p-3">
          <p className="text-sm font-bold text-ink-soft mb-1">Xidmət növləri</p>
          <p className="text-xs text-muted mb-2">Hər sahə üçün hansı növ işləri gördüyünüzü seçin.</p>
          {selectedCats.map((c) => {
            const children = subs.filter((s) => s.category_id === c.id);
            if (children.length === 0) return null;
            const anySub = children.some((s) => selected.has(s.id));
            return (
              <div key={c.id} className="mb-2 last:mb-0">
                <p className="text-xs font-bold text-muted uppercase tracking-wide mb-1">{c.label}</p>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => selectAllSubs(c.id)} className={chip(!anySub)}>
                    Hamısı
                  </button>
                  {children.map((s) => (
                    <button key={s.id} type="button" onClick={() => toggleSub(s)} className={chip(selected.has(s.id))}>
                      {s.label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted mt-1">
                  {anySub
                    ? 'Yalnız seçdiyiniz növlər üzrə sifarişlər gələcək.'
                    : 'Bu sahənin bütün sifarişləri sizə gələcək.'}
                </p>
              </div>
            );
          })}
        </div>
      )}

      <div className="mb-4">
        <label className="block mb-1.5 text-sm font-bold text-ink-soft">
          Gördüyünüz iş haqqında <span className="text-danger">*</span>
        </label>
        <textarea
          value={value.about}
          maxLength={ABOUT_MAX}
          rows={4}
          onChange={(e) => set({ about: e.target.value })}
          placeholder="Məs.: Kombi təmiri və quraşdırılması (Baxi, Ariston); internet və rabitə xətlərinin çəkilməsi, router quraşdırma…"
          className={`w-full px-4 py-3 rounded-2xl bg-surface-alt border-[1.5px] outline-none text-[15px] text-ink focus:border-brand-600 ${
            errors.about ? 'border-danger' : 'border-border'
          }`}
        />
        <div className="flex justify-between text-xs mt-1">
          <span className="text-danger">{errors.about ?? ''}</span>
          <span className="text-muted">
            {value.about.length}/{ABOUT_MAX}
          </span>
        </div>
        <p className="text-xs text-muted">
          Siyahıda olmayan işinizi də burada yazın — müştərilər və admin görəcək.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
        <Field label="Təcrübə (il)" icon={<Wrench size={20} />} error={errors.experience}>
          <Input
            hasIcon
            type="number"
            min={0}
            max={80}
            placeholder="5"
            value={value.experience}
            onChange={(e) => set({ experience: e.target.value })}
          />
        </Field>
        <Field label="Şirkət (varsa)" icon={<Briefcase size={20} />}>
          <Input
            hasIcon
            placeholder="Şirkət adı"
            value={value.company}
            onChange={(e) => set({ company: e.target.value })}
          />
        </Field>
      </div>
    </div>
  );
}
