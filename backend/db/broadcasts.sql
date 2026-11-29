-- Toplu mesajlar (admin panel → Toplu mesaj): kimə, hansı kanalla, nə vaxt
-- göndərilib və nəticəsi. Yalnız admin RPC-ləri ilə işlənir (app/compat/
-- rpc_broadcast.py) — klientin birbaşa cədvələ girişi yoxdur.

create table if not exists public.broadcasts (
  id           uuid primary key default gen_random_uuid(),
  created_by   uuid references public.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz,
  title        text not null,
  body         text not null,
  link         text,
  channels     text[] not null,
  audience     jsonb not null default '{}'::jsonb,
  -- sending | done | cancelled | failed
  status       text not null default 'sending',
  push_total   integer not null default 0,
  push_done    integer not null default 0,
  wa_total     integer not null default 0,
  -- botdakı toplu göndəriş işləri (hər biri ≤ 5000 alıcı)
  wa_job_ids   text[] not null default '{}',
  wa_sent      integer not null default 0,
  wa_failed    integer not null default 0,
  wa_status    text,
  error        text
);
create index if not exists broadcasts_created_idx on public.broadcasts (created_at desc);

alter table public.broadcasts enable row level security;
revoke all on public.broadcasts from anon, authenticated;
