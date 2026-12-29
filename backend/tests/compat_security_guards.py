"""Sütun qoruyucuları (db/security_guards.sql): klient /rest/v1 ilə pul və
status sütunlarını dəyişə bilməməlidir — 2026-12 auditində təsdiqlənmiş
hücumların hər biri burada təkrarlanır və bloklandığı yoxlanılır.

    python tests/compat_security_guards.py
"""
from __future__ import annotations

import asyncio
import os
import sys
import uuid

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

        async def login(email: str) -> str:
            r = await c.post("/auth/v1/token?grant_type=password", headers=H,
                             json={"email": email, "password": "Parol#12345"})
            assert r.status_code == 200, r.text
            return r.json()["access_token"]

        def A(tok: str | None) -> dict:
            return {**H, "Authorization": f"Bearer {tok}", "Prefer": "return=minimal"}

        async def patch(tok, table, row_id, body):
            return await c.patch(f"/rest/v1/{table}?id=eq.{row_id}", headers=A(tok), json=body)

        async def opp(oid):
            return await db.fetchrow("select * from opportunities where id=$1::uuid", oid)

        cust, ct = await signup("musteri@guard.az", "Müştəri")
        prov, _ = await signup("usta@guard.az", "Usta")
        await db.execute("update profiles set role='provider' where id=$1::uuid", prov)
        await db.execute("update users set role='provider' where id=$1::uuid", prov)
        pt = await login("usta@guard.az")
        boss, _ = await signup("sahib@guard.az", "Briqada sahibi")
        bt = await login("sahib@guard.az")
        mem, mt = await signup("uzv@guard.az", "Briqada üzvü")
        adm, _ = await signup("admin@guard.az", "Admin")
        await db.execute("update profiles set role='admin' where id=$1::uuid", adm)
        await db.execute("update users set role='admin' where id=$1::uuid", adm)
        at = await login("admin@guard.az")

        # Qəbul edilmiş (kartla ödənilmiş) sifariş + gözləyən ikinci sifariş
        o1 = str(uuid.uuid4())
        o2 = str(uuid.uuid4())
        for oid in (o1, o2):
            await db.execute(
                "insert into opportunities (id, title, created_by, status, location, budget, date)"
                " values ($1::uuid, 'Kran təmiri', $2::uuid, 'pending', 'Bakı', 100, current_date)", oid, cust)
        off1 = await db.fetchval(
            "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status)"
            " values ($1::uuid, $2::uuid, 100, 'accepted') returning id::text", o1, prov)
        await db.execute(
            "update opportunities set status='accepted', provider_id=$2::uuid,"
            " accepted_offer_id=$3::uuid where id=$1::uuid", o1, prov, off1)

        print("\n── 1. Usta escrow-u özünə köçürə bilmir ──")
        r = await patch(pt, "opportunities", o1, {"status": "completed"})
        check("usta sifarişi birbaşa 'completed' edə bilmir",
              r.status_code >= 400 and (await opp(o1))["status"] == "accepted", r.text[:200])
        await patch(pt, "opportunities", o1, {"completed_at": "2020-01-01T00:00:00Z"})
        check("usta completed_at-i keçmişə çəkə bilmir", (await opp(o1))["completed_at"] is None)
        r = await patch(pt, "opportunities", o1, {"navigation_started_at": "2026-12-29T10:00:00Z"})
        check("usta 'yola çıxdım' yaza bilir", r.status_code < 300
              and (await opp(o1))["navigation_started_at"] is not None, r.text[:200])
        r = await patch(pt, "opportunities", o1, {"title": "Dəyişdim", "budget": 9999})
        check("usta sifarişin məzmununu / büdcəsini dəyişə bilmir",
              (await opp(o1))["title"] == "Kran təmiri" and (await opp(o1))["budget"] == 100)

        print("\n── 2. Müştəri ödənişi başqa sifarişə köçürə / iş vaxtlarını silə bilmir ──")
        await patch(ct, "opportunities", o1, {"accepted_offer_id": None})
        check("müştəri accepted_offer_id-ni silə bilmir",
              str((await opp(o1))["accepted_offer_id"]) == off1)
        await patch(ct, "opportunities", o2, {"accepted_offer_id": off1})
        check("müştəri ödənilmiş təklifi gözləyən sifarişə bağlaya bilmir",
              (await opp(o2))["accepted_offer_id"] is None)
        await patch(ct, "opportunities", o1, {"navigation_started_at": None})
        check("müştəri 'usta yola çıxdı' vaxtını silə bilmir (gəlmədi-refund)",
              (await opp(o1))["navigation_started_at"] is not None)
        await patch(ct, "opportunities", o1, {"created_by": prov})
        await patch(pt, "opportunities", o1, {"created_by": prov})
        check("heç kim sifarişin sahibini dəyişə bilmir",
              str((await opp(o1))["created_by"]) == cust)
        r = await patch(ct, "opportunities", o1, {"status": "cancelled",
                                                  "cancellation_reason": "fikrim dəyişdi"})
        check("ödənilmiş sifariş geri ödənişsiz birbaşa ləğv olunmur",
              r.status_code >= 400 and (await opp(o1))["status"] == "accepted", r.text[:200])
        r = await patch(ct, "opportunities", o1, {"status": "accepted"})
        r = await patch(ct, "opportunities", o2, {"status": "accepted"})
        check("müştəri ödəmədən sifarişi 'accepted' edə bilmir",
              r.status_code >= 400 and (await opp(o2))["status"] == "pending", r.text[:200])

        print("\n── 3. Normal axınlar işləyir ──")
        r = await patch(ct, "opportunities", o2, {"title": "Kran və duş təmiri"})
        check("müştəri açıq sifarişin mətnini dəyişə bilir", r.status_code < 300
              and (await opp(o2))["title"] == "Kran və duş təmiri", r.text[:200])
        r = await patch(pt, "opportunities", o1, {"status": "pending_review",
                                                  "work_ended_at": "2026-12-29T12:00:00Z"})
        check("usta işi 'yoxlamaya' göndərə bilir", r.status_code < 300
              and (await opp(o1))["status"] == "pending_review"
              and (await opp(o1))["work_ended_at"] is not None, r.text[:200])
        r = await patch(at, "opportunities", o1, {"status": "completed"})
        check("admin tamamlaya bilir", r.status_code < 300
              and (await opp(o1))["status"] == "completed", r.text[:200])
        r = await patch(ct, "opportunities", o2, {"status": "cancelled",
                                                  "cancellation_reason": "lazım deyil"})
        check("müştəri açıq sifarişi ləğv edə bilir", r.status_code < 300
              and (await opp(o2))["status"] == "cancelled", r.text[:200])
        o3 = str(uuid.uuid4())
        r = await c.post("/rest/v1/opportunities", headers=A(ct), json={
            "id": o3, "title": "Yeni", "created_by": cust, "status": "accepted",
            "provider_id": prov, "location": "Bakı", "date": "2026-12-30"})
        row = await opp(o3)
        check("yeni sifariş həmişə 'pending' və icraçısız yaranır",
              r.status_code < 300 and row["status"] == "pending" and row["provider_id"] is None,
              r.text[:200])

        print("\n── 4. Briqada balansı ──")
        bid = await db.fetchval(
            "insert into brigades (owner_id, name, slug, balance) values ($1::uuid,"
            " 'Usta Qrup', 'usta-qrup', 0) returning id::text", boss)
        r = await patch(bt, "brigades", bid, {"balance": 50000, "is_verified": True,
                                              "rating": 5, "name": "Usta Qrup MMC"})
        b = await db.fetchrow("select * from brigades where id=$1::uuid", bid)
        check("sahib balansı / təsdiqi / reytinqi yaza bilmir, adı dəyişir",
              r.status_code < 300 and b["balance"] == 0 and not b["is_verified"]
              and (b["rating"] or 0) == 0 and b["name"] == "Usta Qrup MMC", r.text[:200])
        await db.execute("update brigades set balance=10 where id=$1::uuid", bid)
        r = await c.delete(f"/rest/v1/brigades?id=eq.{bid}", headers=A(bt))
        check("balansı olan briqada silinmir", r.status_code >= 400 and await db.fetchval(
            "select count(*) from brigades where id=$1::uuid", bid) == 1, r.text[:200])

        print("\n── 5. Briqada tapşırığı başqa sifarişə yönəldilmir ──")
        bm = await db.fetchval(
            "insert into brigade_members (brigade_id, profile_id, role) values"
            " ($1::uuid, $2::uuid, 'member') returning id::text", bid, mem)
        aid = await db.fetchval(
            "insert into brigade_assignments (brigade_id, member_id, source_type, source_id)"
            " values ($1::uuid, $2::uuid, 'opportunity', $3::uuid) returning id::text",
            bid, bm, o1)
        r = await patch(mt, "brigade_assignments", aid, {"source_id": o2, "notes": "baxdım"})
        a = await db.fetchrow("select * from brigade_assignments where id=$1::uuid", aid)
        check("üzv tapşırığı başqa sifarişə köçürə bilmir, qeydi yaza bilir",
              str(a["source_id"]) == o1 and a["notes"] == "baxdım", r.text[:200])
        await db.execute("update brigade_members set role='dispatcher' where id=$1::uuid", bm)
        await patch(mt, "brigade_members", bm, {"role": "owner", "commission_pct": 90})
        m = await db.fetchrow("select * from brigade_members where id=$1::uuid", bm)
        check("dispetçer özünü sahib / komissiyanı dəyişə bilmir",
              m["role"] == "dispatcher" and m["commission_pct"] != 90)

        print("\n── 6. Profil: payout kartı, bot, bloklanma ──")
        await db.execute("update profiles set epoint_card_uid='REAL-UID',"
                         " epoint_card_mask='4169****1111' where id=$1::uuid", prov)
        r = await patch(pt, "profiles", prov, {"epoint_card_uid": "ATTACKER-UID",
                                               "epoint_card_mask": "5555****0000",
                                               "is_bot": True, "name": "Usta Əli"})
        p = await db.fetchrow("select * from profiles where id=$1::uuid", prov)
        check("payout kartı / bot bayrağı dəyişmir, ad dəyişir",
              r.status_code < 300 and p["epoint_card_uid"] == "REAL-UID"
              and not p["is_bot"] and p["name"] == "Usta Əli", r.text[:200])
        await db.execute("update profiles set status='blocked' where id=$1::uuid", cust)
        await patch(ct, "profiles", cust, {"status": "online"})
        check("bloklanmış istifadəçi statusunu özü aça bilmir",
              await db.fetchval("select status from profiles where id=$1::uuid", cust)
              == "blocked")
        await db.execute("update profiles set status='offline' where id=$1::uuid", cust)
        await patch(ct, "profiles", cust, {"status": "online"})
        check("online/offline keçidi işləyir",
              await db.fetchval("select status from profiles where id=$1::uuid", cust)
              == "online")

        print("\n── 7. Pul məntiqi: ləğv, geri ödəniş, nağdlaşdırma ──")
        async def rpc(tok, name, **args):
            return await c.post(f"/rest/v1/rpc/{name}", headers=A(tok), json=args)

        o4, o5 = str(uuid.uuid4()), str(uuid.uuid4())
        for oid in (o4, o5):
            await db.execute(
                "insert into opportunities (id, title, created_by, status, location, budget, date)"
                " values ($1::uuid, 'Boya', $2::uuid, 'pending', 'Bakı', 80, current_date)",
                oid, cust)
        off4 = await db.fetchval(
            "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status,"
            " payment_method) values ($1::uuid, $2::uuid, 80, 'accepted', 'card')"
            " returning id::text", o4, prov)
        await db.execute(
            "update opportunities set status='accepted', provider_id=$2::uuid,"
            " accepted_offer_id=$3::uuid where id=$1::uuid", o4, prov, off4)
        await db.execute("update opportunities set status='pending_review' where id=$1::uuid", o4)
        r = await rpc(ct, "refund_offer_payment", p_offer_id=off4, p_reason="istəmirəm")
        check("iş təhvil veriləndən sonra müştəri pulu geri çəkə bilmir",
              r.json().get("ok") is False and "NOT_REFUNDABLE" in str(r.json()), r.text[:200])
        # Köhnə hücumun izi (qoruyucudan əvvəl yaranmış ola bilər): təklif
        # orijinal sifarişdən ayrılıb gözləyən sifarişə bağlanıb
        await db.execute("update opportunities set accepted_offer_id=null where id=$1::uuid", o4)
        await db.execute("update opportunities set accepted_offer_id=$2::uuid where id=$1::uuid",
                         o5, off4)
        r = await rpc(ct, "cancel_opportunity", p_opportunity_id=o5, p_reason="x")
        refunds = await db.fetchval(
            "select count(*) from transactions where type='refund' and related_id=$1", off4)
        check("başqa sifarişin təklifi ilə ləğv geri ödəniş vermir",
              refunds == 0 and await db.fetchval(
                  "select status from opportunities_offers where id=$1::uuid", off4)
              == "accepted", r.text[:200])
        await db.execute("update profiles set balance=500 where id=$1::uuid", cust)
        r = await rpc(ct, "request_withdrawal", p_amount=100, p_bank_card="4169738812345678")
        check("müştəri balansını karta çıxara bilmir", r.status_code >= 400
              and await db.fetchval("select count(*) from withdrawals where provider_id=$1::uuid",
                                    cust) == 0, r.text[:200])

        print("\n── 8. Çat: usta təklif vermədiyi sifarişə yaza bilmir ──")
        prov2, _ = await signup("usta2@guard.az", "Kənar usta")
        await db.execute("update profiles set role='provider' where id=$1::uuid", prov2)
        await db.execute("update users set role='provider' where id=$1::uuid", prov2)
        p2t = await login("usta2@guard.az")
        o6 = str(uuid.uuid4())
        await db.execute(
            "insert into opportunities (id, title, created_by, status, location, budget, date)"
            " values ($1::uuid, 'Elektrik', $2::uuid, 'pending', 'Bakı', 50, current_date)",
            o6, cust)
        r = await c.post("/rest/v1/conversations", headers=A(p2t), json={
            "opportunity_id": o6, "customer_id": cust, "provider_id": prov2})
        check("REST: təklifsiz usta sifariş çatı aça bilmir", r.status_code >= 400, r.text[:200])
        r = await c.post("/api/v1/chat/conversations", headers=A(p2t),
                         json={"peer_id": cust, "opportunity_id": o6})
        check("köhnə API: təklifsiz usta sifariş çatı aça bilmir", r.status_code == 403,
              r.text[:200])
        r = await c.post("/api/v1/chat/conversations", headers=A(pt),
                         json={"peer_id": cust, "opportunity_id": o4})
        check("təklif vermiş usta çat aça bilir", r.status_code == 200, r.text[:200])
        cid = r.json()["id"]
        await c.patch(f"/rest/v1/conversations?id=eq.{cid}", headers=A(pt),
                      json={"opportunity_id": o6, "customer_id": prov2})
        check("çatı başqa sifarişə / adama yönəltmək olmur", await db.fetchval(
            "select opportunity_id::text from conversations where id=$1::uuid", cid) == o4)

        print("\n── 9. Başqasının şəxsi məlumatı görünmür ──")
        await db.execute("update profiles set phone_number='+994501234567', address='Nizami 5',"
                         " balance=77, latitude=40.4, longitude=49.8 where id=$1::uuid", cust)
        await db.execute("update profiles set phone_number='+994551112233' where id=$1::uuid", prov)
        await db.execute("update opportunities set accepted_offer_id=null where id=$1::uuid", o5)
        await db.execute("update opportunities set accepted_offer_id=$2::uuid where id=$1::uuid",
                         o4, off4)

        async def prof(tok, uid, cols="email,phone_number,address,balance,latitude,"
                                      "epoint_card_uid,password_hash,name"):
            hh = A(tok) if tok else H
            r = await c.get(f"/rest/v1/profiles?id=eq.{uid}&select={cols}", headers=hh)
            assert r.status_code == 200, r.text
            return r.json()[0]

        me = await prof(ct, cust)
        check("özü öz e-poçtunu, telefonunu, balansını görür",
              me["email"] == "musteri@guard.az" and me["phone_number"] == "+994501234567"
              and float(me["balance"]) == 77 and me["password_hash"] is None, str(me))
        for who, tok in (("anonim", None), ("başqa istifadəçi", bt), ("kənar usta", p2t)):
            x = await prof(tok, cust)
            check(f"{who}: müştərinin e-poçtu/telefonu/ünvanı/balansı/yeri gizlidir",
                  all(x[k] is None for k in ("email", "phone_number", "address", "balance",
                                             "latitude", "password_hash"))
                  and x["name"] == "Müştəri", str(x))
        x = await prof(pt, cust)
        check("aktiv sifarişin ustası müştərinin telefonunu görür, e-poçtu/balansı yox",
              x["phone_number"] == "+994501234567" and x["email"] is None
              and x["balance"] is None, str(x))
        x = await prof(None, prov)
        check("ustanın telefonu ictimaidir, payout kartı yox",
              x["phone_number"] == "+994551112233" and x["epoint_card_uid"] is None
              and x["email"] is None, str(x))
        x = await prof(at, cust)
        check("admin hamısını görür", x["email"] == "musteri@guard.az"
              and x["phone_number"] == "+994501234567", str(x))
        r = await c.get("/rest/v1/profiles?email=eq.musteri@guard.az&select=id", headers=A(p2t))
        check("e-poçtla axtarıb hesabın varlığını yoxlamaq olmur", r.json() == [], r.text[:200])
        r = await c.get("/rest/v1/profiles?select=id&order=balance.desc.nullslast&limit=1",
                        headers=A(p2t))
        check("balansla sıralayıb varlıları tapmaq olmur",
              r.status_code == 200 and r.json()[0]["id"] == prov2, r.text[:200])
        r = await c.get(f"/rest/v1/opportunities?id=eq.{o6}"
                        "&select=id,profiles!fk_opportunity_created_by(email,phone_number,name)",
                        headers=A(p2t))
        emb = r.json()[0]["profiles"] if r.status_code == 200 else None
        check("embed (sifariş → müştəri) də maskalanır", emb is not None and emb["email"] is None
              and emb["phone_number"] is None and emb["name"] == "Müştəri", r.text[:300])
        r = await c.get("/rest/v1/profiles?select=id&phone_number=not.is.null",
                        headers={**A(p2t), "Prefer": "count=exact"})
        ids = {row["id"] for row in r.json()}
        check("telefon filtri də maskalı dəyərlə işləyir", cust not in ids and prov in ids,
              r.text[:200])

    await db.close()
    print("\nSÜTUN QORUYUCU TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
