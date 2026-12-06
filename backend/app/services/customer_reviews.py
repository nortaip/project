"""Usta → müştəri rəyi (sxem: db/customer_reviews.sql, RPC-lər:
app/compat/rpc_customer_reviews.py).

Müştərinin ustaya verdiyi rəydən (provider_reviews) ayrıdır:
  * usta işi bitirəndən sonra müştərini 1–5 ulduz + şərhlə qiymətləndirir;
  * bir işə bir rəy, sonradan dəyişdirilmir (admin silə bilər);
  * ustalar yeni sifarişdə müştərinin ortalama reytinqini və son şərhləri görür;
  * müştəri özünün yalnız ortalamasını və sayını görür (şərhləri yox).
"""
from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

ADMIN_ROLES = {"admin", "superadmin", "master"}
MAX_COMMENT = 1000
# 1–2 ulduz verən usta səbəbi yazmalıdır — digər ustalar nəyə görə olduğunu bilsin
LOW_RATING = 2


class ReviewError(Exception):
    def __init__(self, message: str, code: str = "P0001", status: int = 400):
        super().__init__(message)
        self.code = code
        self.status = status


def _uuid(v: Any, what: str) -> uuid.UUID:
    try:
        return v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))
    except (TypeError, ValueError):
        raise ReviewError(f"Yanlış {what}", "22P02") from None


async def caller_role(db: AsyncSession, uid: uuid.UUID) -> str:
    """Rol bazadan (token-dəki rol köhnə ola bilər). profiles.role üstündür."""
    row = (await db.execute(text(
        "select coalesce(p.role, u.role) as role from users u "
        "left join profiles p on p.id = u.id where u.id = :u"), {"u": uid})).first()
    return (row.role if row else "") or ""


def _can_see_comments(role: str) -> bool:
    return role == "provider" or role in ADMIN_ROLES


async def submit(db: AsyncSession, uid: uuid.UUID, offer_id: Any, rating: Any,
                 comment: Any) -> dict:
    oid = _uuid(offer_id, "təklif")
    try:
        r = int(Decimal(str(rating)))
    except Exception:
        raise ReviewError("Reytinq 1–5 arası olmalıdır", "22023") from None
    if r < 1 or r > 5 or Decimal(str(rating)) != r:
        raise ReviewError("Reytinq 1–5 arası olmalıdır", "22023")
    c = (str(comment).strip() if comment is not None else "") or None
    if c and len(c) > MAX_COMMENT:
        raise ReviewError(f"Şərh ən çox {MAX_COMMENT} simvol ola bilər", "22023")
    if r <= LOW_RATING and (c is None or len(c) < 5):
        raise ReviewError("1–2 ulduz üçün səbəbi qısaca yazın", "22023")

    job = (await db.execute(text(
        "select oo.id, oo.provider_id, oo.status as offer_status, "
        "       op.id as opp_id, op.status as opp_status, op.created_by, op.accepted_offer_id "
        "  from opportunities_offers oo join opportunities op on op.id = oo.opportunity_id "
        " where oo.id = :o"), {"o": oid})).first()
    if job is None:
        raise ReviewError("İş tapılmadı", "P0002", 404)
    if job.provider_id != uid:
        raise ReviewError("Bu iş sizin deyil", "42501", 403)
    if job.created_by is None or job.created_by == uid:
        raise ReviewError("Bu işin müştərisi yoxdur", "22023")
    done = job.offer_status == "completed" or (
        job.opp_status in ("completed", "pending_review")
        and (job.accepted_offer_id == oid or job.offer_status == "accepted"))
    if not done:
        raise ReviewError("Müştərini yalnız iş bitəndən sonra qiymətləndirə bilərsiniz",
                          "42501", 403)
    try:
        async with db.begin_nested():
            row = (await db.execute(text(
                "insert into customer_reviews (offer_id, opportunity_id, provider_id, "
                "                              customer_id, rating, comment) "
                "values (:o, :opp, :p, :c, :r, :cm) "
                "returning id, offer_id, customer_id, rating, comment, created_at"),
                {"o": oid, "opp": job.opp_id, "p": uid, "c": job.created_by,
                 "r": r, "cm": c})).mappings().one()
    except IntegrityError:
        raise ReviewError("Bu iş üçün müştəriyə artıq rəy yazmısınız", "23505", 409) from None
    await db.commit()
    return dict(row)


