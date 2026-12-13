"""Admin sifarişin tərəfləri ilə yazışır: sifarişi verən müştəri və təklif
vermiş / sifarişi qəbul etmiş usta.

Ayrıca çat sistemi yoxdur — mövcud dəstək çatı işlədilir: hər istifadəçi üçün
"order" kateqoriyalı dəstək söhbəti (marketplace.open_support_conversation).
Mesajı "Ellit Dəstək" hesabı göndərir, istifadəçi onu tətbiqdə Dəstək →
Sifariş bölməsində görür və cavab yazır; cavab adminə Dəstək çatı
səhifəsində də gəlir. Bildiriş `support` növündədir — telefonda toxunanda
birbaşa həmin söhbət açılır (mobil tətbiqdə dəyişiklik lazım deyil).

Mesajın əvvəlinə sifarişin nömrəsi (#26-635 — tətbiqdə göstərilən kimi) və
adı yazılır ki, istifadəçi hansı sifarişdən söhbət getdiyini bilsin; eyni
sifariş üçün son 12 saatda başlıq artıq yazılıbsa təkrarlanmır.
"""
from __future__ import annotations

import re
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services import marketplace
from app.services.realtime import publish

MAX_BODY = 2000
HEADER_REPEAT_HOURS = 12


class ChatError(Exception):
    def __init__(self, message: str, code: str = "P0001", status: int = 400):
        super().__init__(message)
        self.code = code
        self.status = status


def _uuid(v: Any, what: str) -> uuid.UUID:
    try:
        return v if isinstance(v, uuid.UUID) else uuid.UUID(str(v))
    except (TypeError, ValueError):
        raise ChatError(f"Yanlış {what}", "22P02") from None


def order_code(order_id: Any, created_at: datetime | None) -> str:
    """Mobil tətbiqdəki nömrə ilə eyni (my_opportunities_screen._orderNo):
    #<ilin son 2 rəqəmi>-<id-dəki rəqəmlərin son 3-ü>."""
    yy = (created_at or datetime.now()).year % 100
    digits = re.sub(r"\D", "", str(order_id))
    seq = digits[-3:] if len(digits) >= 3 else digits.rjust(3, "0")
    return f"#{yy}-{seq}"


async def _order(db: AsyncSession, opp_id: uuid.UUID):
    row = (await db.execute(text(
        "select id, title, created_at, created_by, status, accepted_offer_id"
        "  from opportunities where id = :o"), {"o": opp_id})).first()
    if row is None:
        raise ChatError("Sifariş tapılmadı", "P0002", 404)
    return row


async def _participant(db: AsyncSession, opp, user_id: uuid.UUID) -> dict:
    """Yazışmaq olar: sifarişin müştərisi və ya bu sifarişə təklif vermiş usta."""
    if opp.created_by == user_id:
        return {"role": "customer", "accepted": False, "offer_status": None}
    offer = (await db.execute(text(
        "select id, status from opportunities_offers"
        " where opportunity_id = :o and provider_id = :u"
        " order by (id = :a) desc nulls last,"
        "          (status in ('accepted', 'completed')) desc, created_at desc limit 1"),
        {"o": opp.id, "u": user_id, "a": opp.accepted_offer_id})).first()
    if offer is None:
        raise ChatError("Bu istifadəçi sifarişin tərəfi deyil", "42501", 403)
    accepted = offer.id == opp.accepted_offer_id or offer.status in ("accepted", "completed")
    return {"role": "provider", "accepted": accepted, "offer_status": offer.status}


async def _user(db: AsyncSession, user_id: uuid.UUID) -> dict:
    row = (await db.execute(text(
        "select u.id, u.email, coalesce(p.phone_number, u.phone) as phone,"
        "       coalesce(nullif(p.name, ''), u.email, u.phone, 'İstifadəçi') as name,"
        "       p.avatar_url"
        "  from users u left join profiles p on p.id = u.id where u.id = :u"),
        {"u": user_id})).mappings().first()
    if row is None:
        raise ChatError("İstifadəçi tapılmadı", "P0002", 404)
    return dict(row)


async def _existing_conversation(db: AsyncSession, user_id: uuid.UUID):
    support = await marketplace.support_user_id(db)
    row = (await db.execute(text(
        "select id from conversations where opportunity_id is null and category = 'order'"
        "   and customer_id = :u and provider_id = :s"),
        {"u": user_id, "s": support})).first()
    return (row.id if row else None), support


