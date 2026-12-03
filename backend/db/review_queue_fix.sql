-- Admin "Sifariş təsdiqi" növbəsi işlərin hamısını görsün.
--
-- Problem: növbə yalnız təklifin payout_status = 'pending_review' olmasına
-- baxırdı. Sifariş 'pending_review'-ə keçəndə trigger bu sahəni yalnız
-- BOŞ olanda yazırdı — sahə əvvəlcədən doludursa (məs. admin əvvəl rədd
-- edib: 'rejected') və ya accepted_offer_id boşdursa iş "təsdiq gözləyir"
-- statusunda qalıb admin siyahısında görünmürdü. Admin "Rədd et" də sifarişi
-- 'pending_review'-də saxlayırdı — müştəri yenidən "İş bitdi" deyə bilmirdi.
--
-- Həll:
--  1) trigger: boş VƏ YA 'rejected' payout_status → 'pending_review';
--     accepted_offer_id yoxdursa ustanın qəbul olunmuş təklifi götürülür;
--  2) guard: sifariş sahibi 'rejected' → 'pending_review' də edə bilər;
--  3) mövcud data: 'pending_review' sifarişlərin təklifləri növbəyə qaytarılır;
--     admin rədd etdiyi halda ilişib qalanlar ustaya ('ongoing') qaytarılır.

create or replace function public.ellit_review_offer_id(p_opp uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select accepted_offer_id from opportunities where id = p_opp),
    (select oo.id from opportunities op
       join opportunities_offers oo on oo.opportunity_id = op.id
                                   and oo.provider_id = op.provider_id
      where op.id = p_opp and oo.status in ('accepted', 'ongoing', 'completed')
      order by oo.created_at desc limit 1))
$$;

create or replace function public.ellit_sync_payout_on_review() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_offer uuid;
begin
  if new.status = 'pending_review'
     and coalesce(old.status, '') <> 'pending_review' then
    v_offer := public.ellit_review_offer_id(new.id);
    if v_offer is not null then
      update public.opportunities_offers
         set payout_status = 'pending_review'
       where id = v_offer
         and coalesce(payout_status, 'rejected') = 'rejected';
    end if;
  end if;
  return new;
end $$;

-- Guard: completion_review_fixes.sql-dəki funksiyanın eynisi, yalnız sifariş
-- sahibi üçün "boş" şərti "boş və ya rejected" olub.
do $$
declare
  v_src text;
begin
  v_src := pg_get_functiondef('public.ellit_guard_offer_columns()'::regprocedure);
  v_src := replace(v_src,
    'and old.payout_status is null',
    'and coalesce(old.payout_status, ''rejected'') = ''rejected''');
  v_src := replace(v_src,
    'and op.accepted_offer_id = old.id',
    'and public.ellit_review_offer_id(op.id) = old.id');
  if position('coalesce(old.payout_status, ''rejected'')' in v_src) = 0
     or position('ellit_review_offer_id(op.id) = old.id' in v_src) = 0 then
    raise exception 'ellit_guard_offer_columns: gözlənilən mətn tapılmadı';
  end if;
  execute v_src;
end $$;

-- Mövcud data
select set_config('app.status_override', 'on', true);
update public.opportunities_offers oo
   set payout_status = 'pending_review'
  from public.opportunities op
 where op.status = 'pending_review'
   and oo.id = public.ellit_review_offer_id(op.id)
   and oo.payout_status is null;
update public.opportunities op
   set status = 'ongoing'
  from public.opportunities_offers oo
 where op.status = 'pending_review'
   and oo.id = public.ellit_review_offer_id(op.id)
   and oo.payout_status = 'rejected';
