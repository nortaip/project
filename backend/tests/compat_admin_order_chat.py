"""Admin sifarişin tərəflərinə (müştəri, usta) mesaj yazır — dəstək çatının
"Sifariş" söhbəti üzərindən (app/services/admin_order_chat.py).

    python tests/compat_admin_order_chat.py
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
    from app.services.admin_order_chat import order_code

    db = await asyncpg.connect(os.environ["DATABASE_URL"].replace("+asyncpg", ""))
    H = {"apikey": "ellit-public"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                 base_url="http://t") as c:
        async def signup(email: str, name: str, role: str = "customer") -> tuple[str, str]:
            r = await c.post("/auth/v1/signup", headers=H, json={
                "email": email, "password": "Parol#12345", "data": {"name": name}})
            assert r.status_code == 200, r.text
            uid = r.json()["user"]["id"]
            if role != "customer":
                await db.execute("update profiles set role=$2 where id=$1::uuid", uid, role)
                await db.execute("update users set role=$2 where id=$1::uuid", uid, role)
            r = await c.post("/auth/v1/token?grant_type=password", headers=H,
                             json={"email": email, "password": "Parol#12345"})
            return uid, r.json()["access_token"]

        def A(tok: str) -> dict:
            return {**H, "Authorization": f"Bearer {tok}"}

        async def rpc(tok, name, **args):
            return await c.post(f"/rest/v1/rpc/{name}", headers=A(tok), json=args)

        async def admin_alerts(uid: str) -> list:
            return [dict(r) for r in await db.fetch(
                "select body from notifications where user_id=$1::uuid"
                " and type='admin_request' and kind='support_message'", uid)]

        async def notifs(uid: str, typ: str | None = None) -> list:
            q = "select type, title, body, related_id from notifications where user_id=$1::uuid"
            rows = await db.fetch(q + (" and type=$2" if typ else "") + " order by created_at",
                                  uid, *([typ] if typ else []))
            return [dict(r) for r in rows]

        adm, at = await signup("admin@chat.az", "Admin", "admin")
        cust, ct = await signup("musteri@chat.az", "Leyla Həsənova")
        prov, pt = await signup("usta@chat.az", "Usta Rauf", "provider")
        prov2, p2t = await signup("usta2@chat.az", "Usta Kamal", "provider")
        out, ot = await signup("kenar@chat.az", "Kənar")
        await db.execute("update profiles set phone_number='+994501112233' where id=$1::uuid", cust)

        opp, created = await db.fetchrow(
            "insert into opportunities (title, date, created_by, status)"
            " values ('Kombi təmiri', current_date, $1::uuid, 'accepted')"
            " returning id::text, created_at", cust)
        offer = await db.fetchval(
            "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status)"
            " values ($1::uuid, $2::uuid, 60, 'accepted') returning id::text", opp, prov)
        await db.execute("insert into opportunities_offers (opportunity_id, provider_id,"
                         " offer_amount, status) values ($1::uuid, $2::uuid, 55, 'rejected')",
                         opp, prov2)
        await db.execute("update opportunities set accepted_offer_id=$2::uuid where id=$1::uuid",
                         opp, offer)
        code = order_code(opp, created)
        header = f"📦 Sifariş {code} · Kombi təmiri"

        print("\n── 1. İcazələr ──")
        r = await rpc(ct, "admin_order_chat_send", p_opportunity_id=opp, p_user_id=prov,
                      p_body="salam")
        check("admin olmayan yaza bilmir (403)", r.status_code == 403, r.text[:150])
        r = await rpc(at, "admin_order_chat_send", p_opportunity_id=opp, p_user_id=out,
                      p_body="salam")
        check("sifarişin tərəfi olmayan istifadəçiyə yazmaq olmur (403)",
              r.status_code == 403, r.text[:150])
        r = await rpc(at, "admin_order_chat_send", p_opportunity_id=opp, p_user_id=cust,
                      p_body="   ")
        check("boş mesaj olmur", r.status_code == 400, r.text[:150])
        r = await rpc(at, "admin_order_chat_send", p_opportunity_id=opp, p_user_id=cust,
                      p_body="x" * 2001)
        check("2000 simvoldan uzun mesaj olmur", r.status_code == 400, r.text[:150])
        r = await rpc(at, "admin_order_chat_thread",
                      p_opportunity_id="00000000-0000-4000-8000-000000000000", p_user_id=cust)
        check("olmayan sifariş — 404", r.status_code == 404, r.text[:150])

        print("\n── 2. Sifariş verənə (müştəriyə) yazmaq ──")
        r = await rpc(at, "admin_order_chat_thread", p_opportunity_id=opp, p_user_id=cust)
        t = r.json()
        check("əvvəlcə söhbət yoxdur; müştəri məlumatı və sifariş nömrəsi gəlir",
              r.status_code == 200 and t["conversation_id"] is None and t["messages"] == []
              and t["user"]["role"] == "customer" and t["user"]["name"] == "Leyla Həsənova"
              and t["user"]["phone"] == "+994501112233" and t["order"]["code"] == code,
              r.text[:400])
        r = await rpc(at, "admin_order_chat_send", p_opportunity_id=opp, p_user_id=cust,
                      p_body="Salam, usta sabah 10:00-da gələcək.")
        check("mesaj göndərildi", r.status_code == 200, r.text[:200])
        conv = r.json()["conversation_id"]
        body = r.json()["message"]["body"]
        check("mesajın əvvəlində sifariş nömrəsi və adı",
              body == f"{header}\n\nSalam, usta sabah 10:00-da gələcək.", body)
        n = await notifs(cust)
        check("müştəriyə bir 'support' bildirişi (telefonda söhbəti açır), ikiqat 'chat' yox",
              [x["type"] for x in n] == ["support"] and n[0]["related_id"] == conv
              and n[0]["title"] == f"Ellit Dəstək · sifariş {code}"
              and n[0]["body"] == "Salam, usta sabah 10:00-da gələcək.", str(n))
        check("adminə 'dəstəkdə yeni mesaj' xəbərdarlığı getmir (öz mesajıdır)",
              await admin_alerts(adm) == [])
        r = await rpc(at, "admin_order_chat_send", p_opportunity_id=opp, p_user_id=cust,
                      p_body="Zəhmət olmasa evdə olun.")
        check("eyni sifariş üçün başlıq təkrarlanmır",
              r.json()["message"]["body"] == "Zəhmət olmasa evdə olun." and
              r.json()["conversation_id"] == conv, r.text[:200])
        sender = await db.fetchval("select provider_id::text from conversations where id=$1::uuid",
                                   conv)
        rows = await db.fetch("select sender_id::text, body from chat_messages"
                              " where conversation_id=$1::uuid order by created_at", conv)
        check("mesajlar 'Ellit Dəstək' hesabından gedir",
              len(rows) == 2 and all(x["sender_id"] == sender for x in rows))
        a = await db.fetchval("select count(*) from audit_log where action='admin_order_message'"
                              " and target_id=$1", opp)
        check("audit jurnalına yazılır", a == 2, str(a))

        print("\n── 3. Müştəri görür və cavab yazır ──")
        r = await rpc(ct, "open_support_conversation", p_category="order")
        check("müştəri Dəstək → Sifariş bölməsində eyni söhbəti açır",
              r.status_code == 200 and r.json() == conv, r.text[:200])
        r = await c.get(f"/rest/v1/chat_messages?conversation_id=eq.{conv}&select=body"
                        "&order=created_at", headers=A(ct))
        check("müştəri mesajları oxuyur", r.status_code == 200 and len(r.json()) == 2,
              r.text[:200])
        r = await c.post("/rest/v1/chat_messages", headers=A(ct), json={
            "conversation_id": conv, "sender_id": cust, "body": "Oldu, gözləyirəm."})
        check("müştəri cavab yazdı", r.status_code == 201, r.text[:200])
        check("cavab adminlərə xəbərdarlıq kimi gəlir",
              len(await admin_alerts(adm)) == 1)
        r = await rpc(at, "admin_order_chat_thread", p_opportunity_id=opp, p_user_id=cust)
        t = r.json()
        check("admin pəncərəsində 3 mesaj, sonuncu müştəridən",
              [m["from_support"] for m in t["messages"]] == [True, True, False]
              and t["messages"][-1]["body"] == "Oldu, gözləyirəm.", r.text[:400])
        unread = await db.fetchval("select count(*) from chat_messages where conversation_id"
                                   "=$1::uuid and sender_id=$2::uuid and read_at is null",
                                   conv, cust)
        check("admin açanda müştərinin mesajı oxunmuş olur", unread == 0)

        print("\n── 4. Sifarişi qəbul edən ustaya və digər təklif verənə ──")
        r = await rpc(at, "admin_order_chat_thread", p_opportunity_id=opp, p_user_id=prov)
        check("qəbul etmiş usta: rol provider, accepted",
              r.json()["user"]["role"] == "provider" and r.json()["user"]["accepted"] is True,
              r.text[:300])
        r = await rpc(at, "admin_order_chat_send", p_opportunity_id=opp, p_user_id=prov,
                      p_body="Müştəri 10:00-da gözləyir.")
        check("ustaya göndərildi, ayrıca söhbət",
              r.status_code == 200 and r.json()["conversation_id"] != conv
              and r.json()["message"]["body"].startswith(header), r.text[:200])
        pconv = r.json()["conversation_id"]
        role = await db.fetchval("select user_role from conversations where id=$1::uuid", pconv)
        check("söhbət usta rolunda açılıb", role == "provider", str(role))
        check("ustaya 'support' bildirişi", [x["type"] for x in await notifs(prov)] == ["support"])
        r = await rpc(pt, "open_support_conversation", p_category="order",
                      p_user_role="provider")
        check("usta da Dəstək → Sifariş-də eyni söhbəti görür", r.json() == pconv, r.text[:200])
        r = await c.get(f"/rest/v1/chat_messages?conversation_id=eq.{conv}&select=body",
                        headers=A(pt))
        check("usta müştərinin söhbətini görə bilmir", r.status_code in (200, 403)
              and (r.status_code == 403 or r.json() == []), r.text[:200])
        r = await rpc(at, "admin_order_chat_thread", p_opportunity_id=opp, p_user_id=prov2)
        check("təklifi rədd olunmuş usta: yazmaq olur, accepted deyil",
              r.status_code == 200 and r.json()["user"]["accepted"] is False, r.text[:200])

        print("\n── 5. Admin Dəstək çatı səhifəsində də görünür ──")
        rows = await db.fetch("select customer_id::text, category from conversations"
                              " where opportunity_id is null and category='order'")
        check("hər iki söhbət 'Sifariş' kateqoriyasında",
              sorted(x["customer_id"] for x in rows) == sorted([cust, prov]), str(rows))

    await db.close()
    print("\nADMİN → SİFARİŞ TƏRƏFLƏRİ YAZIŞMASI: HAMISI KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
