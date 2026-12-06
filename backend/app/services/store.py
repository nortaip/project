"""Mağaza modulu — biznes məntiqi (RPC-lər: app/compat/rpc_store.py, sxem:
db/store.sql).

Rollar:
  * admin   — şirkət (mağaza) yaradır, komissiyanı və aktivliyi təyin edir,
              şirkətə panel hesabı verir, balansı düzəldir (ödəniş/borc).
  * şirkət  — store_members üzvü: məhsullar (qiymət, endirim, stok), sifariş
              statusları (qəbul → hazırlanır → hazırdır → kuryerə verildi),
              çatdırılma haqqı, ödəniş üsulları.
  * müştəri — sifariş verir (kart / qapıda nağd), statusu izləyir, sifarişi
              təhvil alanda öz tətbiqində imza atır → "Çatdırıldı".

Pul: kartla ödəniş Ellit-ə gəlir — çatdırılanda şirkət balansına
(cəm − komissiya) yazılır; nağdı kuryer alır — komissiya şirkət balansından
çıxılır (balans mənfiyə düşə bilər = şirkətin Ellit-ə borcu).
"""
from __future__ import annotations

import base64
import binascii
import logging
import time
import uuid
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.notify import dispatch, insert_notification

log = logging.getLogger("ellit.store")

ACTIVE = ("new", "preparing", "ready", "on_the_way")
FINAL = ("delivered", "cancelled")

# Şirkətin edə biləcəyi keçidlər
_STORE_TRANSITIONS = {
    "new": {"preparing", "cancelled"},
    "preparing": {"ready", "on_the_way", "cancelled"},
    "ready": {"on_the_way", "cancelled"},
}

STATUS_TEXT = {
    "pending_payment": "Ödəniş gözlənilir",
    "new": "Mağazanın təsdiqi gözlənilir",
    "preparing": "Hazırlanır",
    "ready": "Hazırdır, kuryerə veriləcək",
    "on_the_way": "Kuryerə verildi — yoldadır",
    "delivered": "Çatdırıldı",
    "cancelled": "Ləğv edildi",
}

# Müştəriyə status bildirişləri
_CUSTOMER_NOTICE = {
    "preparing": ("Sifarişiniz qəbul edildi", "#{no} hazırlanır."),
    "ready": ("Sifarişiniz hazırdır", "#{no} kuryerə verilməyə hazırdır."),
    "on_the_way": ("Sifarişiniz yoldadır 🚚",
                   "#{no} kuryerə verildi. Təhvil alanda tətbiqdə imza atın."),
}

_MAX_ITEMS = 50
_MAX_PRICE = Decimal("100000")


class StoreError(Exception):
    """İstifadəçiyə göstərilən səhv (Azərbaycan dilində) → RPC 400."""


class StoreForbidden(StoreError):
    """İcazə yoxdur → RPC 403."""


class StoreNotFound(StoreError):
    """Tapılmadı → RPC 404."""


# ── Köməkçilər ────────────────────────────────────────────────────
def money(value: Any) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.01"), ROUND_HALF_UP)


def final_price(price: Any, discount_pct: Any) -> Decimal:
    return money(Decimal(str(price)) * (Decimal(100) - Decimal(str(discount_pct or 0)))
                 / Decimal(100))


def _uuid(value: Any, what: str = "id") -> uuid.UUID:
    try:
        return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))
    except (ValueError, TypeError, AttributeError) as e:
        raise StoreError(f"Yanlış {what}") from e


def _dec(value: Any, what: str, *, lo: Decimal, hi: Decimal) -> Decimal:
    try:
        d = Decimal(str(value).strip().replace(",", "."))
    except (InvalidOperation, ValueError, AttributeError) as e:
        raise StoreError(f"{what} düzgün deyil") from e
    if not d.is_finite() or d < lo or d > hi:
        raise StoreError(f"{what} {lo}–{hi} aralığında olmalıdır")
    return money(d)


def _text(value: Any, what: str, *, max_len: int, required: bool = False,
          min_len: int = 1) -> str | None:
    s = str(value).strip() if value is not None else ""
    if not s:
        if required:
            raise StoreError(f"{what} yazın")
        return None
    if len(s) < min_len or len(s) > max_len:
        raise StoreError(f"{what} {min_len}–{max_len} simvol olmalıdır")
    return s


def _bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    return str(value).lower() in ("1", "true", "yes", "on")


def _row(r) -> dict:
    return dict(r._mapping) if r is not None else None


async def _event(db: AsyncSession, order_id, status: str, actor_id=None,
                 note: str | None = None) -> None:
    await db.execute(text(
        "insert into store_order_events (order_id, status, actor_id, note)"
        " values (:o, :s, :a, :n)"), {"o": order_id, "s": status, "a": actor_id, "n": note})


async def _member_ids(db: AsyncSession, store_id) -> list[str]:
    rows = (await db.execute(text(
        "select m.user_id from store_members m join users u on u.id = m.user_id"
        " where m.store_id = :s and u.is_active"), {"s": store_id})).all()
    return [str(r.user_id) for r in rows]


async def _notify(db: AsyncSession, user_ids, title: str, body: str, order_id,
                  link: str) -> list[tuple]:
    out = []
    for uid in user_ids:
        await insert_notification(db, user_id=uid, ntype="store_order", kind="store_order",
                                  title=title, body=body, related_id=str(order_id), link=link)
        out.append((uid, title, body, {"type": "store_order", "related_id": str(order_id),
                                       "link": link}))
    return out


def _send(notices: list[tuple]) -> None:
    for uid, title, body, data in notices:
        dispatch(uid, title, body, data)


def _customer_link(order_id) -> str:
    return f"/magaza/sifaris/{order_id}"


def _store_link(order_id) -> str:
    return f"/magaza-panel/sifarisler/{order_id}"


async def _require_member(db: AsyncSession, store_id, user_id) -> dict:
    store = _row((await db.execute(text(
        "select s.*, m.role as member_role from stores s"
        "  join store_members m on m.store_id = s.id and m.user_id = :u"
        " where s.id = :s"), {"s": store_id, "u": user_id})).first())
    if store is None:
        raise StoreForbidden("Bu mağazaya giriş icazəniz yoxdur")
    return store


async def _ledger(db: AsyncSession, store_id, ltype: str, amount: Decimal, *,
                  order_id=None, note: str | None = None, actor=None) -> Decimal:
    bal = (await db.execute(text(
        "update stores set balance = balance + :a where id = :s returning balance"),
        {"a": amount, "s": store_id})).scalar_one()
    await db.execute(text(
        "insert into store_ledger (store_id, type, amount, balance_after, order_id, note,"
        " created_by) values (:s, :t, :a, :b, :o, :n, :c)"),
        {"s": store_id, "t": ltype, "a": amount, "b": bal, "o": order_id, "n": note,
         "c": actor})
    return bal


# ── İctimai kataloq ───────────────────────────────────────────────
_PRODUCT_COLS = (
    "p.id, p.store_id, p.title, p.description, p.category, p.images, p.price,"
    " p.discount_pct, p.stock, p.is_active, p.sort, p.created_at,"
    " round(p.price * (100 - p.discount_pct) / 100, 2) as final_price,"
    " (p.stock is null or p.stock > 0) as in_stock")


