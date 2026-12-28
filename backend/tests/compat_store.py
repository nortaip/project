"""Mağaza modulu: admin şirkət yaradır (ayrı komissiya), şirkət məhsul əlavə
edir, müştəri kartla / qapıda nağd alır, statuslar, imza ilə təhvil, şirkət
balansından komissiya, ləğv + geri qaytarma, cron, icazələr.

    python tests/compat_store.py
"""
from __future__ import annotations

import asyncio
import os
import random
import struct
import sys
import tempfile
import zlib
from decimal import Decimal

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("RATE_LIMIT_AUTH", "100000/minute")
os.environ.setdefault("RATE_LIMIT_DEFAULT", "100000/minute")
os.environ["STORAGE_DIR"] = tempfile.mkdtemp(prefix="ellit-store-test-")

import asyncpg  # noqa: E402
import httpx  # noqa: E402


def check(name: str, cond: bool, extra: str = "") -> None:
    mark = "✓" if cond else "✗ FAIL"
    print(f"  [{mark}] {name} {'' if cond else extra}")
    if not cond:
        raise SystemExit(f"TEST UĞURSUZ: {name}")


def png(w: int = 60, h: int = 24) -> bytes:
    raw = b"".join(b"\x00" + bytes(random.randrange(256) for _ in range(w * 3))
                   for _ in range(h))

    def chunk(t: bytes, d: bytes) -> bytes:
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def D(x) -> Decimal:
    return Decimal(str(x))


