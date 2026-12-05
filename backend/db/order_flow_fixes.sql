-- Sifariş axını düzəlişləri (simulyasiyada tapılanlar):
--
-- 1) Çat iki tərəfli bağlanır: sifariş ləğv / refund olunubsa və ya
--    tamamlanıbsa nə müştəri, nə usta yaza bilir (əvvəl yalnız usta
--    bağlanırdı, tamamlanmış işdə 14 gün açıq qalırdı). Təklif rədd edilib,
--    geri götürülüb və ya sifariş başqa ustaya verilibsə də hər iki tərəf
--    üçün bağlıdır. Səbəb tərəfə görə qaytarılır (usta / müştəri).
--    İş gedərkən, təsdiq gözləyəndə və mübahisədə çat açıqdır.
-- 2) Usta eyni anda yalnız BİR işi icra edə bilər ("gəldim" / "davam edir"),
--    amma bir neçə planlı (qəbul olunmuş) işi ola bilər — usta gələcək günə
--    təklif verə bilirdi, müştəri isə onu qəbul edəndə baza xətası alırdı.

create or replace function public.ellit_chat_lock_reason(p_conv uuid, p_uid uuid)
returns text language sql stable security definer set search_path = public as $$
  with c as (select * from public.conversations where id = p_conv),
  op as (select o.* from public.opportunities o join c on o.id = c.opportunity_id),
  off as (
    select oo.* from public.opportunities_offers oo join c
        on oo.opportunity_id = c.opportunity_id and oo.provider_id = c.provider_id
     order by (oo.id = (select accepted_offer_id from op)) desc nulls last,
              oo.created_at desc
     limit 1)
  select case
    when not exists (select 1 from c) then 'not_found'
    when exists (select 1 from public.profiles p where p.id = p_uid
                  and lower(coalesce(p.role, '')) in ('admin', 'master', 'superadmin')) then null
    when p_uid is null
      or p_uid not in (select customer_id from c union all select provider_id from c)
      then 'not_member'
    when (select opportunity_id from c) is null then null
    when (select status from op) in ('cancelled', 'refunded') then 'order_cancelled'
    when (select status from op) = 'completed' then 'order_completed'
    -- bu ustanın qəbul olunmuş, davam edən işi
    when exists (select 1 from op
                  where op.accepted_offer_id = (select id from off)
                    and op.status in ('accepted', 'i-am-here', 'ongoing', 'pending_review', 'disputed'))
      then null
    -- briqada üzvü (öz təklifi yoxdur) — aktiv təyinatı var
    when exists (
      select 1 from public.brigade_assignments ba
        join public.brigade_members bm on bm.id = ba.member_id
        join c on ba.source_id = c.opportunity_id::text and bm.profile_id = c.provider_id
       where ba.status in ('assigned', 'accepted', 'in_progress')
         and (select status from op) in ('accepted', 'i-am-here', 'ongoing', 'pending_review', 'disputed'))
      then null
    -- təklif gözləmədədir, sifariş hələ açıqdır
    when (select status from off) = 'pending'
     and coalesce((select status from op), 'pending') in ('pending', 'open', 'new', 'active')
      then null
    when (select accepted_offer_id from op) is not null
     and (select accepted_offer_id from op) is distinct from (select id from off)
      then case when p_uid = (select customer_id from c) then 'you_chose_other' else 'other_chosen' end
    when (select status from off) = 'rejected'
      then case when p_uid = (select customer_id from c) then 'you_rejected' else 'offer_rejected' end
    when (select status from off) = 'cancelled'
      then case when p_uid = (select customer_id from c) then 'provider_withdrew' else 'offer_withdrawn' end
    when (select id from off) is null
     and coalesce((select status from op), 'pending') in ('pending', 'open', 'new', 'active')
      then 'no_offer'
    else 'order_closed'
  end
$$;

drop index if exists public.uniq_active_opportunity_per_provider;
create unique index uniq_active_opportunity_per_provider on public.opportunities (provider_id)
  where provider_id is not null and status in ('i-am-here', 'ongoing');