async def list_stores(db: AsyncSession) -> list[dict]:
    rows = (await db.execute(text(
        "select s.id, s.name, s.description, s.logo_url, s.phone, s.delivery_fee,"
        "       s.cash_enabled, s.card_enabled,"
        "       (select count(*) from store_products p"
        "         where p.store_id = s.id and p.is_active)::int as product_count"
        "  from stores s where s.is_active"
        " order by product_count desc, s.name"))).all()
    return [_row(r) for r in rows]


async def store_info(db: AsyncSession, store_id) -> dict:
    sid = _uuid(store_id, "mağaza")
    s = _row((await db.execute(text(
        "select id, name, description, logo_url, phone, address, delivery_fee,"
        "       cash_enabled, card_enabled from stores where id = :s and is_active"),
        {"s": sid})).first())
    if s is None:
        raise StoreNotFound("Mağaza tapılmadı")
    s["categories"] = [r.category for r in (await db.execute(text(
        "select distinct category from store_products"
        " where store_id = :s and is_active and category is not null and category <> ''"
        " order by category"), {"s": sid})).all()]
    return s


async def list_products(db: AsyncSession, *, store_id=None, search=None, category=None,
                        limit: Any = 60, offset: Any = 0) -> list[dict]:
    try:
        limit = max(1, min(int(limit or 60), 200))
        offset = max(0, int(offset or 0))
    except (TypeError, ValueError):
        limit, offset = 60, 0
    q = (search or "").strip()[:80]
    rows = (await db.execute(text(
        f"select {_PRODUCT_COLS}, s.name as store_name, s.logo_url as store_logo,"
        "        s.delivery_fee"
        "  from store_products p join stores s on s.id = p.store_id and s.is_active"
        " where p.is_active"
        "   and (cast(:s as uuid) is null or p.store_id = cast(:s as uuid))"
        "   and (:q = '' or p.title ilike '%' || :q || '%'"
        "        or p.description ilike '%' || :q || '%')"
        "   and (:c = '' or p.category = :c)"
        " order by (p.stock is null or p.stock > 0) desc, p.sort, p.created_at desc"
        " limit :l offset :o"),
        {"s": str(_uuid(store_id, "mağaza")) if store_id else None, "q": q,
         "c": (category or "").strip()[:60], "l": limit, "o": offset})).all()
    return [_row(r) for r in rows]


async def get_product(db: AsyncSession, product_id) -> dict:
    p = _row((await db.execute(text(
        f"select {_PRODUCT_COLS}, s.name as store_name, s.logo_url as store_logo,"
        "        s.delivery_fee, s.cash_enabled, s.card_enabled, s.phone as store_phone"
        "  from store_products p join stores s on s.id = p.store_id and s.is_active"
        " where p.id = :p and p.is_active"), {"p": _uuid(product_id, "məhsul")})).first())
    if p is None:
        raise StoreNotFound("Məhsul tapılmadı")
    return p


# ── Sifariş vermək ────────────────────────────────────────────────
def _parse_items(items: Any) -> dict[uuid.UUID, int]:
    if not isinstance(items, list) or not items:
        raise StoreError("Səbət boşdur")
    out: dict[uuid.UUID, int] = {}
    for it in items:
        if not isinstance(it, dict):
            raise StoreError("Səbət düzgün deyil")
        pid = _uuid(it.get("product_id"), "məhsul")
        try:
            qty = int(it.get("quantity") or 0)
        except (TypeError, ValueError) as e:
            raise StoreError("Say düzgün deyil") from e
        if qty < 1 or qty > 99:
            raise StoreError("Hər məhsuldan 1–99 ədəd sifariş etmək olar")
        out[pid] = min(99, out.get(pid, 0) + qty)
    if len(out) > _MAX_ITEMS:
        raise StoreError(f"Bir sifarişdə ən çox {_MAX_ITEMS} məhsul ola bilər")
    return out


async def checkout(db: AsyncSession, *, customer_id, store_id, items, payment_method,
                   address, latitude=None, longitude=None, contact_name=None,
                   contact_phone=None, note=None) -> dict:
    sid = _uuid(store_id, "mağaza")
    method = str(payment_method or "").strip().lower()
    if method not in ("card", "cash"):
        raise StoreError("Ödəniş üsulunu seçin: kart və ya qapıda nağd")
    addr = _text(address, "Çatdırılma ünvanı", max_len=300, required=True, min_len=5)
    lat = lng = None
    if latitude is not None and longitude is not None:
        try:
            lat, lng = float(latitude), float(longitude)
        except (TypeError, ValueError):
            lat = lng = None
        if lat is not None and not (-90 <= lat <= 90 and -180 <= lng <= 180):
            lat = lng = None
    wanted = _parse_items(items)

    store = _row((await db.execute(text(
        "select * from stores where id = :s and is_active for share"), {"s": sid})).first())
    if store is None:
        raise StoreError("Mağaza hazırda sifariş qəbul etmir")
    if method == "card" and not store["card_enabled"]:
        raise StoreError("Bu mağaza kartla ödəniş qəbul etmir")
    if method == "cash" and not store["cash_enabled"]:
        raise StoreError("Bu mağaza qapıda ödəniş qəbul etmir")

    # Spam qoruması: ödənilməmiş çox sifariş
    unpaid = (await db.execute(text(
        "select count(*) from store_orders where customer_id = :u"
        " and status = 'pending_payment' and created_at > now() - interval '1 hour'"),
        {"u": customer_id})).scalar_one()
    if unpaid >= 5:
        raise StoreError("Ödənilməmiş sifarişləriniz çoxdur — əvvəlcə onları ödəyin və ya ləğv edin")

    prof = _row((await db.execute(text(
        "select name, phone_number from profiles where id = :u"), {"u": customer_id})).first()) or {}
    phone = _text(contact_phone, "Əlaqə telefonu", max_len=32) or \
        (prof.get("phone_number") or "").strip() or None
    if not phone:
        raise StoreError("Kuryerin zəng edə bilməsi üçün əlaqə telefonu yazın")
    name = _text(contact_name, "Ad", max_len=120) or (prof.get("name") or "").strip() or None

    rows = (await db.execute(text(
        "select id, title, images, price, discount_pct, stock, is_active from store_products"
        " where store_id = :s and id = any(:ids) for update"),
        {"s": sid, "ids": list(wanted)})).all()
    found = {r.id: r for r in rows}
    lines = []
    items_total = Decimal(0)
    original_total = Decimal(0)
    for pid, qty in wanted.items():
        p = found.get(pid)
        if p is None or not p.is_active:
            raise StoreError("Səbətdəki bəzi məhsullar artıq satışda deyil — səbəti yeniləyin")
        if p.stock is not None and p.stock < qty:
            raise StoreError(f"«{p.title}» stokda kifayət qədər yoxdur (qalıb: {p.stock})")
        unit = final_price(p.price, p.discount_pct)
        line = money(unit * qty)
        items_total += line
        original_total += money(Decimal(str(p.price)) * qty)
        lines.append((p, qty, unit, line))
    items_total = money(items_total)
    delivery_fee = money(store["delivery_fee"] or 0)
    total = money(items_total + delivery_fee)
    pct = Decimal(str(store["commission_pct"]))
    commission = money(items_total * pct / 100)

    for p, qty, _unit, _line in lines:
        if p.stock is not None:
            await db.execute(text(
                "update store_products set stock = stock - :q where id = :p"),
                {"q": qty, "p": p.id})

    status = "pending_payment" if method == "card" else "new"
    order = _row((await db.execute(text(
        "insert into store_orders (store_id, customer_id, status, payment_method,"
        " items_total, discount_total, delivery_fee, total, commission_pct,"
        " commission_amount, address, latitude, longitude, contact_name, contact_phone,"
        " note) values (:s, :u, :st, :m, :it, :dt, :df, :t, :cp, :ca, :a, :la, :lo,"
        " :cn, :ph, :n) returning id, order_no, status, total"),
        {"s": sid, "u": customer_id, "st": status, "m": method, "it": items_total,
         "dt": money(original_total - items_total), "df": delivery_fee, "t": total,
         "cp": pct, "ca": commission, "a": addr, "la": lat, "lo": lng, "cn": name,
         "ph": phone, "n": _text(note, "Qeyd", max_len=500)})).first())
    for p, qty, unit, line in lines:
        await db.execute(text(
            "insert into store_order_items (order_id, product_id, title, image,"
            " original_price, unit_price, quantity, line_total)"
            " values (:o, :p, :t, :i, :op, :u, :q, :l)"),
            {"o": order["id"], "p": p.id, "t": p.title,
             "i": (p.images or [None])[0], "op": money(p.price), "u": unit, "q": qty,
             "l": line})
    await _event(db, order["id"], status, customer_id)
    notices = []
    if status == "new":
        notices = await _notify(
            db, await _member_ids(db, sid), f"Yeni sifariş #{order['order_no']}",
            f"{total} ₼ — qapıda ödəniş. Sifarişi qəbul edin.", order["id"],
            _store_link(order["id"]))
    await db.commit()
    _send(notices)
    return {"order_id": str(order["id"]), "order_no": order["order_no"],
            "status": status, "total": total, "payment_method": method,
            "needs_payment": status == "pending_payment"}


