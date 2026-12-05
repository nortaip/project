-- Mağaza modulu: şirkətlər (admin yaradır, ayrıca komissiya), məhsullar,
-- sifarişlər (kart / qapıda nağd), çatdırılma statusları, şirkət balansı.
--
-- Bütün oxu/yazı RPC-lərlə gedir (app/services/store.py, app/compat/rpc_store.py):
-- cədvəllərdə RLS açıqdır və siyasət YOXDUR — /rest/v1 ilə birbaşa giriş
-- bağlıdır (komissiya, balans, müştəri ünvanı sızmasın).
--
-- Status axını:
--   pending_payment (kart, ödəniş gözlənilir) → new → preparing → ready →
--   on_the_way (kuryerə verildi) → delivered (müştəri öz tətbiqində imzalayır)
--   istənilən aktiv mərhələdən → cancelled (kartla ödənibsə pul müştərinin
--   Ellit balansına qaytarılır, stok bərpa olunur)
-- Hesablaşma (delivered anında):
--   kart  → şirkət balansı += cəm − komissiya   (ledger: sale +, commission −)
--   nağd  → pulu kuryer alıb; şirkət balansı −= komissiya (ledger: commission −)
-- Komissiya: məhsulların endirimli cəmindən (çatdırılma haqqı daxil deyil),
-- faiz sifariş anında şirkətin komissiyasından götürülür.

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 120),
  description text,
  logo_url text,
  phone text,
  address text,
  commission_pct numeric(5,2) not null default 10
    check (commission_pct >= 0 and commission_pct <= 100),
  delivery_fee numeric(10,2) not null default 0 check (delivery_fee >= 0),
  cash_enabled boolean not null default true,
  card_enabled boolean not null default true,
  balance numeric(12,2) not null default 0,
  is_active boolean not null default true,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.store_members (
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'staff')),
  created_at timestamptz not null default now(),
  primary key (store_id, user_id)
);
create index if not exists store_members_user_idx on public.store_members (user_id);

create table if not exists public.store_products (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 160),
  description text,
  category text,
  images text[] not null default '{}',
  price numeric(10,2) not null check (price > 0),
  discount_pct numeric(5,2) not null default 0
    check (discount_pct >= 0 and discount_pct <= 90),
  stock integer check (stock is null or stock >= 0),
  is_active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists store_products_store_idx on public.store_products (store_id, is_active);

create sequence if not exists public.store_order_no_seq start 1001;

create table if not exists public.store_orders (
  id uuid primary key default gen_random_uuid(),
  order_no bigint not null unique default nextval('public.store_order_no_seq'),
  store_id uuid not null references public.stores(id),
  customer_id uuid not null references public.users(id),
  status text not null check (status in ('pending_payment', 'new', 'preparing', 'ready',
                                         'on_the_way', 'delivered', 'cancelled')),
  payment_method text not null check (payment_method in ('card', 'cash')),
  payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'paid', 'refunded')),
  items_total numeric(10,2) not null check (items_total >= 0),
  discount_total numeric(10,2) not null default 0,
  delivery_fee numeric(10,2) not null default 0,
  total numeric(10,2) not null check (total >= 0),
  commission_pct numeric(5,2) not null,
  commission_amount numeric(10,2) not null,
  address text not null,
  latitude double precision,
  longitude double precision,
  contact_name text,
  contact_phone text,
  note text,
  payment_id bigint,
  signature_path text,
  cancel_reason text,
  cancelled_by text,
  paid_at timestamptz,
  accepted_at timestamptz,
  ready_at timestamptz,
  handed_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists store_orders_store_idx on public.store_orders (store_id, created_at desc);
create index if not exists store_orders_customer_idx on public.store_orders (customer_id, created_at desc);
create index if not exists store_orders_unpaid_idx on public.store_orders (created_at)
  where status = 'pending_payment';

create table if not exists public.store_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.store_orders(id) on delete cascade,
  product_id uuid references public.store_products(id) on delete set null,
  title text not null,
  image text,
  original_price numeric(10,2) not null,
  unit_price numeric(10,2) not null,
  quantity integer not null check (quantity between 1 and 99),
  line_total numeric(10,2) not null
);
create index if not exists store_order_items_order_idx on public.store_order_items (order_id);

create table if not exists public.store_order_events (
  id bigserial primary key,
  order_id uuid not null references public.store_orders(id) on delete cascade,
  status text not null,
  actor_id uuid,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists store_order_events_order_idx on public.store_order_events (order_id, id);

create table if not exists public.store_ledger (
  id bigserial primary key,
  store_id uuid not null references public.stores(id) on delete cascade,
  type text not null check (type in ('sale', 'commission', 'payout', 'adjustment')),
  amount numeric(12,2) not null,
  balance_after numeric(12,2) not null,
  order_id uuid references public.store_orders(id) on delete set null,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists store_ledger_store_idx on public.store_ledger (store_id, id desc);

do $$
declare t text;
begin
  foreach t in array array['stores', 'store_members', 'store_products', 'store_orders',
                           'store_order_items', 'store_order_events', 'store_ledger'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

do $$
declare t text;
begin
  foreach t in array array['stores', 'store_products', 'store_orders'] loop
    execute format('drop trigger if exists ellit_touch_updated_at on public.%I', t);
    execute format('create trigger ellit_touch_updated_at before update on public.%I
                    for each row execute function public.ellit_touch_updated_at()', t);
  end loop;
end $$;
