"""Sifariş çatı: müştəri təklifi rədd edəndən / sifariş ləğv olunandan və ya
bitəndən sonra HƏR İKİ tərəf yaza bilmir (db/chat_lock.sql,
db/order_flow_fixes.sql). Dəstək çatı və adminlər məhdudlaşmır.

    python tests/compat_chat_lock.py
"""
from __future__ import annotations

import asyncio
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("RATE_LIMIT_AUTH", "100000/minute")
os.environ.setdefault("RATE_LIMIT_DEFAULT", "100000/minute")

import asyncpg  # noqa: E402
import httpx  # noqa: E402


def check(name: str, cond: bool, extra: str = "") -> None:
    mark = "✓" if cond else "✗ FAIL"
    print(f"  [{mark}] {name} {'' if cond else extra}")
    if not cond:
        raise SystemExit(f"TEST UĞURSUZ: {name}")


async def main() -> None:
    from app.main import app

    db = await asyncpg.connect(os.environ["DATABASE_URL"].replace("+asyncpg", ""))
    H = {"apikey": "ellit-public"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                 base_url="http://t") as c:
        async def signup(email: str, name: str) -> tuple[str, str]:
            r = await c.post("/auth/v1/signup", headers=H, json={
                "email": email, "password": "Parol#12345", "data": {"name": name}})
            assert r.status_code == 200, r.text
            return r.json()["user"]["id"], r.json()["access_token"]

        def A(tok: str) -> dict:
            return {**H, "Authorization": f"Bearer {tok}", "Prefer": "return=representation"}

        async def rpc(tok: str, name: str, **args):
            return await c.post(f"/rest/v1/rpc/{name}", headers=A(tok), json=args)

        async def say(tok: str, uid: str, conv: str, body: str):
            return await c.post("/rest/v1/chat_messages", headers=A(tok), json={
                "conversation_id": conv, "sender_id": uid, "body": body})

        cust, ct = await signup("cust@lock.az", "Müştəri")
        pa, at = await signup("ua@lock.az", "Usta A")
        pb, bt = await signup("ub@lock.az", "Usta B")
        pc, ctk = await signup("uc@lock.az", "Usta C")
        for p in (pa, pb, pc):
            await db.execute("update profiles set role='provider' where id=$1::uuid", p)
        r = await c.post("/rest/v1/opportunities", headers=A(ct), json={
            "title": "Kombi təmiri", "date": "2099-01-01", "created_by": cust, "status": "pending"})
        assert r.status_code in (200, 201), r.text
        opp = (r.json()[0] if isinstance(r.json(), list) else r.json())["id"]
        offs = {}
        for p in (pa, pb):
            offs[p] = await db.fetchval(
                "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status)"
                " values ($1::uuid, $2::uuid, 50, 'pending') returning id::text", opp, p)

        print("\n── 1. Təklifi gözləyən usta yaza bilir ──")
        r = await rpc(at, "open_conversation", p_opportunity_id=opp, p_peer_id=cust)
        conv_a = r.json()
        check("usta A söhbət açdı", r.status_code == 200, r.text)
        r = await say(at, pa, conv_a, "Salam, sabah gələ bilərəm")
        check("usta A yazdı", r.status_code in (200, 201), r.text)
        r = await rpc(at, "conversation_state", p_conversation_id=conv_a)
        check("vəziyyət: yazmaq olar", r.json() == {"can_write": True, "reason": None,
                                                     "is_support": False}, r.text)
        r = await rpc(ctk, "open_conversation", p_opportunity_id=opp, p_peer_id=cust)
        check("təklifi olmayan usta C söhbət aça bilmir", r.status_code == 400
              and "təklif" in r.json()["message"], r.text)

        print("\n── 2. Müştəri təklifi rədd edir ──")
        r = await c.patch(f"/rest/v1/opportunities_offers?id=eq.{offs[pa]}", headers=A(ct),
                          json={"status": "rejected"})
        check("müştəri rədd etdi", r.status_code in (200, 204), r.text)
        r = await say(at, pa, conv_a, "Bəlkə yenə də danışaq?")
        check("usta A artıq yaza bilmir (403)", r.status_code == 403, r.text)
        r = await rpc(at, "conversation_state", p_conversation_id=conv_a)
        check("vəziyyət: offer_rejected", r.json()["can_write"] is False
              and r.json()["reason"] == "offer_rejected", r.text)
        r = await rpc(at, "open_conversation", p_opportunity_id=opp, p_peer_id=cust)
        check("söhbəti oxumaq üçün açmaq olur (eyni id)", r.status_code == 200
              and r.json() == conv_a, r.text)
        r = await c.get(f"/rest/v1/chat_messages?conversation_id=eq.{conv_a}&select=body",
                        headers=A(at))
        check("köhnə yazışma oxunur", r.status_code == 200 and len(r.json()) == 1, r.text)
        msg = await db.fetchval("select id::text from chat_messages where conversation_id=$1::uuid",
                                conv_a)
        await c.patch(f"/rest/v1/chat_messages?id=eq.{msg}", headers=A(at),
                      json={"body": "dəyişdirilmiş"})
        check("köhnə mesajın mətni dəyişdirilə bilmir", await db.fetchval(
            "select body from chat_messages where id=$1::uuid", msg) == "Salam, sabah gələ bilərəm")
        r = await say(ct, cust, conv_a, "Təşəkkürlər, başqasını seçdim")
        check("rədd edən müştəri də yaza bilmir (403)", r.status_code == 403, r.text)
        r = await rpc(ct, "conversation_state", p_conversation_id=conv_a)
        check("müştəri üçün səbəb: you_rejected", r.json()["can_write"] is False
              and r.json()["reason"] == "you_rejected", r.text)
        r = await c.patch(f"/rest/v1/chat_messages?id=eq.{msg}", headers=A(ct),
                          json={"read_at": "2026-12-03T10:00:00Z"})
        check("müştəri 'oxundu' işarələyə bilir", r.status_code in (200, 204) and await db.fetchval(
            "select read_at is not null from chat_messages where id=$1::uuid", msg), r.text)

        print("\n── 3. Sifariş ləğv olunur ──")
        r = await rpc(bt, "open_conversation", p_opportunity_id=opp, p_peer_id=cust)
        conv_b = r.json()
        r = await say(bt, pb, conv_b, "Mən də hazıram")
        check("usta B (gözləyən təklif) yazdı", r.status_code in (200, 201), r.text)
        await db.execute("update opportunities set status='cancelled',"
                         " cancellation_reason='müştəri ləğv etdi' where id=$1::uuid", opp)
        await db.execute("update opportunities_offers set status='rejected'"
                         " where opportunity_id=$1::uuid and status='pending'", opp)
        r = await say(bt, pb, conv_b, "Salam?")
        check("ləğvdən sonra usta B yaza bilmir", r.status_code == 403, r.text)
        r = await say(ct, cust, conv_b, "Ləğv etdim")
        check("ləğvdən sonra müştəri də yaza bilmir", r.status_code == 403, r.text)
        r = await rpc(ct, "conversation_state", p_conversation_id=conv_b)
        check("səbəb: order_cancelled", r.json()["reason"] == "order_cancelled", r.text)

        print("\n── 3b. Qəbul olunmuş iş: icra zamanı yazılır, bitəndən sonra yox ──")
        r = await c.post("/rest/v1/opportunities", headers=A(ct), json={
            "title": "Kran", "date": "2099-01-01", "created_by": cust, "status": "pending"})
        opp2 = (r.json()[0] if isinstance(r.json(), list) else r.json())["id"]
        off2 = await db.fetchval(
            "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status)"
            " values ($1::uuid, $2::uuid, 50, 'pending') returning id::text", opp2, pa)
        conv2 = (await rpc(at, "open_conversation", p_opportunity_id=opp2, p_peer_id=cust)).json()
        await db.execute("update opportunities_offers set status='accepted' where id=$1::uuid", off2)
        await db.execute("update opportunities set status='accepted', accepted_offer_id=$1::uuid,"
                         " provider_id=$2::uuid where id=$3::uuid", off2, pa, opp2)
        r1, r2 = await say(at, pa, conv2, "Yoldayam"), await say(ct, cust, conv2, "Gözləyirəm")
        check("qəbul olunmuş işdə hər iki tərəf yazır", r1.status_code in (200, 201)
              and r2.status_code in (200, 201), r1.text + r2.text)
        async with db.transaction():
            await db.execute("select set_config('app.status_override','on',true)")
            await db.execute("update opportunities set status='completed' where id=$1::uuid", opp2)
            await db.execute("update opportunities_offers set status='completed' where id=$1::uuid",
                             off2)
        r1, r2 = await say(at, pa, conv2, "Sağ olun"), await say(ct, cust, conv2, "Təşəkkürlər")
        check("iş bitəndən sonra heç kim yaza bilmir", r1.status_code == 403
              and r2.status_code == 403, r1.text + r2.text)
        r = await rpc(ct, "conversation_state", p_conversation_id=conv2)
        check("səbəb: order_completed", r.json()["reason"] == "order_completed", r.text)

        print("\n── 4. Digər yollar ──")
        r = await c.post("/rest/v1/conversations", headers=A(ctk), json={
            "customer_id": cust, "provider_id": pc})
        check("klient birbaşa söhbət yarada bilmir", r.status_code in (401, 403), r.text)
        r = await c.patch(f"/rest/v1/conversations?id=eq.{conv_a}", headers=A(at),
                          json={"opportunity_id": None, "category": "general"})
        check("söhbəti 'dəstək'ə çevirmək olmur", await db.fetchval(
            "select opportunity_id is not null from conversations where id=$1::uuid", conv_a))
        r = await c.post("/auth/v1/token?grant_type=password", headers=H,
                         json={"email": "ua@lock.az", "password": "Parol#12345"})
        at = r.json()["access_token"]
        r = await c.post(f"/api/v1/chat/conversations/{conv_a}/messages",
                         headers={"Authorization": f"Bearer {at}"}, json={"body": "API ilə"})
        check("/api/v1/chat ilə də yazmaq olmur", r.status_code == 403, r.text)

        print("\n── 5. Dəstək çatı təsirlənmir ──")
        adm, _ = await signup("admin@lock.az", "Dəstək")
        await db.execute("update profiles set role='admin' where id=$1::uuid", adm)
        await db.execute("update users set role='admin' where id=$1::uuid", adm)
        sup = (await rpc(at, "open_support_conversation")).json()
        r = await say(at, pa, sup, "Dəstəyə sual")
        check("usta dəstəyə yaza bilir", r.status_code in (200, 201), r.text)
        r = await rpc(at, "conversation_state", p_conversation_id=sup)
        check("dəstək çatı: yazmaq olar", r.json()["can_write"] and r.json()["is_support"], r.text)
    await db.close()
    print("\nÇAT QADAĞASI TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