async def order_for_payment(db: AsyncSession, *, order_id, user_id) -> dict:
    """create-payment-session üçün: müştərinin ödəniş gözləyən sifarişi."""
    o = _row((await db.execute(text(
        "select id, order_no, total, status, customer_id from store_orders where id = :o"),
        {"o": _uuid(order_id, "sifariş")})).first())
    if o is None or o["customer_id"] != user_id:
        raise StoreNotFound("Sifariş tapılmadı")
    if o["status"] != "pending_payment":
        raise StoreError("Bu sifariş üçün ödəniş tələb olunmur")
    return o


async def settle_card_payment(db: AsyncSession, *, order_id, payment_id, amount,
                              success: bool) -> list[tuple]:
    """Epoint nəticəsi (payments.settle_payment çağırır; commit çağıranındır).
    Qaytarır: commit-dən sonra göndəriləcək bildirişlər."""
    o = _row((await db.execute(text(
        "select * from store_orders where id = :o for update"),
        {"o": _uuid(order_id, "sifariş")})).first())
    if o is None:
        log.warning("store payment %s: sifariş tapılmadı (%s)", payment_id, order_id)
        return []
    if not success:
        await _event(db, o["id"], "payment_failed", None, f"payment {payment_id}")
        return []
    if o["payment_status"] == "paid":
        return []
    amount = money(amount)
    if o["status"] != "pending_payment" or amount != money(o["total"]):
        # Sifariş artıq ləğv olunub (məs. 30 dəq-dən sonra) və ya məbləğ fərqlidir —
        # pul itməsin: müştərinin Ellit balansına
        bal = (await db.execute(text(
            "update profiles set balance = coalesce(balance, 0) + :a where id = :u"
            " returning balance"), {"a": amount, "u": o["customer_id"]})).scalar_one()
        await db.execute(text(
            "insert into transactions (user_id, type, amount, balance_after, description,"
            " related_id) values (:u, 'refund', :a, :b, :d, :r)"),
            {"u": o["customer_id"], "a": amount, "b": bal,
             "d": f"Mağaza sifarişi #{o['order_no']} — ödəniş balansa qaytarıldı",
             "r": str(o["id"])})
        return await _notify(
            db, [o["customer_id"]], "Ödəniş balansınıza qaytarıldı",
            f"#{o['order_no']} sifarişi aktiv deyildi — {amount} ₼ Ellit balansınıza "
            "yazıldı.", o["id"], _customer_link(o["id"]))
    await db.execute(text(
        "update store_orders set status = 'new', payment_status = 'paid', paid_at = now(),"
        " payment_id = :p where id = :o"), {"p": payment_id, "o": o["id"]})
    await _event(db, o["id"], "new", o["customer_id"], "Kartla ödənildi")
    notices = await _notify(
        db, await _member_ids(db, o["store_id"]), f"Yeni sifariş #{o['order_no']}",
        f"{o['total']} ₼ — kartla ödənilib. Sifarişi qəbul edin.", o["id"],
        _store_link(o["id"]))
    notices += await _notify(
        db, [o["customer_id"]], "Ödəniş qəbul olundu",
        f"#{o['order_no']} mağazaya göndərildi — təsdiqi gözlənilir.", o["id"],
        _customer_link(o["id"]))
    return notices


# ── Ləğv və hesablaşma ────────────────────────────────────────────
async def _cancel(db: AsyncSession, o: dict, *, by: str, actor, reason: str) -> list[tuple]:
    """Ləğv: stok bərpası, kartla ödənibsə pul müştərinin Ellit balansına."""
    await db.execute(text(
        "update store_orders set status = 'cancelled', cancelled_at = now(),"
        " cancel_reason = :r, cancelled_by = :b,"
        " payment_status = case when payment_status = 'paid' then 'refunded'"
        "                       else payment_status end"
        " where id = :o"), {"r": reason, "b": by, "o": o["id"]})
    await db.execute(text(
        "update store_products p set stock = p.stock + i.quantity"
        "  from store_order_items i"
        " where i.order_id = :o and i.product_id = p.id and p.stock is not null"),
        {"o": o["id"]})
    await _event(db, o["id"], "cancelled", actor, reason)
    refund_note = ""
    if o["payment_status"] == "paid":
        bal = (await db.execute(text(
            "update profiles set balance = coalesce(balance, 0) + :a where id = :u"
            " returning balance"), {"a": o["total"], "u": o["customer_id"]})).scalar_one()
        await db.execute(text(
            "insert into transactions (user_id, type, amount, balance_after, description,"
            " related_id) values (:u, 'refund', :a, :b, :d, :r)"),
            {"u": o["customer_id"], "a": o["total"], "b": bal,
             "d": f"Mağaza sifarişi #{o['order_no']} ləğv olundu", "r": str(o["id"])})
        refund_note = f" {money(o['total'])} ₼ Ellit balansınıza qaytarıldı."
    notices = []
    if by != "customer":
        notices += await _notify(
            db, [o["customer_id"]], f"Sifariş #{o['order_no']} ləğv edildi",
            f"Səbəb: {reason}.{refund_note}", o["id"], _customer_link(o["id"]))
    if by != "store" and o["status"] != "pending_payment":
        notices += await _notify(
            db, await _member_ids(db, o["store_id"]), f"Sifariş #{o['order_no']} ləğv edildi",
            f"{'Müştəri' if by == 'customer' else 'Admin'} ləğv etdi: {reason}", o["id"],
            _store_link(o["id"]))
    return notices