async def main() -> None:
    import base64

    from app.api.v1.payments import settle_payment
    from app.db.session import SessionLocal
    from app.main import app
    from app.services import cron

    db = await asyncpg.connect(os.environ["DATABASE_URL"].replace("+asyncpg", ""))
    H = {"apikey": "ellit-public"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                 base_url="http://t") as c:
        async def signup(email: str, name: str) -> tuple[str, str]:
            r = await c.post("/auth/v1/signup", headers=H, json={
                "email": email, "password": "Parol#12345", "data": {"name": name}})
            assert r.status_code == 200, r.text
            return r.json()["user"]["id"], r.json()["access_token"]

        async def login(email: str, pw: str = "Parol#12345") -> str | None:
            r = await c.post("/auth/v1/token?grant_type=password", headers=H,
                             json={"email": email, "password": pw})
            return r.json().get("access_token") if r.status_code == 200 else None

        def A(tok: str | None) -> dict:
            return {**H, "Authorization": f"Bearer {tok}"} if tok else H

        async def rpc(tok, name, **args):
            return await c.post(f"/rest/v1/rpc/{name}", headers=A(tok), json=args)

        async def notifs(uid: str, order_id: str) -> int:
            return await db.fetchval("select count(*) from notifications where user_id=$1::uuid"
                                     " and type='store_order' and related_id=$2", uid, order_id)

        adm, at = await signup("admin@store.az", "Admin")
        await db.execute("update profiles set role='admin' where id=$1::uuid", adm)
        await db.execute("update users set role='admin' where id=$1::uuid", adm)
        at = await login("admin@store.az")
        cust, ct = await signup("musteri@store.az", "Aysel")
        await db.execute("update profiles set phone_number='+994501112233' where id=$1::uuid", cust)
        other, ot = await signup("diger@store.az", "Digər")

        print("\n── 1. Admin şirkət yaradır ──")
        r = await rpc(ct, "admin_store_save", p_store={"name": "Saxta"})
        check("müştəri şirkət yarada bilmir", r.status_code == 403, r.text[:120])
        r = await rpc(at, "admin_store_save", p_store={
            "name": "Texno Market", "commission_pct": 10, "delivery_fee": 3,
            "phone": "+994551234567"})
        check("şirkət yarandı", r.status_code == 200, r.text[:200])
        sid = r.json()["id"]
        check("komissiya 10%, balans 0", D(r.json()["commission_pct"]) == 10
              and D(r.json()["balance"]) == 0)
        r = await rpc(at, "admin_store_save", p_store={"name": "Ev Mal", "commission_pct": 5})
        sid2 = r.json()["id"]
        r = await rpc(at, "admin_store_set_owner", p_store_id=sid, p_email="sahib@texno.az",
                      p_password="qisa")
        check("yeni hesab üçün qısa şifrə qəbul edilmir", r.status_code == 400, r.text[:150])
        r = await rpc(at, "admin_store_set_owner", p_store_id=sid, p_email="Sahib@Texno.az",
                      p_password="Sirket#2026", p_name="Texno Sahibi")
        check("şirkətə panel hesabı yaradıldı", r.status_code == 200 and r.json()["created"],
              r.text[:200])
        owner = r.json()["user_id"]
        r = await rpc(at, "admin_store_set_owner", p_store_id=sid2, p_email="diger@store.az")
        check("mövcud istifadəçi başqa şirkətə əlavə olundu (şifrəsiz)",
              r.status_code == 200 and not r.json()["created"], r.text[:200])
        st = await login("sahib@texno.az", "Sirket#2026")
        check("şirkət sahibi öz şifrəsi ilə daxil olur", st is not None)
        r = await rpc(st, "store_panel_me")
        check("panel: öz şirkəti görünür", r.status_code == 200 and len(r.json()) == 1
              and r.json()[0]["id"] == sid and r.json()[0]["member_role"] == "owner", r.text[:200])

        print("\n── 1b. Admin panel hesabını istifadəçilərdən seçir ──")
        r = await rpc(ct, "admin_store_user_search", p_query="Aysel")
        check("müştəri istifadəçi axtara bilmir", r.status_code == 403, r.text[:120])
        r = await rpc(at, "admin_store_user_search", p_query="aysel", p_store_id=sid2)
        rows = r.json()
        check("adla tapılır (telefonu ilə, üzv deyil)", r.status_code == 200
              and [x["id"] for x in rows] == [cust] and rows[0]["phone"] == "+994501112233"
              and rows[0]["is_member"] is False and rows[0]["stores"] == 0, r.text[:300])
        r = await rpc(at, "admin_store_user_search", p_query="050 111 22 33")
        check("telefonla (050 111 22 33) tapılır", [x["id"] for x in r.json()] == [cust],
              r.text[:300])
        r = await rpc(at, "admin_store_user_search", p_query="DIGER@", p_store_id=sid2)
        check("e-poçtla tapılır, artıq üzv olduğu işarələnir",
              [(x["id"], x["is_member"], x["stores"]) for x in r.json()] == [(other, True, 1)],
              r.text[:300])
        r = await rpc(at, "admin_store_user_search", p_query="100%_")
        check("xüsusi simvollar sorğunu pozmur", r.status_code == 200 and r.json() == [],
              r.text[:200])
        r = await rpc(at, "admin_store_user_search")
        check("boş sorğu — son istifadəçilər", r.status_code == 200 and len(r.json()) >= 4,
              r.text[:200])
        tel_only = await db.fetchval(
            "insert into users (phone, role) values ('+994507778899', 'customer') returning id::text")
        await db.execute("insert into profiles (id, name, role, phone_number)"
                         " values ($1::uuid, 'Telefon Müştəri', 'customer', '+994507778899')",
                         tel_only)
        r = await rpc(at, "admin_store_set_owner", p_store_id=sid2, p_user_id=tel_only,
                      p_role="staff")
        check("e-poçtu olmayan istifadəçiyə ID ilə giriş verilir",
              r.status_code == 200 and not r.json()["created"] and r.json()["email"] is None
              and r.json()["role"] == "staff", r.text[:200])
        n = await db.fetchval("select count(*) from store_members where store_id=$1::uuid"
                              " and user_id=$2::uuid and role='staff'", sid2, tel_only)
        check("üzv kimi yazıldı", n == 1)
        await db.execute("update users set is_active=false where id=$1::uuid", tel_only)
        r = await rpc(at, "admin_store_user_search", p_query="Telefon Müştəri")
        check("bloklanmış hesab axtarışda görünmür", r.json() == [], r.text[:200])
        r = await rpc(at, "admin_store_set_owner", p_store_id=sid2, p_user_id=tel_only)
        check("bloklanmış hesaba giriş verilmir", r.status_code == 400, r.text[:200])
        r = await rpc(at, "admin_store_set_owner", p_store_id=sid2,
                      p_user_id="00000000-0000-4000-8000-000000000000")
        check("olmayan istifadəçi — 404", r.status_code == 404, r.text[:200])

        print("\n── 2. Şirkət məhsul əlavə edir ──")
        r = await rpc(st, "store_panel_product_save", p_store_id=sid, p_product={
            "title": "Qulaqlıq", "price": 20, "discount_pct": 10, "stock": 5,
            "category": "Aksesuar", "images": ["stores/x/a.jpg"]})
        check("məhsul əlavə olundu (endirimli qiymət 18)", r.status_code == 200
              and D(r.json()["final_price"]) == 18, r.text[:200])
        p1 = r.json()["id"]
        r = await rpc(st, "store_panel_product_save", p_store_id=sid, p_product={
            "title": "Router", "price": "50.00", "category": "Şəbəkə"})
        p2 = r.json()["id"]
        r = await rpc(st, "store_panel_product_save", p_store_id=sid,
                      p_product={"title": "Pis", "price": 0})
        check("sıfır qiymət qəbul edilmir", r.status_code == 400
              and "Qiymət" in r.json()["message"], r.text[:150])
        r = await rpc(st, "store_panel_product_save", p_store_id=sid,
                      p_product={"title": "Pis", "price": 5, "discount_pct": 95})
        check("90%-dən çox endirim qəbul edilmir", r.status_code == 400, r.text[:150])
        r = await rpc(ot, "store_panel_product_save", p_store_id=sid,
                      p_product={"title": "Yad", "price": 5})
        check("başqa şirkətin üzvü bu mağazaya məhsul əlavə edə bilmir", r.status_code == 403,
              r.text[:150])
        r = await rpc(st, "store_panel_product_save", p_store_id=sid,
                      p_product={"title": "Gizli", "price": 7, "is_active": False})
        hidden = r.json()["id"]

        print("\n── 3. İctimai kataloq ──")
        r = await rpc(None, "store_list")
        check("girişsiz mağaza siyahısı", r.status_code == 200
              and any(s["id"] == sid and s["product_count"] == 2 for s in r.json()), r.text[:200])
        check("siyahıda komissiya və balans yoxdur",
              all("commission_pct" not in s and "balance" not in s for s in r.json()))
        r = await rpc(None, "store_products", p_store_id=sid)
        ids = {p["id"] for p in r.json()}
        check("aktiv məhsullar görünür, gizli görünmür", ids == {p1, p2}, str(ids))
        r = await rpc(None, "store_products", p_search="rout")
        check("axtarış işləyir", [p["id"] for p in r.json()] == [p2], r.text[:200])
        r = await rpc(None, "store_info", p_store_id=sid)
        check("mağaza kateqoriyaları", r.json()["categories"] == ["Aksesuar", "Şəbəkə"],
              r.text[:200])
        r = await rpc(None, "store_product", p_product_id=hidden)
        check("gizli məhsulun səhifəsi açılmır", r.status_code == 404, r.text[:120])
        r = await c.get("/rest/v1/stores?select=*", headers=A(ct))
        check("cədvələ birbaşa giriş bağlıdır (komissiya/balans sızmır)",
              r.status_code in (401, 403, 404) or r.json() == [], r.text[:150])

        print("\n── 4. Qapıda nağd sifariş ──")
        r = await rpc(ct, "store_checkout", p_store_id=sid, p_payment_method="cash",
                      p_address="Bakı, Nizami küç. 10", p_items=[
                          {"product_id": p1, "quantity": 9}])
        check("stokdan çox sifariş verilmir", r.status_code == 400
              and "stokda" in r.json()["message"], r.text[:200])
        r = await rpc(ct, "store_checkout", p_store_id=sid, p_payment_method="cash",
                      p_address="Bakı, Nizami küç. 10", p_latitude=40.37, p_longitude=49.83,
                      p_items=[{"product_id": p1, "quantity": 2},
                               {"product_id": p2, "quantity": 1}])
        check("sifariş yarandı: 2×18 + 50 + 3 çatdırılma = 89", r.status_code == 200
              and D(r.json()["total"]) == 89 and r.json()["status"] == "new", r.text[:200])
        o1 = r.json()["order_id"]
        row = await db.fetchrow("select * from store_orders where id=$1::uuid", o1)
        check("komissiya 10% × 86 = 8.60, endirim 4, telefon profildən",
              row["commission_amount"] == D("8.60") and row["discount_total"] == D("4.00")
              and row["contact_phone"] == "+994501112233", str(dict(row))[:300])
        check("stok azaldı (5 → 3)", await db.fetchval(
            "select stock from store_products where id=$1::uuid", p1) == 3)
        check("şirkətə 'yeni sifariş' bildirişi", await notifs(owner, o1) == 1)
        r = await rpc(ot, "store_order_detail", p_order_id=o1)
        check("başqası sifarişi görə bilmir", r.status_code == 404, r.text[:120])
        r = await rpc(ot, "store_panel_order", p_order_id=o1)
        check("başqa şirkət bu sifarişi görə bilmir", r.status_code == 403, r.text[:120])

        print("\n── 5. Şirkət statusları dəyişir, müştəri izləyir ──")
        r = await rpc(st, "store_panel_set_status", p_order_id=o1, p_status="on_the_way")
        check("qəbul etmədən kuryerə vermək olmur", r.status_code == 400, r.text[:150])
        for s_ in ("preparing", "ready"):
            r = await rpc(st, "store_panel_set_status", p_order_id=o1, p_status=s_)
            check(f"status → {s_}", r.status_code == 200 and r.json()["status"] == s_,
                  r.text[:150])
        r = await rpc(ct, "store_order_cancel", p_order_id=o1)
        check("hazırlanan sifarişi müştəri ləğv edə bilmir", r.status_code == 400, r.text[:150])
        r = await rpc(ct, "store_order_confirm_delivery", p_order_id=o1,
                      p_signature=base64.b64encode(png()).decode())
        check("kuryerə verilməmiş sifarişi təsdiqləmək olmur", r.status_code == 400,
              r.text[:150])
        r = await rpc(st, "store_panel_set_status", p_order_id=o1, p_status="on_the_way")
        check("kuryerə verildi", r.json()["status"] == "on_the_way", r.text[:150])
        r = await rpc(ct, "store_order_detail", p_order_id=o1)
        d = r.json()
        check("müştəri zaman xəttini görür (yeni→hazırlanır→hazır→yolda)",
              [e["status"] for e in d["events"]] == ["new", "preparing", "ready", "on_the_way"]
              and d["can_confirm"] and not d["can_cancel"], str(d["events"])[:300])
        check("müştəriyə hər status üçün bildiriş", await notifs(cust, o1) == 3)

        print("\n── 6. Müştəri imza ilə təhvil alır → komissiya şirkət balansından ──")
        r = await rpc(ct, "store_order_confirm_delivery", p_order_id=o1, p_signature="xyz")
        check("yanlış imza qəbul edilmir", r.status_code == 400, r.text[:150])
        r = await rpc(ct, "store_order_confirm_delivery", p_order_id=o1,
                      p_signature="data:image/png;base64," + base64.b64encode(png()).decode())
        check("imza ilə təsdiqləndi", r.status_code == 200 and r.json()["ok"], r.text[:200])
        bal = await db.fetchval("select balance from stores where id=$1::uuid", sid)
        check("nağd: komissiya şirkət balansından çıxıldı (−8.60)", bal == D("-8.60"), str(bal))
        r = await rpc(st, "store_panel_order", p_order_id=o1)
        sig = r.json()["signature_url"]
        check("şirkət imzanı görür", r.json()["status"] == "delivered" and sig, r.text[:200])
        r = await c.get(sig)
        check("imza faylı açılır (PNG)", r.status_code == 200 and r.content[:4] == b"\x89PNG",
              str(r.status_code))
        r = await rpc(st, "store_panel_ledger", p_store_id=sid)
        check("şirkət hesabatı: komissiya sətri", r.json()["entries"][0]["type"] == "commission"
              and D(r.json()["entries"][0]["amount"]) == D("-8.60"), r.text[:300])

        print("\n── 7. Kartla ödəniş (Epoint) ──")
        r = await rpc(ct, "store_checkout", p_store_id=sid, p_payment_method="card",
                      p_address="Bakı, Xətai 5", p_items=[{"product_id": p2, "quantity": 2}])
        check("kart sifarişi ödəniş gözləyir: 2×50 + 3 = 103",
              r.json()["status"] == "pending_payment" and r.json()["needs_payment"]
              and D(r.json()["total"]) == 103, r.text[:200])
        o2 = r.json()["order_id"]
        r = await rpc(st, "store_panel_orders", p_store_id=sid)
        check("ödənilməmiş sifariş şirkətə görünmür", o2 not in [x["id"] for x in r.json()])
        r = await c.post("/functions/v1/create-payment-session", headers=A(ct), json={
            "purpose": "store_order", "store_order_id": o2, "channel": "mobile"})
        check("ödəniş sessiyası (Epoint açarı yoxdursa test rejimi)", r.status_code == 200,
              r.text[:200])
        r = await c.post("/functions/v1/create-payment-session", headers=A(ot), json={
            "purpose": "store_order", "store_order_id": o2})
        check("başqasının sifarişini ödəmək olmur", r.status_code == 404, r.text[:150])
        pid = await db.fetchval(
            "insert into payments (order_id, user_id, amount, currency, status, method,"
            " provider, description, metadata) values ('9001', $1::uuid, 103, 'AZN', 'pending',"
            " 'card', 'epoint', 'test', jsonb_build_object('purpose','store_order',"
            " 'store_order_id', $2::text)) returning id", cust, o2)
        async with SessionLocal() as s:
            await settle_payment(s, order_id="9001", status="success", transaction="T1")
        row = await db.fetchrow("select status, payment_status, payment_id from store_orders"
                                " where id=$1::uuid", o2)
        check("ödəniş təsdiqləndi → sifariş şirkətə düşdü", row["status"] == "new"
              and row["payment_status"] == "paid" and row["payment_id"] == pid, str(dict(row)))
        async with SessionLocal() as s:
            await settle_payment(s, order_id="9001", status="success", transaction="T1")
        check("təkrar webhook heç nə dəyişmir", await db.fetchval(
            "select count(*) from store_order_events where order_id=$1::uuid and status='new'",
            o2) == 1)
        check("müştəri balansı dəyişmədi (pul sifarişə getdi)", await db.fetchval(
            "select coalesce(balance,0) from profiles where id=$1::uuid", cust) == 0)
        r = await rpc(st, "store_panel_set_status", p_order_id=o2, p_status="preparing")
        r = await rpc(at, "admin_store_order_set_status", p_order_id=o2, p_status="delivered",
                      p_reason="Kuryer təsdiqlədi, müştəri telefonda")
        check("admin çatdırılmış kimi bağladı", r.status_code == 200
              and r.json()["status"] == "delivered", r.text[:200])
        bal = await db.fetchval("select balance from stores where id=$1::uuid", sid)
        check("kart: şirkət balansına 103 − 10 (komissiya) yazıldı → 84.40",
              bal == D("-8.60") + D("103") - D("10.00"), str(bal))

        print("\n── 7b. Webhook itibsə: verify-payment mağaza sifarişini tamamlayır ──")
        import app.compat.functions as fn_mod
        from app.core.config import settings as cfg
        r = await rpc(ct, "store_checkout", p_store_id=sid, p_payment_method="card",
                      p_address="Bakı, Nəsimi 3", p_items=[{"product_id": p2, "quantity": 1}])
        o5 = r.json()["order_id"]
        total5 = D(r.json()["total"])
        pid5 = await db.fetchval(
            "insert into payments (order_id, user_id, amount, currency, status, method,"
            " provider, external_id, description, metadata) values ('9005', $1::uuid, $2,"
            " 'AZN', 'pending', 'card', 'epoint', 'T5', 'test', jsonb_build_object("
            "'purpose','store_order', 'store_order_id', $3::text)) returning id",
            cust, total5, o5)
        asked: list[tuple[str, dict]] = []

        async def fake_epoint(endpoint: str, payload: dict):
            asked.append((endpoint, payload))
            return 200, {"status": "success", "amount": f"{total5:.2f}"}

        real_call, keys = fn_mod._epoint_call, (cfg.EPOINT_PUBLIC_KEY, cfg.EPOINT_PRIVATE_KEY)
        fn_mod._epoint_call = fake_epoint
        cfg.EPOINT_PUBLIC_KEY, cfg.EPOINT_PRIVATE_KEY = "i000000009", "test-private"
        try:
            r = await c.post("/functions/v1/verify-payment", headers=A(ct),
                             json={"payment_id": pid5})
        finally:
            fn_mod._epoint_call = real_call
            cfg.EPOINT_PUBLIC_KEY, cfg.EPOINT_PRIVATE_KEY = keys
        row = await db.fetchrow("select status, payment_status, payment_id from store_orders"
                                " where id=$1::uuid", o5)
        check("verify-payment: mağaza ödənişi Epoint-dən təsdiqləndi → sifariş ödənildi",
              r.status_code == 200 and r.json().get("ok") is True
              and row["payment_status"] == "paid" and row["status"] == "new"
              and row["payment_id"] == pid5, f"{r.text[:200]} {dict(row)}")
        check("verify-payment: get-status transaction ilə soruşuldu",
              asked == [("get-status", {"public_key": "i000000009", "transaction": "T5"})],
              str(asked))
        check("verify-payment: pul balansa yox, sifarişə getdi", await db.fetchval(
            "select coalesce(balance,0) from profiles where id=$1::uuid", cust) == 0)
        await rpc(st, "store_panel_set_status", p_order_id=o5, p_status="cancelled",
                  p_reason="Test sifarişi")
        await db.execute("update profiles set balance = 0 where id=$1::uuid", cust)

        print("\n── 8. Ləğv və geri qaytarma ──")
        r = await rpc(ct, "store_checkout", p_store_id=sid, p_payment_method="card",
                      p_address="Bakı, Yasamal 1", p_items=[{"product_id": p1, "quantity": 1}])
        o3 = r.json()["order_id"]
        await db.execute(
            "insert into payments (order_id, user_id, amount, currency, status, method,"
            " provider, description, metadata) values ('9002', $1::uuid, 21, 'AZN', 'pending',"
            " 'card', 'epoint', 'test', jsonb_build_object('purpose','store_order',"
            " 'store_order_id', $2::text))", cust, o3)
        async with SessionLocal() as s:
            await settle_payment(s, order_id="9002", status="success", transaction="T2")
        stock_before = await db.fetchval("select stock from store_products where id=$1::uuid", p1)
        r = await rpc(st, "store_panel_set_status", p_order_id=o3, p_status="cancelled")
        check("səbəbsiz ləğv olmur", r.status_code == 400, r.text[:150])
        r = await rpc(st, "store_panel_set_status", p_order_id=o3, p_status="cancelled",
                      p_reason="Məhsul bitib")
        check("şirkət ləğv etdi", r.json()["status"] == "cancelled", r.text[:150])
        check("kartla ödənən 21 ₼ müştərinin Ellit balansına qaytarıldı", await db.fetchval(
            "select balance from profiles where id=$1::uuid", cust) == D("21"))
        check("stok bərpa olundu", await db.fetchval(
            "select stock from store_products where id=$1::uuid", p1) == stock_before + 1)
        r = await rpc(ct, "store_checkout", p_store_id=sid, p_payment_method="cash",
                      p_address="Bakı, Yasamal 1", p_items=[{"product_id": p1, "quantity": 1}])
        o4 = r.json()["order_id"]
        r = await rpc(ct, "store_order_cancel", p_order_id=o4, p_reason="Fikrimi dəyişdim")
        check("yeni sifarişi müştəri ləğv edə bilir", r.status_code == 200, r.text[:150])
        check("şirkətə ləğv bildirişi", await notifs(owner, o4) == 2)

        print("\n── 9. Ödənilməmiş sifariş 30 dəq sonra ləğv; gec ödəniş balansa ──")
        r = await rpc(ct, "store_checkout", p_store_id=sid, p_payment_method="card",
                      p_address="Bakı, Səbail 2", p_items=[{"product_id": p1, "quantity": 1}])
        o5 = r.json()["order_id"]
        await db.execute("update store_orders set created_at = now() - interval '31 minutes'"
                         " where id=$1::uuid", o5)
        n = await cron.cancel_unpaid_store_orders()
        check("cron ödənilməmiş sifarişi ləğv etdi", n == 1 and await db.fetchval(
            "select status from store_orders where id=$1::uuid", o5) == "cancelled")
        await db.execute(
            "insert into payments (order_id, user_id, amount, currency, status, method,"
            " provider, description, metadata) values ('9003', $1::uuid, 21, 'AZN', 'pending',"
            " 'card', 'epoint', 'test', jsonb_build_object('purpose','store_order',"
            " 'store_order_id', $2::text))", cust, o5)
        async with SessionLocal() as s:
            await settle_payment(s, order_id="9003", status="success", transaction="T3")
        check("gec gələn ödəniş itmir — müştərinin balansına (21 + 21)", await db.fetchval(
            "select balance from profiles where id=$1::uuid", cust) == D("42"))

        print("\n── 10. Admin: balans, hesabat, şirkət ayarları ──")
        r = await rpc(st, "store_panel_update", p_store_id=sid,
                      p_patch={"delivery_fee": 5, "cash_enabled": False})
        check("şirkət çatdırılma haqqını və ödəniş üsulunu dəyişdi", r.status_code == 200
              and D(r.json()["delivery_fee"]) == 5 and not r.json()["cash_enabled"], r.text[:200])
        r = await rpc(st, "store_panel_update", p_store_id=sid,
                      p_patch={"card_enabled": False})
        check("hər iki ödəniş üsulunu bağlamaq olmur", r.status_code == 400, r.text[:150])
        r = await rpc(ct, "store_checkout", p_store_id=sid, p_payment_method="cash",
                      p_address="Bakı, Nərimanov 3", p_items=[{"product_id": p2, "quantity": 1}])
        check("bağlı ödəniş üsulu ilə sifariş olmur", r.status_code == 400, r.text[:150])
        r = await rpc(st, "admin_store_adjust_balance", p_store_id=sid, p_amount=10,
                      p_kind="payout", p_note="test")
        check("şirkət öz balansını dəyişə bilmir", r.status_code == 403, r.text[:120])
        r = await rpc(at, "admin_store_adjust_balance", p_store_id=sid, p_amount=50,
                      p_kind="payout", p_note="Bank köçürməsi")
        check("admin şirkətə ödəniş etdi (balans 84.40 → 34.40)", r.status_code == 200
              and D(r.json()["balance"]) == D("34.40"), r.text[:150])
        r = await rpc(at, "admin_store_detail", p_store_id=sid)
        d = r.json()
        check("admin detalı: 2 çatdırılmış sifariş, komissiya 18.60",
              d["store"]["delivered_orders"] == 2 and D(d["store"]["commission_total"]) == D("18.60")
              and d["ledger"]["entries"][0]["type"] == "payout", str(d["store"])[:300])
        r = await rpc(at, "admin_store_save", p_store={"id": sid, "is_active": False})
        r = await rpc(None, "store_products", p_store_id=sid)
        check("deaktiv şirkətin məhsulları görünmür", r.json() == [], r.text[:150])

        print("\n── 11. Məhsul şəkilləri (storage) ──")
        img = png(8, 8)
        r = await c.post(f"/storage/v1/object/store-media/stores/{sid}/p1.png",
                         headers={**A(st), "Content-Type": "image/png"}, content=img)
        check("şirkət üzvü öz mağazasına şəkil yükləyir", r.status_code == 200, r.text[:150])
        r = await c.post(f"/storage/v1/object/store-media/stores/{sid}/x.png",
                         headers={**A(ot), "Content-Type": "image/png"}, content=img)
        check("başqası yükləyə bilmir", r.status_code in (400, 403), r.text[:150])
        r = await c.get(f"/storage/v1/object/public/store-media/stores/{sid}/p1.png")
        check("şəkil hamıya açıqdır", r.status_code == 200)
    await db.close()
    print("\nMAĞAZA TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
