"""Yalnız oxuma: müştəri rəyləri və dəstək yazışmaları — analiz üçün.

    GET /api/v1/insights/feedback?days=14
    Başlıq: X-Insights-Key: <INSIGHTS_API_KEY>

Kim istifadə edir: Claude (kod köməkçisi) istifadəçi rəylərini oxuyub
problemləri təhlil etsin deyə. Açar serverin .env faylındadır
(`./set-env.sh INSIGHTS_API_KEY ...`); təyin olunmayıbsa giriş nöqtəsi
ümumiyyətlə yoxdur (404).

Qaytarır: dəstək çatı yazışmaları, usta rəyləri (ulduz + şərh), şikayətlər,
ləğv səbəbləri və usta müraciətləri. Heç nə dəyişmir. Mətnlərdəki telefon və
e-poçt ünvanları gizlədilir; hər oxuma Server jurnalına yazılır.
"""
from __future__ import annotations

import hmac
import logging
import re
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.db.session import get_db

router = APIRouter(prefix="/insights", tags=["insights"])
log = logging.getLogger("ellit.insights")

_PHONE = re.compile(r"\+?\d[\d\s\-()]{6,}\d")
_EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")


def _mask(t: str | None) -> str | None:
    if not t:
        return t
    return _PHONE.sub("[telefon]", _EMAIL.sub("[e-poçt]", t))


def _require_key(x_insights_key: str | None = Header(default=None)) -> None:
    key = settings.INSIGHTS_API_KEY or ""
    if len(key) < 32:
        raise HTTPException(status_code=404, detail="Not Found")
    if not x_insights_key or not hmac.compare_digest(x_insights_key.strip(), key):
        raise HTTPException(status_code=401, detail="Açar yanlışdır")


def _iso(v) -> str | None:
    return v.isoformat() if v is not None else None


@router.get("/feedback", dependencies=[Depends(_require_key)])
async def feedback(
    days: int = Query(14, ge=1, le=180),
    limit: int = Query(300, ge=1, le=2000),
    db: AsyncSession = Depends(get_db),
) -> dict:
    since = datetime.now(timezone.utc) - timedelta(days=days)
    cats = {r.id: r.label for r in (await db.execute(text(
        "select id::text as id, label from service_categories"
        " union all select s.id::text, c.label || ' › ' || s.label"
        "   from service_subcategories s join service_categories c on c.id = s.category_id"
    ))).all()}

    # ── Dəstək çatı: istifadəçi ↔ dəstək ──
    convs = (await db.execute(text(
        "select c.id, c.category, c.customer_id, c.last_message_at,"
        "       p.name, p.role"
        "  from conversations c left join profiles p on p.id = c.customer_id"
        " where c.opportunity_id is null and c.category is not null"
        "   and c.last_message_at >= :s"
        " order by c.last_message_at desc limit :l"), {"s": since, "l": limit})).all()
    msgs: dict = {}
    if convs:
        for m in (await db.execute(text(
            "select conversation_id, sender_id, body, attachments, created_at"
            "  from chat_messages where conversation_id = any(:ids) and created_at >= :s"
            " order by created_at"), {"ids": [c.id for c in convs], "s": since})).all():
            msgs.setdefault(m.conversation_id, []).append(m)
    support = []
    for c in convs:
        items = msgs.get(c.id, [])
        if not items:
            continue
        support.append({
            "conversation": str(c.id)[:8],
            "topic": c.category,
            "user": {"name": c.name, "role": c.role},
            "messages": [{
                "at": _iso(m.created_at),
                "from": "user" if m.sender_id == c.customer_id else "support",
                "text": _mask(m.body) or ("[fayl]" if m.attachments else ""),
            } for m in items],
        })

    # ── Usta rəyləri (müştərinin ulduzu və şərhi) ──
    reviews = [{
        "at": _iso(r.created_at), "rating": r.rating, "comment": _mask(r.comment),
        "provider": r.provider_name, "customer": r.customer_name, "order": r.title,
    } for r in (await db.execute(text(
        "select r.created_at, r.rating, r.comment, pp.name as provider_name,"
        "       cp.name as customer_name, op.title"
        "  from provider_reviews r"
        "  left join profiles pp on pp.id = r.provider_id"
        "  left join opportunities_offers o on o.id = r.offer_id"
        "  left join opportunities op on op.id = o.opportunity_id"
        "  left join profiles cp on cp.id = op.created_by"
        " where r.created_at >= :s order by r.created_at desc limit :l"),
        {"s": since.replace(tzinfo=None), "l": limit})).all()]

    # ── Şikayətlər ──
    disputes = [{
        "at": _iso(d.created_at), "reason": d.reason, "status": d.status,
        "description": _mask(d.description), "order": d.title, "raised_by": d.role,
        "resolution": _mask(d.resolution_notes),
    } for d in (await db.execute(text(
        "select d.created_at, d.reason, d.status, d.description, d.resolution_notes,"
        "       op.title, p.role"
        "  from disputes d left join opportunities op on op.id = d.opportunity_id"
        "  left join profiles p on p.id = d.raised_by"
        " where d.created_at >= :s order by d.created_at desc limit :l"),
        {"s": since, "l": limit})).all()]

    # ── Ləğv olunmuş sifarişlərin səbəbləri ──
    cancellations = [{
        "at": _iso(o.created_at), "order": o.title, "category": cats.get(o.cat or ""),
        "reason": _mask(o.cancellation_reason),
    } for o in (await db.execute(text(
        "select created_at, title, category_id::text as cat, cancellation_reason"
        "  from opportunities where status = 'cancelled'"
        "   and coalesce(cancellation_reason, '') <> '' and created_at >= :s"
        " order by created_at desc limit :l"), {"s": since, "l": limit})).all()]

    # ── Usta müraciətləri (nə ustası olmaq istəyirlər) ──
    provider_requests = [{
        "at": _iso(r.created_at), "status": r.status, "name": r.name,
        "fields": [cats.get(s, s) for s in (r.specialties or [])],
        "about": _mask(r.about), "message": _mask(r.message),
        "experience_years": r.experience_years, "admin_note": _mask(r.admin_note),
    } for r in (await db.execute(text(
        "select r.created_at, r.status, r.specialties, r.about, r.message,"
        "       r.experience_years, r.admin_note, p.name"
        "  from provider_requests r left join profiles p on p.id = r.user_id"
        " where r.created_at >= :s order by r.created_at desc limit :l"),
        {"s": since, "l": limit})).all()]

    log.info("Insights oxundu (%d gün): %d dəstək söhbəti, %d rəy, %d şikayət,"
             " %d ləğv, %d usta müraciəti", days, len(support), len(reviews),
             len(disputes), len(cancellations), len(provider_requests))
    return {
        "since": since.isoformat(), "days": days,
        "counts": {"support": len(support), "reviews": len(reviews),
                   "disputes": len(disputes), "cancellations": len(cancellations),
                   "provider_requests": len(provider_requests)},
        "support": support, "reviews": reviews, "disputes": disputes,
        "cancellations": cancellations, "provider_requests": provider_requests,
    }