async def _deliver(db: AsyncSession, o: dict, *, actor, signature_path: str | None,
                   note: str | None) -> list[tuple]:
    """Çatdırıldı + şirkətlə hesablaşma."""
    commission = money(o["commission_amount"])
    if o["payment_method"] == "card":
        await _ledger(db, o["store_id"], "sale", money(o["total"]), order_id=o["id"],
                      note=f"Sifariş #{o['order_no']} (kart)", actor=actor)
    if commission > 0:
        await _ledger(db, o["store_id"], "commission", -commission, order_id=o["id"],
                      note=f"Sifariş #{o['order_no']} — komissiya {o['commission_pct']}%",
                      actor=actor)
    await db.execute(text(
        "update store_orders set status = 'delivered', delivered_at = now(),"
        " payment_status = 'paid', signature_path = coalesce(:sp, signature_path)"
        " where id = :o"), {"sp": signature_path, "o": o["id"]})
    await _event(db, o["id"], "delivered", actor, note)
    return await _notify(
        db, await _member_ids(db, o["store_id"]), f"Sifariş #{o['order_no']} çatdırıldı",
        "Müştəri təhvil aldığını imza ilə təsdiqlədi." if signature_path
        else (note or "Sifariş çatdırılmış kimi bağlandı."),
        o["id"], _store_link(o["id"]))


async def _lock_order(db: AsyncSession, order_id) -> dict:
    o = _row((await db.execute(text(
        "select * from store_orders where id = :o for update"),
        {"o": _uuid(order_id, "sifariş")})).first())
    if o is None:
        raise StoreNotFound("Sifariş tapılmadı")
    return o


# ── Sifariş detalları ─────────────────────────────────────────────
async def _order_payload(db: AsyncSession, o: dict, *, for_store: bool) -> dict:
    from app.compat.storage import signed_path

    items = [_row(r) for r in (await db.execute(text(
        "select product_id, title, image, original_price, unit_price, quantity, line_total"
        "  from store_order_items where order_id = :o order by title"),
        {"o": o["id"]})).all()]
    events = [_row(r) for r in (await db.execute(text(
        "select status, note, created_at from store_order_events where order_id = :o"
        " and status <> 'payment_failed' order by id"), {"o": o["id"]})).all()]
    store = _row((await db.execute(text(
        "select id, name, logo_url, phone, address from stores where id = :s"),
        {"s": o["store_id"]})).first())
    out = {k: o[k] for k in (
        "id", "order_no", "store_id", "status", "payment_method", "payment_status",
        "items_total", "discount_total", "delivery_fee", "total", "address", "latitude",
        "longitude", "contact_name", "contact_phone", "note", "cancel_reason",
        "cancelled_by", "paid_at", "accepted_at", "ready_at", "handed_at", "delivered_at",
        "cancelled_at", "created_at")}
    out["status_text"] = STATUS_TEXT.get(o["status"], o["status"])
    out["items"] = items
    out["events"] = events
    out["store"] = store
    out["signature_url"] = (signed_path("store-signatures", o["signature_path"])
                            if o.get("signature_path") else None)
    if for_store:
        out["commission_pct"] = o["commission_pct"]
        out["commission_amount"] = o["commission_amount"]
        out["customer_id"] = o["customer_id"]
        out["next_statuses"] = sorted(_STORE_TRANSITIONS.get(o["status"], set()))
    else:
        out["can_cancel"] = o["status"] in ("pending_payment", "new")
        out["can_pay"] = o["status"] == "pending_payment"
        out["can_confirm"] = o["status"] == "on_the_way"
    return out


# ── Müştəri ───────────────────────────────────────────────────────
async def my_orders(db: AsyncSession, user_id, limit: Any = 30, offset: Any = 0) -> list[dict]:
    try:
        limit = max(1, min(int(limit or 30), 100))
        offset = max(0, int(offset or 0))
    except (TypeError, ValueError):
        limit, offset = 30, 0
    rows = (await db.execute(text(
        "select o.id, o.order_no, o.status, o.payment_method, o.payment_status, o.total,"
        "       o.created_at, o.delivered_at, s.name as store_name, s.logo_url as store_logo,"
        "       (select coalesce(sum(quantity), 0) from store_order_items i"
        "         where i.order_id = o.id)::int as item_count,"
        "       (select i.image from store_order_items i where i.order_id = o.id"
        "         and i.image is not null limit 1) as image"
        "  from store_orders o join stores s on s.id = o.store_id"
        " where o.customer_id = :u order by o.created_at desc limit :l offset :f"),
        {"u": user_id, "l": limit, "f": offset})).all()
    out = []
    for r in rows:
        d = _row(r)
        d["status_text"] = STATUS_TEXT.get(d["status"], d["status"])
        out.append(d)
    return out


async def order_detail(db: AsyncSession, *, user_id, order_id) -> dict:
    o = _row((await db.execute(text("select * from store_orders where id = :o"),
                               {"o": _uuid(order_id, "sifariş")})).first())
    if o is None or o["customer_id"] != user_id:
        raise StoreNotFound("Sifariş tapılmadı")
    return await _order_payload(db, o, for_store=False)


async def customer_cancel(db: AsyncSession, *, user_id, order_id, reason=None) -> dict:
    o = await _lock_order(db, order_id)
    if o["customer_id"] != user_id:
        raise StoreNotFound("Sifariş tapılmadı")
    if o["status"] not in ("pending_payment", "new"):
        raise StoreError("Mağaza sifarişi qəbul edib — ləğv üçün mağaza ilə əlaqə saxlayın")
    notices = await _cancel(db, o, by="customer", actor=user_id,
                            reason=_text(reason, "Səbəb", max_len=300) or "Müştəri ləğv etdi")
    await db.commit()
    _send(notices)
    return {"ok": True, "refunded": o["payment_status"] == "paid"}


def _decode_signature(sig: Any) -> bytes:
    s = str(sig or "").strip()
    if s.startswith("data:"):
        s = s.split(",", 1)[-1]
    try:
        data = base64.b64decode(s, validate=True)
    except (binascii.Error, ValueError) as e:
        raise StoreError("İmza oxunmadı — yenidən imzalayın") from e
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise StoreError("İmza PNG şəkli olmalıdır")
    if len(data) < 200:
        raise StoreError("İmza boşdur — barmağınızla imza atın")
    if len(data) > 1024 * 1024:
        raise StoreError("İmza faylı çox böyükdür")
    return data


