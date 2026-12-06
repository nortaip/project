-- Usta → müştəri rəyi. Müştərinin ustaya verdiyi rəydən (provider_reviews)
-- AYRIDIR: usta işi bitirəndən sonra müştərini 1–5 ulduz və şərhlə
-- qiymətləndirir, digər ustalar yeni sifarişdə müştərinin reytinqini görür.
--
-- Qaydalar (app/services/customer_reviews.py):
--   * yazır yalnız həmin təklifin ustası, iş bitəndə (completed /
--     pending_review — müştərinin rəy qaydası ilə eyni);
--   * bir işə bir rəy (offer_id unikal), sonradan dəyişdirilmir;
--   * müştəri özünün yalnız ortalama reytinqini və sayını görür (şərhləri
--     yox — qisas/mübahisə olmasın); şərhləri ustalar və admin görür.
-- Bütün oxu/yazı RPC-lərlə gedir: RLS açıqdır, siyasət YOXDUR.

create table if not exists public.customer_reviews (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.opportunities_offers(id) on delete cascade,
  opportunity_id uuid references public.opportunities(id) on delete set null,
  provider_id uuid not null references public.users(id) on delete cascade,
  customer_id uuid not null references public.users(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 1000),
  created_at timestamptz not null default now(),
  constraint customer_reviews_offer_uniq unique (offer_id)
);
create index if not exists customer_reviews_customer_idx
  on public.customer_reviews (customer_id, created_at desc);
create index if not exists customer_reviews_provider_idx
  on public.customer_reviews (provider_id, created_at desc);

alter table public.customer_reviews enable row level security;
