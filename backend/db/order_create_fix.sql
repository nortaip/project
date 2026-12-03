-- Yeni sifariş bildirişi sifarişin özünü bloklamasın.
--
-- Problem: yeni sifariş yarananda trigger uyğun ixtisaslı onlayn ustaların
-- hər birinə notifications sətri yazır. notifications.user_id → users(id)
-- FK-dir; köçürmədən qalmış, users sətri olmayan usta profili (və ya başqa
-- səbəbdən uğursuz bildiriş) bütün INSERT-i rədd edirdi → müştəri müəyyən
-- kateqoriyada sifariş yarada bilmirdi ("Sifariş yaradılmadı").
-- Həll: yalnız users-də aktiv olan ustalar; bildiriş xətası udulur (loqa
-- xəbərdarlıq), sifariş hər halda yaranır.

create or replace function public.ellit_n_new_opportunity() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_keys text[];
begin
  if not public.ellit_via_rest() then return new; end if;
  if lower(coalesce(new.status, '')) not in ('pending', 'open', 'new', '') then
    return new;
  end if;
  begin
    v_keys := public.ellit_specialty_keys(new.category_id, new.subcategory_id);
    insert into public.notifications (user_id, type, kind, title, body, related_id, link)
    select p.id, 'new_opportunity', 'new_opportunity',
           'Yeni sifariş: ' || coalesce(new.title, 'Yeni sifariş'),
           coalesce(new.description, new.location, 'Detallara baxın'),
           new.id::text, '/account/services'
      from public.profiles p
      join public.users u on u.id = p.id and u.is_active
     where lower(coalesce(p.role, '')) in ('provider', 'pro', 'seller')
       and p.id is distinct from new.created_by
       and coalesce(p.is_online, false)
       and (coalesce(array_length(p.specialties, 1), 0) = 0
            or p.specialties && v_keys);
  exception when others then
    raise warning 'ellit_n_new_opportunity: sifariş % üçün bildiriş yaradılmadı: %',
      new.id, sqlerrm;
  end;
  return new;
end $$;