async def confirm_delivery(db: AsyncSession, *, user_id, order_id, signature) -> dict:
    """Müştəri sifarişi təhvil aldı: imza (PNG) → Çatdırıldı + hesablaşma."""
    from app.compat.storage import save_bytes

    data = _decode_signature(signature)
    o = await _lock_order(db, order_id)
    if o["customer_id"] != user_id:
        raise StoreNotFound("Sifariş tapılmadı")
    if o["status"] == "delivered":
        return {"ok": True, "already": True}
    if o["status"] != "on_the_way":
        raise StoreError("Sifariş hələ kuryerə verilməyib — təhvil aldıqdan sonra təsdiqləyin")
    path = f"orders/{o['id']}/signature-{int(time.time())}.png"
    save_bytes("store-signatures", path, data)
    notices = await _deliver(db, o, actor=user_id, signature_path=path,
                             note="Müştəri imza ilə təsdiqlədi")
    await db.commit()
    _send(notices)
    return {"ok": True}


# ── Şirkət paneli ─────────────────────────────────────────────────
async def my_stores(db: AsyncSession, user_id) -> list[dict]:
    rows = (await db.execute(text(
        "select s.id, s.name, s.description, s.logo_url, s.phone, s.address,"
        "       s.commission_pct, s.delivery_fee, s.cash_enabled, s.card_enabled,"
        "       s.balance, s.is_active, m.role as member_role,"
        "       (select count(*) from store_orders o where o.store_id = s.id"
        "         and o.status = 'new')::int as new_orders,"
        "       (select count(*) from store_orders o where o.store_id = s.id"
        "         and o.status in ('preparing', 'ready', 'on_the_way'))::int as active_orders"
        "  from store_members m join stores s on s.id = m.store_id"
        " where m.user_id = :u order by s.name"), {"u": user_id})).all()
    return [_row(r) for r in rows]


async def update_settings(db: AsyncSession, *, user_id, store_id, patch: Any) -> dict:
    sid = _uuid(store_id, "mağaza")
    store = await _require_member(db, sid, user_id)
    if not isinstance(patch, dict):
        raise StoreError("Məlumat düzgün deyil")
    vals = {
        "description": store["description"], "logo_url": store["logo_url"],
        "phone": store["phone"], "address": store["address"],
        "delivery_fee": store["delivery_fee"], "cash_enabled": store["cash_enabled"],
        "card_enabled": store["card_enabled"],
    }
    if "description" in patch:
        vals["description"] = _text(patch["description"], "Təsvir", max_len=2000)
    if "logo_url" in patch:
        vals["logo_url"] = _text(patch["logo_url"], "Loqo", max_len=500)
    if "phone" in patch:
        vals["phone"] = _text(patch["phone"], "Telefon", max_len=32)
    if "address" in patch:
        vals["address"] = _text(patch["address"], "Ünvan", max_len=300)
    if "delivery_fee" in patch:
        vals["delivery_fee"] = _dec(patch["delivery_fee"] or 0, "Çatdırılma haqqı",
                                    lo=Decimal(0), hi=Decimal(500))
    if "cash_enabled" in patch:
        vals["cash_enabled"] = _bool(patch["cash_enabled"])
    if "card_enabled" in patch:
        vals["card_enabled"] = _bool(patch["card_enabled"])
    if not vals["cash_enabled"] and not vals["card_enabled"]:
        raise StoreError("Ən azı bir ödəniş üsulu açıq olmalıdır")
    await db.execute(text(
        "update stores set description = :description, logo_url = :logo_url,"
        " phone = :phone, address = :address, delivery_fee = :delivery_fee,"
        " cash_enabled = :cash_enabled, card_enabled = :card_enabled where id = :id"),
        {**vals, "id": sid})
    await db.commit()
    return next(s for s in await my_stores(db, user_id) if s["id"] == sid)


async def panel_products(db: AsyncSession, *, user_id, store_id) -> list[dict]:
    sid = _uuid(store_id, "mağaza")
    await _require_member(db, sid, user_id)
    rows = (await db.execute(text(
        f"select {_PRODUCT_COLS},"
        "       (select coalesce(sum(i.quantity), 0) from store_order_items i"
        "          join store_orders o on o.id = i.order_id"
        "         where i.product_id = p.id and o.status = 'delivered')::int as sold"
        "  from store_products p where p.store_id = :s"
        " order by p.is_active desc, p.sort, p.created_at desc"), {"s": sid})).all()
    return [_row(r) for r in rows]


def _images(value: Any) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list):
        raise StoreError("Şəkillər siyahı olmalıdır")
    out = []
    for v in value:
        s = str(v or "").strip()
        if not s:
            continue
        if len(s) > 500:
            raise StoreError("Şəkil ünvanı çox uzundur")
        out.append(s)
    if len(out) > 8:
        raise StoreError("Ən çox 8 şəkil əlavə etmək olar")
    return out


async def save_product(db: AsyncSession, *, user_id, store_id, product: Any) -> dict:
    sid = _uuid(store_id, "mağaza")
    await _require_member(db, sid, user_id)
    if not isinstance(product, dict):
        raise StoreError("Məlumat düzgün deyil")
    stock = product.get("stock")
    if stock in ("", None):
        stock = None
    else:
        try:
            stock = int(stock)
        except (TypeError, ValueError) as e:
            raise StoreError("Stok sayı düzgün deyil") from e
        if stock < 0 or stock > 1_000_000:
            raise StoreError("Stok 0 və ya müsbət olmalıdır")
    vals = {
        "title": _text(product.get("title"), "Məhsulun adı", max_len=160, required=True,
                       min_len=2),
        "description": _text(product.get("description"), "Təsvir", max_len=4000),
        "category": _text(product.get("category"), "Kateqoriya", max_len=60),
        "images": _images(product.get("images")),
        "price": _dec(product.get("price"), "Qiymət", lo=Decimal("0.01"), hi=_MAX_PRICE),
        "discount": _dec(product.get("discount_pct") or 0, "Endirim faizi",
                         lo=Decimal(0), hi=Decimal(90)),
        "stock": stock,
        "active": _bool(product.get("is_active", True)),
        "sort": int(product.get("sort") or 0) if str(product.get("sort") or "0").lstrip(
            "-").isdigit() else 0,
    }
    pid = product.get("id")
    if pid:
        pid = _uuid(pid, "məhsul")
        row = (await db.execute(text(
            "update store_products set title = :title, description = :description,"
            " category = :category, images = :images, price = :price,"
            " discount_pct = :discount, stock = :stock, is_active = :active, sort = :sort"
            " where id = :id and store_id = :s returning id"),
            {**vals, "id": pid, "s": sid})).first()
        if row is None:
            raise StoreNotFound("Məhsul tapılmadı")
    else:
        count = (await db.execute(text(
            "select count(*) from store_products where store_id = :s"), {"s": sid})).scalar_one()
        if count >= 5000:
            raise StoreError("Məhsul limiti dolub")
        pid = (await db.execute(text(
            "insert into store_products (store_id, title, description, category, images,"
            " price, discount_pct, stock, is_active, sort) values (:s, :title, :description,"
            " :category, :images, :price, :discount, :stock, :active, :sort) returning id"),
            {**vals, "s": sid})).scalar_one()
    await db.commit()
    return _row((await db.execute(text(
        f"select {_PRODUCT_COLS} from store_products p where p.id = :p"), {"p": pid})).first())


async def delete_product(db: AsyncSession, *, user_id, product_id) -> dict:
    pid = _uuid(product_id, "məhsul")
    sid = (await db.execute(text("select store_id from store_products where id = :p"),
                            {"p": pid})).scalar()
    if sid is None:
        raise StoreNotFound("Məhsul tapılmadı")
    await _require_member(db, sid, user_id)
    await db.execute(text("delete from store_products where id = :p"), {"p": pid})
    await db.commit()
    return {"ok": True}