async def mine(db: AsyncSession, uid: uuid.UUID, offer_ids: Any) -> list[dict]:
    """Ustanın yazdığı rəylər (verilən təkliflər üzrə, boşdursa son 200)."""
    ids = [_uuid(x, "təklif") for x in (offer_ids or [])][:500]
    sql = ("select offer_id, customer_id, rating, comment, created_at from customer_reviews "
           "where provider_id = :p")
    params: dict[str, Any] = {"p": uid}
    if ids:
        sql += " and offer_id = any(:ids)"
        params["ids"] = ids
    sql += " order by created_at desc limit 500"
    return [dict(r) for r in (await db.execute(text(sql), params)).mappings()]


async def ratings(db: AsyncSession, uid: uuid.UUID, customer_ids: Any) -> list[dict]:
    """Bir neçə müştərinin ortalama reytinqi. Usta/admin hamısını, digərləri
    yalnız özünü görür. Rəyi olmayan müştəri siyahıda olmur."""
    ids = [_uuid(x, "istifadəçi") for x in (customer_ids or [])][:300]
    if not ids:
        return []
    if not _can_see_comments(await caller_role(db, uid)):
        ids = [i for i in ids if i == uid]
        if not ids:
            return []
    rows = (await db.execute(text(
        "select customer_id, round(avg(rating)::numeric, 2) as rating, count(*)::int as reviews "
        "  from customer_reviews where customer_id = any(:ids) group by customer_id"),
        {"ids": ids})).mappings()
    return [dict(r) for r in rows]


async def summary(db: AsyncSession, uid: uuid.UUID, customer_id: Any,
                  limit: Any = 10) -> dict:
    cid = _uuid(customer_id, "istifadəçi")
    role = await caller_role(db, uid)
    staff = _can_see_comments(role)
    if cid != uid and not staff:
        raise ReviewError("İcazə yoxdur", "42501", 403)
    agg = (await db.execute(text(
        "select coalesce(round(avg(rating)::numeric, 2), 0) as rating, count(*)::int as reviews, "
        "       count(*) filter (where rating = 5)::int as r5, "
        "       count(*) filter (where rating = 4)::int as r4, "
        "       count(*) filter (where rating = 3)::int as r3, "
        "       count(*) filter (where rating = 2)::int as r2, "
        "       count(*) filter (where rating = 1)::int as r1 "
        "  from customer_reviews where customer_id = :c"), {"c": cid})).mappings().one()
    out: dict[str, Any] = {
        "customer_id": cid,
        "rating": agg["rating"],
        "reviews": agg["reviews"],
        "distribution": {str(k): agg[f"r{k}"] for k in (5, 4, 3, 2, 1)},
        "recent": [],
    }
    # Şərhlər yalnız başqa müştəriyə baxan usta/admin üçün (özününkü yox)
    if staff and cid != uid:
        try:
            n = max(1, min(int(limit or 10), 50))
        except (TypeError, ValueError):
            n = 10
        rows = (await db.execute(text(
            "select r.rating, r.comment, r.created_at, sc.label as category "
            "  from customer_reviews r "
            "  left join opportunities op on op.id = r.opportunity_id "
            "  left join service_categories sc on sc.id = op.category_id "
            " where r.customer_id = :c order by r.created_at desc limit :n"),
            {"c": cid, "n": n})).mappings()
        out["recent"] = [dict(r) for r in rows]
    return out


# ── Admin ──────────────────────────────────────────────────────────
async def admin_list(db: AsyncSession, customer_id: Any = None, limit: Any = 100) -> list[dict]:
    try:
        n = max(1, min(int(limit or 100), 500))
    except (TypeError, ValueError):
        n = 100
    sql = ("select r.id, r.offer_id, r.opportunity_id, r.rating, r.comment, r.created_at, "
           "       r.customer_id, cp.name as customer_name, "
           "       r.provider_id, pp.name as provider_name, op.title as job_title "
           "  from customer_reviews r "
           "  left join profiles cp on cp.id = r.customer_id "
           "  left join profiles pp on pp.id = r.provider_id "
           "  left join opportunities op on op.id = r.opportunity_id ")
    params: dict[str, Any] = {"n": n}
    if customer_id:
        sql += "where r.customer_id = :c "
        params["c"] = _uuid(customer_id, "istifadəçi")
    sql += "order by r.created_at desc limit :n"
    return [dict(r) for r in (await db.execute(text(sql), params)).mappings()]


async def admin_delete(db: AsyncSession, review_id: Any) -> dict:
    rid = _uuid(review_id, "rəy")
    row = (await db.execute(text("delete from customer_reviews where id = :i returning id"),
                            {"i": rid})).first()
    if row is None:
        raise ReviewError("Rəy tapılmadı", "P0002", 404)
    await db.commit()
    return {"id": rid, "deleted": True}