async def thread(db: AsyncSession, *, opportunity_id: Any, user_id: Any, limit: Any = 100) -> dict:
    """Admin pəncərəsi: istifadəçi, sifariş və "Sifariş" dəstək söhbətinin
    son mesajları. Açılanda istifadəçinin oxunmamış mesajları oxunmuş olur."""
    opp = await _order(db, _uuid(opportunity_id, "sifariş"))
    uid = _uuid(user_id, "istifadəçi")
    part = await _participant(db, opp, uid)
    try:
        n = max(1, min(int(limit or 100), 300))
    except (TypeError, ValueError):
        n = 100
    try:
        conv_id, support_id = await _existing_conversation(db, uid)
    except marketplace.OpError as e:
        raise ChatError(str(e), "P0001", 503) from e
    messages: list[dict] = []
    if conv_id is not None:
        rows = (await db.execute(text(
            "select id, sender_id, body, created_at, read_at from chat_messages"
            " where conversation_id = :c order by created_at desc limit :n"),
            {"c": conv_id, "n": n})).mappings()
        messages = [
            {**dict(r), "from_support": r["sender_id"] != uid} for r in rows
        ][::-1]
        res = await db.execute(text(
            "update chat_messages set read_at = now()"
            " where conversation_id = :c and sender_id = :u and read_at is null"),
            {"c": conv_id, "u": uid})
        if res.rowcount:
            await db.commit()
    return {
        "conversation_id": conv_id,
        "support_id": support_id,
        "user": {**await _user(db, uid), **part},
        "order": {"id": opp.id, "code": order_code(opp.id, opp.created_at),
                  "title": opp.title, "status": opp.status},
        "messages": messages,
    }


async def send(db: AsyncSession, *, admin_id: uuid.UUID, opportunity_id: Any,
               user_id: Any, body: Any) -> dict:
    opp = await _order(db, _uuid(opportunity_id, "sifariş"))
    uid = _uuid(user_id, "istifadəçi")
    msg = str(body or "").strip()
    if not msg:
        raise ChatError("Mesaj boşdur", "22023")
    if len(msg) > MAX_BODY:
        raise ChatError(f"Mesaj ən çox {MAX_BODY} simvol ola bilər", "22023")
    part = await _participant(db, opp, uid)
    try:
        conv_id, _ = await marketplace.open_support_conversation(
            db, caller_id=uid, category="order", user_role=part["role"])
    except marketplace.OpError as e:
        raise ChatError(str(e), "P0001", getattr(e, "status", 400)) from e
    support_id = (await db.execute(text(
        "select provider_id from conversations where id = :c"), {"c": conv_id})).scalar_one()

    code = order_code(opp.id, opp.created_at)
    header = f"📦 Sifariş {code} · {(opp.title or '').strip()[:80]}"
    recent_header = (await db.execute(text(
        "select 1 from chat_messages where conversation_id = :c and sender_id = :s"
        "   and created_at > now() - make_interval(hours => :h)"
        "   and split_part(body, E'\\n', 1) = :hd limit 1"),
        {"c": conv_id, "s": support_id, "h": HEADER_REPEAT_HOURS, "hd": header})).first()
    full = msg if recent_header else f"{header}\n\n{msg}"

    row = (await db.execute(text(
        "insert into chat_messages (conversation_id, sender_id, body)"
        " values (:c, :s, :b) returning id, created_at"),
        {"c": conv_id, "s": support_id, "b": full})).first()
    await db.execute(text(
        "update conversations set last_message_at = :t, last_message_preview = :p"
        " where id = :c"), {"t": row.created_at, "p": full[:120], "c": conv_id})
    await db.execute(text(
        "insert into notifications (user_id, type, kind, title, body, related_id)"
        " values (:u, 'support', 'support', :t, :b, :r)"),
        {"u": uid, "t": f"Ellit Dəstək · sifariş {code}", "b": msg[:140], "r": str(conv_id)})
    await db.execute(text(
        "insert into audit_log (actor_id, action, target_type, target_id, payload)"
        " values (:a, 'admin_order_message', 'opportunity', :t,"
        " jsonb_build_object('user_id', cast(:u as text), 'conversation_id', cast(:c as text)))"),
        {"a": admin_id, "t": str(opp.id), "u": str(uid), "c": str(conv_id)})
    await db.commit()
    await publish(uid, "chat.message", {
        "conversation_id": str(conv_id), "message_id": str(row.id),
        "sender_id": str(support_id), "body": full, "is_support": True})
    return {
        "conversation_id": conv_id,
        "message": {"id": row.id, "sender_id": support_id, "body": full,
                    "created_at": row.created_at, "read_at": None, "from_support": True},
    }