async def panel_orders(db: AsyncSession, *, user_id, store_id, status=None,
                       limit: Any = 50, offset: Any = 0) -> list[dict]:
    sid = _uuid(store_id, "mağaza")
    await _require_member(db, sid, user_id)
    try:
        limit = max(1, min(int(limit or 50), 200))
        offset = max(0, int(offset or 0))
    except (TypeError, ValueError):
        limit, offset = 50, 0
    st = str(status or "").strip()
    groups = {"active": ACTIVE, "new": ("new",), "done": FINAL}
    wanted = groups.get(st) or ((st,) if st in STATUS_TEXT else None)
    rows = (await db.execute(text(
        "select o.id, o.order_no, o.status, o.payment_method, o.payment_status, o.total,"
        "       o.items_total, o.delivery_fee, o.commission_amount, o.address,"
        "       o.contact_name, o.contact_phone, o.created_at, o.delivered_at,"
        "       (select coalesce(sum(quantity), 0) from store_order_items i"
        "         where i.order_id = o.id)::int as item_count"
        "  from store_orders o where o.store_id = :s and o.status <> 'pending_payment'"
        "   and (cast(:w as text[]) is null or o.status = any(cast(:w as text[])))"
        " order by (o.status = 'new') desc, o.created_at desc limit :l offset :f"),
        {"s": sid, "w": list(wanted) if wanted else None, "l": limit, "f": offset})).all()
    out = []
    for r in rows:
        d = _row(r)
        d["status_text"] = STATUS_TEXT.get(d["status"], d["status"])
        out.append(d)
    return out


async def panel_order(db: AsyncSession, *, user_id, order_id) -> dict:
    o = _row((await db.execute(text("select * from store_orders where id = :o"),
                               {"o": _uuid(order_id, "sifariş")})).first())
    if o is None or o["status"] == "pending_payment":
        raise StoreNotFound("Sifariş tapılmadı")
    await _require_member(db, o["store_id"], user_id)
    return await _order_payload(db, o, for_store=True)


async def panel_set_status(db: AsyncSession, *, user_id, order_id, status, reason=None) -> dict:
    o = await _lock_order(db, order_id)
    if o["status"] == "pending_payment":
        raise StoreNotFound("Sifariş tapılmadı")
    await _require_member(db, o["store_id"], user_id)
    new = str(status or "").strip()
    if new not in _STORE_TRANSITIONS.get(o["status"], set()):
        raise StoreError(f"«{STATUS_TEXT.get(o['status'], o['status'])}» statusundan "
                         f"«{STATUS_TEXT.get(new, new)}» statusuna keçmək olmaz")
    if new == "cancelled":
        why = _text(reason, "Ləğv səbəbi", max_len=300, required=True, min_len=3)
        notices = await _cancel(db, o, by="store", actor=user_id, reason=why)
    else:
        col = {"preparing": "accepted_at", "ready": "ready_at", "on_the_way": "handed_at"}[new]
        await db.execute(text(
            f"update store_orders set status = :s, {col} = now() where id = :o"),
            {"s": new, "o": o["id"]})
        await _event(db, o["id"], new, user_id, _text(reason, "Qeyd", max_len=300))
        title, body = _CUSTOMER_NOTICE[new]
        notices = await _notify(db, [o["customer_id"]], title,
                                body.format(no=o["order_no"]), o["id"],
                                _customer_link(o["id"]))
    await db.commit()
    _send(notices)
    return await panel_order(db, user_id=user_id, order_id=o["id"])


async def panel_ledger(db: AsyncSession, *, user_id, store_id, limit: Any = 100) -> dict:
    sid = _uuid(store_id, "mağaza")
    store = await _require_member(db, sid, user_id)
    return await _ledger_payload(db, sid, store["balance"], limit)


async def _ledger_payload(db: AsyncSession, sid, balance, limit: Any) -> dict:
    try:
        limit = max(1, min(int(limit or 100), 500))
    except (TypeError, ValueError):
        limit = 100
    rows = (await db.execute(text(
        "select l.id, l.type, l.amount, l.balance_after, l.note, l.created_at,"
        "       o.order_no from store_ledger l"
        "  left join store_orders o on o.id = l.order_id"
        " where l.store_id = :s order by l.id desc limit :l"), {"s": sid, "l": limit})).all()
    stats = _row((await db.execute(text(
        "select count(*) filter (where status = 'delivered')::int as delivered_count,"
        "       coalesce(sum(total) filter (where status = 'delivered'), 0) as delivered_total,"
        "       coalesce(sum(commission_amount) filter (where status = 'delivered'), 0)"
        "         as commission_total,"
        "       coalesce(sum(total) filter (where status = 'delivered'"
        "         and payment_method = 'cash'), 0) as cash_total,"
        "       coalesce(sum(total) filter (where status = 'delivered'"
        "         and payment_method = 'card'), 0) as card_total"
        "  from store_orders where store_id = :s"), {"s": sid})).first())
    return {"balance": balance, "stats": stats, "entries": [_row(r) for r in rows]}


# ── Admin ─────────────────────────────────────────────────────────
_STORE_FIELDS = ("name", "description", "logo_url", "phone", "address", "commission_pct",
                 "delivery_fee", "cash_enabled", "card_enabled", "is_active")


async def admin_list(db: AsyncSession) -> list[dict]:
    rows = (await db.execute(text(
        "select s.*, "
        "  (select coalesce(json_agg(json_build_object('user_id', u.id, 'email', u.email,"
        "          'name', p.name, 'phone', coalesce(p.phone_number, u.phone), 'role', m.role) order by m.created_at), '[]'::json)"
        "     from store_members m join users u on u.id = m.user_id"
        "     left join profiles p on p.id = u.id where m.store_id = s.id) as members,"
        "  (select count(*) from store_products p where p.store_id = s.id)::int as product_count,"
        "  (select count(*) from store_orders o where o.store_id = s.id"
        "    and o.status in ('new','preparing','ready','on_the_way'))::int as active_orders,"
        "  (select count(*) from store_orders o where o.store_id = s.id"
        "    and o.status = 'delivered')::int as delivered_orders,"
        "  (select coalesce(sum(o.total), 0) from store_orders o where o.store_id = s.id"
        "    and o.status = 'delivered') as delivered_total,"
        "  (select coalesce(sum(o.commission_amount), 0) from store_orders o"
        "    where o.store_id = s.id and o.status = 'delivered') as commission_total"
        "  from stores s order by s.created_at desc"))).all()
    return [_row(r) for r in rows]


