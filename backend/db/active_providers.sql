-- Müştəri alt xidmət seçərkən HAZIRDA AKTİV (onlayn) ustaları görür: ad,
-- şəkil, reytinq və hansı növləri gördüyü (db/subcategory_matching.sql
-- qaydası ilə). Yalnız açıq profil sahələri qaytarılır.
create or replace function public.ellit_category_active_providers(p_cat uuid, p_limit int default 30)
returns table (id uuid, name text, avatar_url text, rating numeric, reviews int,
               subcategory_ids uuid[])
language sql stable security definer set search_path = public as $$
  select p.id,
         coalesce(nullif(trim(p.name), ''), 'Usta'),
         nullif(trim(p.avatar_url), ''),
         rv.avg_rating,
         coalesce(rv.cnt, 0)::int,
         coalesce((select array_agg(s.id order by s.label)
                     from service_subcategories s
                    where s.category_id = p_cat
                      and public.ellit_provider_serves(p.specialties, p_cat, s.id)),
                  '{}'::uuid[])
    from profiles p
    join users u on u.id = p.id and u.is_active
    left join lateral (
      select round(avg(r.rating)::numeric, 1) as avg_rating, count(*) as cnt
        from provider_reviews r where r.provider_id = p.id and r.rating is not null
    ) rv on true
   where lower(coalesce(p.role, '')) in ('provider', 'pro', 'seller')
     and coalesce(p.is_online, false)
     and coalesce(array_length(p.specialties, 1), 0) > 0
     and not exists (select 1 from provider_status ps
                      where ps.provider_id = p.id and ps.blocked)
     and public.ellit_provider_serves(p.specialties, p_cat, null)
   order by rv.avg_rating desc nulls last, rv.cnt desc nulls last,
            p.last_seen_at desc nulls last
   limit greatest(1, least(coalesce(p_limit, 30), 100))
$$;
