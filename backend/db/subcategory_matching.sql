-- Usta alt kateqoriyalar (xidmət növləri) üzrə ixtisaslaşa bilir.
--
-- Əvvəl: ustanın seçdiyi alt növlər heç nəyi dəyişmirdi — alt növ seçiləndə
-- əsas kateqoriya da avtomatik seçildiyi üçün kateqoriyanın BÜTÜN sifarişləri
-- gəlirdi. İndi qayda:
--   * usta kateqoriyanı seçib, onun heç bir alt növünü seçməyib → kateqoriyanın
--     bütün sifarişləri ("Hamısı");
--   * usta kateqoriyada konkret alt növlər seçib → yalnız o növlərin
--     sifarişləri (+ alt növü göstərilməmiş sifarişlər);
--   * heç bir ixtisas seçməyib → hər şey (köhnə davranış).
-- Köhnə veb qeydiyyatları kateqoriya / alt növ ADINI saxlayır — o da tanınır.

create or replace function public.ellit_provider_serves(p_specs text[], p_cat uuid, p_sub uuid)
returns boolean
language plpgsql stable set search_path = public as $$
declare
  v_cat uuid := p_cat;
  v_cat_keys text[];
  v_has_subs boolean;
begin
  if coalesce(array_length(p_specs, 1), 0) = 0 then
    return true;
  end if;
  if v_cat is null and p_sub is not null then
    select category_id into v_cat from service_subcategories where id = p_sub;
  end if;
  -- birbaşa alt növ (ID və ya köhnə ad)
  if p_sub is not null and (
       p_sub::text = any(p_specs)
       or (select label from service_subcategories where id = p_sub) = any(p_specs)) then
    return true;
  end if;
  if v_cat is null then
    return false;
  end if;
  -- ustanın bu kateqoriyada seçdiyi alt növlər varmı
  select exists (
    select 1 from service_subcategories s
     where s.category_id = v_cat and s.id::text = any(p_specs)
  ) into v_has_subs;
  if p_sub is null and v_has_subs then
    return true;               -- alt növsüz sifariş — kateqoriya üzrə işləyən ustaya
  end if;
  v_cat_keys := array_remove(array[
    v_cat::text, (select label from service_categories where id = v_cat)], null);
  if not (p_specs && v_cat_keys) then
    return false;
  end if;
  return p_sub is null or not v_has_subs;
end $$;

-- Alt növlər üzrə usta sayı (müştəri alt növ seçərkən görür)
create or replace function public.ellit_subcategory_provider_counts(p_cat uuid)
returns table (subcategory_id uuid, providers int, online int)
language sql stable security definer set search_path = public as $$
  select s.id,
         count(p.id)::int,
         (count(p.id) filter (where coalesce(p.is_online, false)))::int
    from service_subcategories s
    left join profiles p
      on lower(coalesce(p.role, '')) in ('provider', 'pro', 'seller')
     and coalesce(array_length(p.specialties, 1), 0) > 0
     and exists (select 1 from users u where u.id = p.id and u.is_active)
     and not exists (select 1 from provider_status ps
                      where ps.provider_id = p.id and ps.blocked)
     and public.ellit_provider_serves(p.specialties, s.category_id, s.id)
   where s.category_id = p_cat
   group by s.id
$$;

-- Yeni sifariş bildirişi: alt növ qaydası ilə (əvvəlki: db/order_create_fix.sql)
create or replace function public.ellit_n_new_opportunity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.ellit_via_rest() then return new; end if;
  if lower(coalesce(new.status, '')) not in ('pending', 'open', 'new', '') then
    return new;
  end if;
  begin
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
       and public.ellit_provider_serves(p.specialties, new.category_id, new.subcategory_id);
  exception when others then
    raise warning 'ellit_n_new_opportunity: sifariş % üçün bildiriş yaradılmadı: %',
      new.id, sqlerrm;
  end;
  return new;
end $$;