async def admin_save(db: AsyncSession, *, admin_id, data: Any) -> dict:
    if not isinstance(data, dict):
        raise StoreError("Məlumat düzgün deyil")
    sid = _uuid(data["id"], "mağaza") if data.get("id") else None
    cur = None
    if sid:
        cur = _row((await db.execute(text("select * from stores where id = :s"),
                                     {"s": sid})).first())
        if cur is None:
            raise StoreNotFound("Mağaza tapılmadı")
    base = cur or {"description": None, "logo_url": None, "phone": None, "address": None,
                   "commission_pct": Decimal(10), "delivery_fee": Decimal(0),
                   "cash_enabled": True, "card_enabled": True, "is_active": True,
                   "name": None}
    vals = {k: base[k] for k in _STORE_FIELDS}
    if "name" in data or not cur:
        vals["name"] = _text(data.get("name"), "Şirkətin adı", max_len=120, required=True,
                             min_len=2)
    for k, label, mx in (("description", "Təsvir", 2000), ("logo_url", "Loqo", 500),
                         ("phone", "Telefon", 32), ("address", "Ünvan", 300)):
        if k in data:
            vals[k] = _text(data[k], label, max_len=mx)
    if "commission_pct" in data:
        vals["commission_pct"] = _dec(data["commission_pct"], "Komissiya faizi",
                                      lo=Decimal(0), hi=Decimal(100))
    if "delivery_fee" in data:
        vals["delivery_fee"] = _dec(data["delivery_fee"] or 0, "Çatdırılma haqqı",
                                    lo=Decimal(0), hi=Decimal(500))
    for k in ("cash_enabled", "card_enabled", "is_active"):
        if k in data:
            vals[k] = _bool(data[k])
    if not vals["cash_enabled"] and not vals["card_enabled"]:
        raise StoreError("Ən azı bir ödəniş üsulu açıq olmalıdır")
    if cur:
        await db.execute(text(
            "update stores set name = :name, description = :description,"
            " logo_url = :logo_url, phone = :phone, address = :address,"
            " commission_pct = :commission_pct, delivery_fee = :delivery_fee,"
            " cash_enabled = :cash_enabled, card_enabled = :card_enabled,"
            " is_active = :is_active where id = :id"), {**vals, "id": sid})
        action = "store_update"
    else:
        sid = (await db.execute(text(
            "insert into stores (name, description, logo_url, phone, address,"
            " commission_pct, delivery_fee, cash_enabled, card_enabled, is_active,"
            " created_by) values (:name, :description, :logo_url, :phone, :address,"
            " :commission_pct, :delivery_fee, :cash_enabled, :card_enabled, :is_active,"
            " :admin) returning id"), {**vals, "admin": admin_id})).scalar_one()
        action = "store_create"
    await db.execute(text(
        "insert into audit_log (actor_id, action, target_type, target_id, payload)"
        " values (:a, :act, 'store', :t, jsonb_build_object('name', cast(:n as text),"
        " 'commission_pct', cast(:c as numeric), 'is_active', cast(:ia as boolean)))"),
        {"a": admin_id, "act": action, "t": str(sid), "n": vals["name"],
         "c": vals["commission_pct"], "ia": vals["is_active"]})
    await db.commit()
    return next(s for s in await admin_list(db) if s["id"] == sid)


async def admin_set_owner(db: AsyncSession, *, admin_id, store_id, email=None, password=None,
                          name=None, role="owner", user_id=None) -> dict:
    """Şirkətə panel girişi verir. [user_id] — mövcud istifadəçini siyahıdan
    seçəndə (e-poçtu olmayan, telefonla qeydiyyatlı hesab da ola bilər);
    əks halda [email] üzrə tapılır, yoxdursa yeni hesab yaradılır."""
    from sqlalchemy import select

    from app.api.v1.auth import AuthFailure, create_account
    from app.models.user import User

    sid = _uuid(store_id, "mağaza")
    if (await db.execute(text("select 1 from stores where id = :s"), {"s": sid})).first() is None:
        raise StoreNotFound("Mağaza tapılmadı")
    if role not in ("owner", "staff"):
        role = "owner"
    if user_id:
        user = (await db.execute(select(User).where(
            User.id == _uuid(user_id, "istifadəçi")))).scalar_one_or_none()
        if user is None:
            raise StoreNotFound("İstifadəçi tapılmadı")
        mail = user.email or ""
    else:
        mail = (str(email or "").strip().lower())
        if "@" not in mail or len(mail) > 254 or " " in mail:
            raise StoreError("E-poçt düzgün deyil")
        user = (await db.execute(select(User).where(User.email == mail))).scalar_one_or_none()
    created = False
    if user is None:
        pw = str(password or "")
        if len(pw) < 8:
            raise StoreError("Yeni hesab üçün ən azı 8 simvolluq şifrə yazın")
        try:
            user = await create_account(db, email=mail, phone=None, password=pw,
                                        name=_text(name, "Ad", max_len=120) or mail.split("@")[0],
                                        role="customer", commit=False)
        except AuthFailure as e:
            raise StoreError("Bu e-poçt artıq qeydiyyatdadır") from e
        created = True
    elif not user.is_active:
        raise StoreError("Bu hesab bloklanıb — əvvəlcə aktivləşdirin")
    await db.execute(text(
        "insert into store_members (store_id, user_id, role) values (:s, :u, :r)"
        " on conflict (store_id, user_id) do update set role = excluded.role"),
        {"s": sid, "u": user.id, "r": role})
    await db.execute(text(
        "insert into audit_log (actor_id, action, target_type, target_id, payload)"
        " values (:a, 'store_member_add', 'store', :t, jsonb_build_object("
        " 'user_id', cast(:u as text), 'created', cast(:c as boolean)))"),
        {"a": admin_id, "t": str(sid), "u": str(user.id), "c": created})
    await db.commit()
    if not created:
        notices = await _notify(db, [user.id], "Mağaza panelinə giriş verildi",
                                "ellit.az/magaza-panel ünvanından şirkətinizin panelinə daxil "
                                "olun.", sid, "/magaza-panel")
        await db.commit()
        _send(notices)
    return {"user_id": str(user.id), "email": mail or None, "created": created, "role": role}


async def admin_user_search(db: AsyncSession, *, query=None, store_id=None, limit=20) -> list[dict]:
    """Panel girişi vermək üçün istifadəçi axtarışı: ad, e-poçt və ya telefon.
    Boş sorğu — son qeydiyyatdan keçənlər. Bloklanmış hesablar göstərilmir.
    [store_id] verilərsə, artıq həmin mağazanın üzvü olanlar işarələnir."""
    q = str(query or "").strip()[:80]
    try:
        n = max(1, min(int(limit or 20), 50))
    except (TypeError, ValueError):
        n = 20
    params: dict[str, Any] = {"n": n}
    where = "u.is_active"
    if q:
        like = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        params["q"] = like
        # 050 123 45 67 → 501234567 (bazada +994501234567 kimi saxlanılır)
        digits = "".join(ch for ch in q if ch.isdigit()).lstrip("0")
        cond = ["u.email ilike :q", "p.name ilike :q", "p.phone_number ilike :q", "u.phone ilike :q"]
        if len(digits) >= 4:
            # "050 123 45 67" kimi yazılışlar da tapılsın
            params["d"] = "%" + digits + "%"
            cond.append("regexp_replace(coalesce(p.phone_number, u.phone, ''), '\\D', '', 'g') like :d")
        where += " and (" + " or ".join(cond) + ")"
    member = "false"
    if store_id:
        params["s"] = _uuid(store_id, "mağaza")
        member = ("exists (select 1 from store_members m where m.store_id = :s"
                  " and m.user_id = u.id)")
    rows = (await db.execute(text(
        f"select u.id, u.email, coalesce(p.name, '') as name, "
        f"       coalesce(p.phone_number, u.phone) as phone, p.avatar_url, "
        f"       coalesce(p.role, u.role) as role, {member} as is_member, "
        f"       (select count(*) from store_members m2 where m2.user_id = u.id)::int as stores "
        f"  from users u left join profiles p on p.id = u.id "
        f" where {where} order by u.created_at desc limit :n"), params)).mappings()
    return [dict(r) for r in rows]


