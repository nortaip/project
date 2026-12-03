-- Sifariş çatında ustanın yazma hüququ (müştəri təklifi rədd edəndən sonra
-- usta yaza bilirdi).
--
-- Qayda (usta tərəfi):
--   * təklifi gözləmədədir və sifariş hələ açıqdır;
--   * iş ona verilib (accepted_offer_id) və gedir / təsdiq gözləyir / mübahisədədir;
--   * iş bitib — 14 gün ərzində (zəmanət, sual-cavab);
--   * briqada üzvü — aktiv təyinatı var.
-- Qalan hallarda (təklif rədd edilib, iş başqasına verilib, sifariş ləğv /
-- refund olunub) çat usta üçün yalnız oxumaqdır. Müştəri, dəstək çatı
-- (opportunity_id yoxdur) və adminlər məhdudlaşmır.
--
-- Qaytarır: null — yaza bilər; əks halda səbəb kodu
--   offer_rejected | order_closed | no_offer | not_member | not_found

create or replace function public.ellit_chat_lock_reason(p_conv uuid, p_uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when c.id is null then 'not_found'
    when exists (select 1 from profiles p where p.id = p_uid
                  and lower(coalesce(p.role, '')) in ('admin', 'master', 'superadmin')) then null
    when p_uid is null or p_uid not in (c.customer_id, c.provider_id) then 'not_member'
    when c.opportunity_id is null then null
    when p_uid = c.customer_id then null
    when exists (
      select 1 from opportunities op
        join opportunities_offers oo on oo.opportunity_id = op.id
       where op.id = c.opportunity_id and oo.provider_id = c.provider_id
         and (
           (oo.status = 'pending'
            and coalesce(op.status, 'pending') in ('pending', 'open', 'new', 'active'))
           or (op.accepted_offer_id = oo.id
               and op.status in ('accepted', 'i-am-here', 'ongoing', 'pending_review', 'disputed'))
           or (op.accepted_offer_id = oo.id and op.status = 'completed'
               and coalesce(op.completed_at, now()) > now() - interval '14 days')
         ))
      or exists (
      select 1 from brigade_assignments ba
        join brigade_members bm on bm.id = ba.member_id
        join opportunities op on op.id::text = ba.source_id
       where ba.source_id = c.opportunity_id::text and bm.profile_id = c.provider_id
         and ba.status in ('assigned', 'accepted', 'in_progress')
         and op.status in ('accepted', 'i-am-here', 'ongoing', 'pending_review', 'disputed'))
      then null
    when exists (select 1 from opportunities_offers oo
                  where oo.opportunity_id = c.opportunity_id
                    and oo.provider_id = c.provider_id and oo.status = 'rejected')
      then 'offer_rejected'
    when exists (select 1 from opportunities op where op.id = c.opportunity_id
                  and coalesce(op.status, 'pending') in ('pending', 'open', 'new', 'active')
                  and not exists (select 1 from opportunities_offers oo
                                   where oo.opportunity_id = op.id
                                     and oo.provider_id = c.provider_id))
      then 'no_offer'
    else 'order_closed'
  end
  from (select 1) d left join public.conversations c on c.id = p_conv
$$;

-- Mesaj yazmaq: iştirakçı/admin + yuxarıdakı qayda
drop policy if exists "chat_msg insert" on public.chat_messages;
create policy "chat_msg insert" on public.chat_messages
  as permissive for insert to public
  with check (auth.uid() = sender_id
              and public.ellit_chat_lock_reason(conversation_id, auth.uid()) is null);

-- Klient mesajda yalnız "oxundu" vaxtını dəyişə bilər (köhnə mesajın
-- mətnini dəyişmək olmasın)
revoke update on public.chat_messages from anon, authenticated;
grant update (read_at) on public.chat_messages to authenticated;

-- Söhbətləri yalnız server (RPC) yaradır; klient birbaşa yarada bilməz
-- (əks halda istənilən sifarişə "dəstək" kimi görünən söhbət açmaq olardı)
drop policy if exists "conv insert" on public.conversations;
-- Klient söhbətin iştirakçılarını / sifarişini dəyişə bilməz
revoke update on public.conversations from anon, authenticated;
grant update (last_message_at, last_message_preview) on public.conversations to authenticated;
