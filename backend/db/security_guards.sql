-- Sütun qoruyucuları — klient (/rest/v1, rol anon|authenticated) cədvələ
-- birbaşa yazanda RLS yalnız HANSI SƏTRƏ yazdığını yoxlayır, HANSI SÜTUNA
-- yox. 2026-12 təhlükəsizlik auditində bunun üstündən pul çıxarmaq mümkün
-- olduğu təsdiqləndi:
--   * usta sifarişi özü "completed" edib completed_at-i keçmişə çəkir →
--     cron 24 saat sonra escrow-u ona köçürür (müştəri təsdiqi olmadan);
--   * müştəri ödənilmiş təklifi (accepted_offer_id) başqa sifarişə köçürüb
--     ləğv edir → ikinci dəfə geri ödəniş alır;
--   * briqada sahibi brigades.balance-ı istədiyi məbləğə yazıb paylayır;
--   * briqada üzvü öz tapşırığını istənilən sifarişə yönəldib onu oxuyur;
--   * istifadəçi profilində payout kartını (epoint_card_uid) dəyişir.
-- Server (API-nin öz bağlantısı, rol anon/authenticated deyil) və admin
-- bu qoruyuculardan keçmir — statuslar və pul əməliyyatları orada aparılır.

-- ── opportunities ────────────────────────────────────────────────────────
create or replace function public.ellit_guard_opportunity_columns() returns trigger
language plpgsql as $$
declare
  v_uid uuid;
  v_customer boolean;
  v_provider boolean;
  v_open boolean;
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin_user() then
    return new;
  end if;
  v_uid := auth.uid();

  if tg_op = 'INSERT' then
    -- Yeni sifariş həmişə açıq və icraçısız yaranır
    new.provider_id := null;
    new.accepted_offer_id := null;
    new.completed_at := null;
    new.work_started_at := null;
    new.work_ended_at := null;
    new.navigation_started_at := null;
    if new.status is null or new.status not in ('pending', 'open', 'new') then
      new.status := 'pending';
    end if;
    return new;
  end if;

  v_customer := v_uid is not null and v_uid = old.created_by;
  v_provider := v_uid is not null and (
    v_uid = old.provider_id
    or (old.accepted_offer_id is not null and public._is_offer_provider(old.accepted_offer_id)));
  v_open := old.status in ('pending', 'open', 'new') and old.accepted_offer_id is null;

  -- Heç vaxt klientdən dəyişmir: kimin sifarişi, kim icra edir, hansı ödəniş
  new.created_by := old.created_by;
  new.provider_id := old.provider_id;
  new.accepted_offer_id := old.accepted_offer_id;
  new.completed_at := old.completed_at;

  -- Sifarişin məzmunu: yalnız müştəri, yalnız hələ heç kim qəbul etməmişkən
  if not (v_customer and v_open) then
    new.title := old.title;
    new.description := old.description;
    new.date := old.date;
    new.location := old.location;
    new.category_id := old.category_id;
    new.subcategory_id := old.subcategory_id;
    new.budget := old.budget;
    new.extra_answers := old.extra_answers;
    new.photos := old.photos;
    new.latitude := old.latitude;
    new.longitude := old.longitude;
  end if;

  -- İş vaxtları (yola çıxdı / başladı / bitirdi): yalnız icraçı
  -- (müştəri navigation_started_at-i silsə "gəlmədi" geri ödənişi açılırdı)
  if not v_provider then
    new.navigation_started_at := old.navigation_started_at;
    new.work_started_at := old.work_started_at;
    new.work_ended_at := old.work_ended_at;
  end if;

  if new.status is distinct from old.status then
    if v_customer and v_open and new.status = 'cancelled' then
      null;  -- ödənişsiz açıq sifarişin ləğvi
    elsif v_provider and old.status in ('accepted', 'i-am-here', 'ongoing')
          and new.status in ('i-am-here', 'ongoing', 'pending_review') then
      null;  -- icraçının iş addımları; "tamamlandı"nı müştəri/admin təsdiqləyir
    elsif v_customer and old.status in ('accepted', 'i-am-here', 'ongoing')
          and new.status = 'pending_review' then
      null;  -- müştəri "iş bitdi" deyir → admin yoxlaması (pul hərəkəti yoxdur)
    else
      -- Qəbul edilmiş sifarişin ləğvi geri ödəniş tələb edir (refund_offer_payment),
      -- tamamlama — müştəri təsdiqi və ya admin; birbaşa yazmaq olmaz
      raise exception 'STATUS_CHANGE_NOT_ALLOWED: % -> %', old.status, new.status
        using errcode = '42501';
    end if;
  end if;
  if new.status is distinct from 'cancelled' or old.status = 'cancelled' then
    new.cancellation_reason := old.cancellation_reason;
  end if;
  return new;