async def admin_remove_member(db: AsyncSession, *, admin_id, store_id, user_id) -> dict:
    sid, uid = _uuid(store_id, "mağaza"), _uuid(user_id, "istifadəçi")
    await db.execute(text("delete from store_members where store_id = :s and user_id = :u"),
                     {"s": sid, "u": uid})
    await db.execute(text(
        "insert into audit_log (actor_id, action, target_type, target_id, payload)"
        " values (:a, 'store_member_remove', 'store', :t,"
        " jsonb_build_object('user_id', cast(:u as text)))"),
        {"a": admin_id, "t": str(sid), "u": str(uid)})
    await db.commit()
    return {"ok": True}


async def admin_detail(db: AsyncSession, *, store_id) -> dict:
    sid = _uuid(store_id, "mağaza")
    store = next((s for s in await admin_list(db) if s["id"] == sid), None)
    if store is None:
        raise StoreNotFound("Mağaza tapılmadı")
    ledger = await _ledger_payload(db, sid, store["balance"], 100)
    orders = await admin_orders(db, store_id=sid, limit=50)
    return {"store": store, "ledger": ledger, "orders": orders}


async def admin_orders(db: AsyncSession, *, store_id=None, status=None,
                       limit: Any = 100) -> list[dict]:
    try:
        limit = max(1, min(int(limit or 100), 500))
    except (TypeError, ValueError):
        limit = 100
    st = str(status or "").strip()
    groups = {"active": ACTIVE, "done": FINAL, "unpaid": ("pending_payment",)}
    wanted = groups.get(st) or ((st,) if st in STATUS_TEXT else None)
    rows = (await db.execute(text(
        "select o.id, o.order_no, o.status, o.payment_method, o.payment_status, o.total,"
        "       o.commission_amount, o.commission_pct, o.created_at, o.delivered_at,"
        "       o.address, o.contact_phone, s.name as store_name, p.name as customer_name"
        "  from store_orders o join stores s on s.id = o.store_id"
        "  left join profiles p on p.id = o.customer_id"
        " where (cast(:s as uuid) is null or o.store_id = cast(:s as uuid))"
        "   and (cast(:w as text[]) is null or o.status = any(cast(:w as text[])))"
        " order by o.created_at desc limit :l"),
        {"s": str(store_id) if store_id else None,
         "w": list(wanted) if wanted else None, "l": limit})).all()
    out = []
    for r in rows:
        d = _row(r)
        d["status_text"] = STATUS_TEXT.get(d["status"], d["status"])
        out.append(d)
    return out


async def admin_order(db: AsyncSession, *, order_id) -> dict:
    o = _row((await db.execute(text("select * from store_orders where id = :o"),
                               {"o": _uuid(order_id, "sifariş")})).first())
    if o is None:
        raise StoreNotFound("Sifariş tapılmadı")
    out = await _order_payload(db, o, for_store=True)
    out["next_statuses"] = sorted(
        ({"cancelled"} if o["status"] not in FINAL else set())
        | ({"delivered"} if o["status"] in ("preparing", "ready", "on_the_way") else set()))
    return out


async def admin_adjust_balance(db: AsyncSession, *, admin_id, store_id, amount, kind,
                               note) -> dict:
    sid = _uuid(store_id, "mağaza")
    if (await db.execute(text("select 1 from stores where id = :s for update"),
                         {"s": sid})).first() is None:
        raise StoreNotFound("Mağaza tapılmadı")
    amt = _dec(amount, "Məbləğ", lo=Decimal("-1000000"), hi=Decimal("1000000"))
    if amt == 0:
        raise StoreError("Məbləğ sıfır ola bilməz")
    kind = str(kind or "").strip()
    if kind not in ("payout", "adjustment"):
        raise StoreError("Növ: payout (şirkətə ödəniş) və ya adjustment (düzəliş)")
    if kind == "payout" and amt > 0:
        amt = -amt       # şirkətə köçürülən pul balansdan çıxır
    why = _text(note, "Qeyd", max_len=300, required=True, min_len=3)
    bal = await _ledger(db, sid, kind, amt, note=why, actor=admin_id)
    await db.execute(text(
        "insert into audit_log (actor_id, action, target_type, target_id, payload)"
        " values (:a, 'store_balance', 'store', :t, jsonb_build_object('type', cast(:k as text),"
        " 'amount', cast(:m as numeric), 'note', cast(:n as text)))"),
        {"a": admin_id, "t": str(sid), "k": kind, "m": amt, "n": why})
    await db.commit()
    return {"ok": True, "balance": bal}


async def admin_set_order_status(db: AsyncSession, *, admin_id, order_id, status,
                                 reason=None) -> dict:
    o = await _lock_order(db, order_id)
    new = str(status or "").strip()
    why = _text(reason, "Səbəb", max_len=300, required=True, min_len=3)
    if new == "cancelled":
        if o["status"] in FINAL:
            raise StoreError("Sifariş artıq bağlanıb")
        notices = await _cancel(db, o, by="admin", actor=admin_id, reason=why)
    elif new == "delivered":
        if o["status"] not in ("preparing", "ready", "on_the_way"):
            raise StoreError("Yalnız qəbul olunmuş sifarişi çatdırılmış kimi bağlamaq olar")
        notices = await _deliver(db, o, actor=admin_id, signature_path=None,
                                 note=f"Admin bağladı: {why}")
        notices += await _notify(db, [o["customer_id"]], f"Sifariş #{o['order_no']} çatdırıldı",
                                 why, o["id"], _customer_link(o["id"]))
    else:
        raise StoreError("Admin yalnız ləğv edə və ya çatdırılmış kimi bağlaya bilər")
    await db.execute(text(
        "insert into audit_log (actor_id, action, target_type, target_id, payload)"
        " values (:a, 'store_order_status', 'store_order', :t,"
        " jsonb_build_object('status', cast(:s as text), 'reason', cast(:r as text)))"),
        {"a": admin_id, "t": str(o["id"]), "s": new, "r": why})
    await db.commit()
    _send(notices)
    return await admin_order(db, order_id=o["id"])


# ── Cron ──────────────────────────────────────────────────────────
async def cancel_unpaid(db: AsyncSession, minutes: int = 30) -> int:
    """Kartla ödənişi tamamlanmamış sifarişlər → ləğv (stok bərpa olunur)."""
    rows = (await db.execute(text(
        "select * from store_orders where status = 'pending_payment'"
        " and created_at < now() - make_interval(mins => :m) for update skip locked"),
        {"m": minutes})).all()
    notices = []
    for r in rows:
        notices += await _cancel(db, _row(r), by="system", actor=None,
                                 reason="Ödəniş vaxtında tamamlanmadı")
    await db.commit()
    _send(notices)
    return len(rows)