end $$;
drop trigger if exists ellit_guard_opportunity_columns on public.opportunities;
create trigger ellit_guard_opportunity_columns before insert or update on public.opportunities
  for each row execute function public.ellit_guard_opportunity_columns();

-- ── brigades ─────────────────────────────────────────────────────────────
create or replace function public.ellit_guard_brigade_columns() returns trigger
language plpgsql as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin_user() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.balance := 0;
    new.is_verified := false;
    new.rating := 0;
    new.total_orders := 0;
    new.owner_id := auth.uid();
    return new;
  end if;
  new.balance := old.balance;
  new.is_verified := old.is_verified;
  new.rating := old.rating;
  new.total_orders := old.total_orders;
  new.owner_id := old.owner_id;
  return new;
end $$;
drop trigger if exists ellit_guard_brigade_columns on public.brigades;
create trigger ellit_guard_brigade_columns before insert or update on public.brigades
  for each row execute function public.ellit_guard_brigade_columns();

-- Balansı olan briqadanı silmək pulu itirir
create or replace function public.ellit_block_brigade_delete_with_balance() returns trigger
language plpgsql as $$
begin
  if current_user in ('anon', 'authenticated') and coalesce(old.balance, 0) > 0 then
    raise exception 'BRIGADE_HAS_BALANCE' using errcode = '42501';
  end if;
  return old;
end $$;
drop trigger if exists ellit_block_brigade_delete_with_balance on public.brigades;
create trigger ellit_block_brigade_delete_with_balance before delete on public.brigades
  for each row execute function public.ellit_block_brigade_delete_with_balance();

-- ── brigade_assignments ──────────────────────────────────────────────────
create or replace function public.ellit_guard_brigade_assignment_columns() returns trigger
language plpgsql as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin_user() then
    return new;
  end if;
  -- Tapşırığın hansı briqadaya və hansı sifarişə aid olduğu dəyişmir
  new.brigade_id := old.brigade_id;
  new.source_type := old.source_type;
  new.source_id := old.source_id;
  new.assigned_by := old.assigned_by;
  new.assigned_at := old.assigned_at;
  -- Başqa üzvə ötürmək / prioritet: yalnız dispetçer (sahib)
  if not public.is_brigade_dispatcher(old.brigade_id, auth.uid()) then
    new.member_id := old.member_id;
    new.priority := old.priority;
  end if;
  return new;
end $$;
drop trigger if exists ellit_guard_brigade_assignment_columns on public.brigade_assignments;
create trigger ellit_guard_brigade_assignment_columns before update on public.brigade_assignments
  for each row execute function public.ellit_guard_brigade_assignment_columns();

-- ── brigade_members: dispetçer özünü sahib edə / komissiyanı dəyişə bilməz ──
create or replace function public.ellit_guard_brigade_member_columns() returns trigger
language plpgsql as $$
declare v_owner boolean;
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin_user() then
    return coalesce(new, old);
  end if;
  select exists (select 1 from public.brigades b
                  where b.id = coalesce(new.brigade_id, old.brigade_id)
                    and b.owner_id = auth.uid()) into v_owner;
  if v_owner then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if lower(coalesce(new.role, '')) = 'owner' then
      new.role := 'member';
    end if;
    return new;
  end if;
  new.brigade_id := old.brigade_id;
  new.profile_id := old.profile_id;
  new.commission_pct := old.commission_pct;
  if lower(coalesce(new.role, '')) = 'owner' or lower(coalesce(old.role, '')) = 'owner' then
    new.role := old.role;
  end if;
  return new;
end $$;
drop trigger if exists ellit_guard_brigade_member_columns on public.brigade_members;
create trigger ellit_guard_brigade_member_columns before insert or update on public.brigade_members
  for each row execute function public.ellit_guard_brigade_member_columns();

-- ── profiles: payout kartı, köhnə parol sütunu, bot bayrağı, bloklanma ──
create or replace function public.ellit_guard_profile_columns() returns trigger
language plpgsql as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin_user() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.balance := 0;
    new.bonus_balance := 0;
    new.total_bonus_earned := 0;
    new.is_verified := false;
    new.verification_status := 'not_submitted';
    new.last_kyc_approved_at := null;
    new.rating := null;
    new.rating_count := 0;
    new.epoint_card_uid := null;
    new.epoint_card_mask := null;
    new.password_hash := null;
    new.is_bot := false;
    if lower(coalesce(new.role, '')) not in ('customer', 'provider') then
      new.role := 'customer';
    end if;
  else
    new.balance := old.balance;
    new.bonus_balance := old.bonus_balance;
    new.total_bonus_earned := old.total_bonus_earned;
    new.is_verified := old.is_verified;
    new.verification_status := old.verification_status;
    new.last_kyc_approved_at := old.last_kyc_approved_at;
    new.rating := old.rating;
    new.rating_count := old.rating_count;
    -- Payout kartı yalnız Epoint kart qeydiyyatı ilə (server) yazılır
    new.epoint_card_uid := old.epoint_card_uid;
    new.epoint_card_mask := old.epoint_card_mask;
    new.password_hash := old.password_hash;
    new.is_bot := old.is_bot;
    -- status: istifadəçi yalnız active/online/offline arasında keçə bilər
    -- (admin qoyduğu blocked/suspended və s. statusu özü aça bilməz)
    if not (coalesce(old.status, 'offline') in ('active', 'online', 'offline')
            and coalesce(new.status, 'offline') in ('active', 'online', 'offline')) then
      new.status := old.status;
    end if;
    if lower(coalesce(new.role, '')) not in ('customer', 'provider')
       or lower(coalesce(old.role, '')) not in ('customer', 'provider') then
      new.role := old.role;
    end if;
  end if;
  return new;
end $$;


-- ── profiles oxunuşu: başqasının şəxsi sütunları gizlədilir ──────────────
-- RLS sətri gizlədə bilir, sütunu yox; /rest/v1 qatı profiles-i bu iki
-- funksiya ilə maskalanmış alt sorğudan oxuyur (app/compat/tables.py _src).
create or replace function public.ellit_viewer_is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select lower(coalesce(role, '')) in ('admin', 'master', 'superadmin', 'support')
       from public.profiles where id = auth.uid()),
    false);
$$;

-- Müştərinin telefonu / yeri yalnız onun AKTİV sifarişini icra edənə görünür
create or replace function public.ellit_can_see_contact(p_target uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    exists (select 1 from public.opportunities o
              left join public.opportunities_offers f on f.id = o.accepted_offer_id
             where o.created_by = p_target
               and o.status in ('accepted', 'i-am-here', 'ongoing', 'pending_review')
               and (o.provider_id = auth.uid() or f.provider_id = auth.uid()))
    or exists (select 1 from public.bookings b
                where b.customer_id = p_target and b.provider_id = auth.uid()
                  and b.status in ('pending', 'confirmed'))
    or exists (select 1 from public.brigade_assignments ba
                 join public.brigade_members bm on bm.id = ba.member_id
                 join public.opportunities o on o.id::text = ba.source_id
                where bm.profile_id = auth.uid() and o.created_by = p_target
                  and o.status in ('accepted', 'i-am-here', 'ongoing', 'pending_review')
                  and coalesce(ba.status, '') not in ('cancelled', 'rejected', 'declined')));
$$;
grant execute on function public.ellit_viewer_is_staff() to anon, authenticated;
grant execute on function public.ellit_can_see_contact(uuid) to anon, authenticated;
