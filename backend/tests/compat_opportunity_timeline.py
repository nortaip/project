"""Admin: fürsətin tarixçəsi (admin_opportunity_timeline) — hər mərhələ,
nə vaxt (saniyəyə qədər), kim tərəfindən (ad + rol), qeyd/məbləğ.

    python tests/compat_opportunity_timeline.py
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
        async def signup(email: str, name: str) -> str:
            r = await c.post("/auth/v1/signup", headers=H, json={
                "email": email, "password": "Parol#12345", "data": {"name": name}})
            assert r.status_code == 200, r.text
            return r.json()["user"]["id"]

        async def login(email: str) -> str:
            r = await c.post("/auth/v1/token?grant_type=password", headers=H,
                             json={"email": email, "password": "Parol#12345"})
            assert r.status_code == 200, r.text
            return r.json()["access_token"]

        def A(tok: str) -> dict:
            return {**H, "Authorization": f"Bearer {tok}"}

        cust = await signup("musteri@tl.az", "Aysel Müştəri")
        prov = await signup("usta@tl.az", "Əli Usta")
        prov2 = await signup("usta2@tl.az", "Vüqar Usta")
        adm = await signup("admin@tl.az", "Baş Admin")
        for uid, role in ((prov, "provider"), (prov2, "provider"), (adm, "admin")):
            await db.execute("update profiles set role=$2 where id=$1::uuid", uid, role)
            await db.execute("update users set role=$2 where id=$1::uuid", uid, role)
        ct, pt, at = (await login("musteri@tl.az"), await login("usta@tl.az"),
                      await login("admin@tl.az"))

        # Sifariş: yaradıldı → 2 təklif → qəbul (kart) → yola çıxdı → başladı →
        # yoxlamaya → admin tamamladı (escrow köçdü)
        oid = str(uuid.uuid4())
        await db.execute(
            "insert into opportunities (id, title, created_by, status, location, budget, date,"
            " created_at) values ($1::uuid, 'Kran təmiri', $2::uuid, 'pending', 'Bakı', 100,"
            " current_date, '2026-12-20 10:00:00+00')", oid, cust)
        off1 = await db.fetchval(
            "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status,"
            " created_at) values ($1::uuid, $2::uuid, 90, 'pending', '2026-12-20 10:05:00+00')"
            " returning id::text", oid, prov)
        await db.execute(
            "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status,"
            " created_at) values ($1::uuid, $2::uuid, 120, 'pending', '2026-12-20 10:07:00+00')",
            oid, prov2)

        async def as_actor(uid: str | None, sql: str, *args) -> None:
            async with db.transaction():
                await db.execute("select set_config('app.user_id', $1, true)", uid or "")
                await db.execute(sql, *args)

        await db.execute(
            "update opportunities_offers set status='accepted', payment_method='card',"
            " paid_at='2026-12-20 10:20:00+00' where id=$1::uuid", off1)
        await as_actor(cust, "update opportunities set status='accepted', provider_id=$2::uuid,"
                             " accepted_offer_id=$3::uuid where id=$1::uuid", oid, prov, off1)
        await as_actor(prov, "update opportunities set navigation_started_at="
                             "'2026-12-20 11:00:00+00' where id=$1::uuid", oid)
        await as_actor(prov, "update opportunities set status='ongoing', work_started_at="
                             "'2026-12-20 11:30:00+00' where id=$1::uuid", oid)
        await as_actor(prov, "update opportunities set status='pending_review', work_ended_at="
                             "'2026-12-20 12:45:00+00' where id=$1::uuid", oid)
        r = await c.post("/rest/v1/rpc/admin_complete_opportunity", headers=A(at),
                         json={"p_opportunity_id": oid})
        assert r.status_code == 200, r.text
        # Testdə kart escrow-u real yaradılmayıb — köçürmə anını birbaşa qeyd edirik
        await db.execute("update opportunities_offers set escrow_released_at=now()"
                         " where id=$1::uuid and escrow_released_at is null", off1)

        print("\n── 1. İcazə ──")
        for who, tok in (("müştəri", ct), ("usta", pt)):
            r = await c.post("/rest/v1/rpc/admin_opportunity_timeline", headers=A(tok),
                             json={"p_opportunity_id": oid})
            check(f"{who} tarixçəni admin kimi ala bilmir", r.status_code == 403, r.text[:150])
        r = await c.post("/rest/v1/rpc/admin_opportunity_timeline", headers=A(at),
                         json={"p_opportunity_id": str(uuid.uuid4())})
        check("olmayan sifariş → 404", r.status_code == 404, r.text[:150])

        print("\n── 2. Tarixçə ──")
        r = await c.post("/rest/v1/rpc/admin_opportunity_timeline", headers=A(at),
                         json={"p_opportunity_id": oid})
        check("admin tarixçəni alır", r.status_code == 200, r.text[:300])
        d = r.json()
        ev = d["events"]
        kinds = [e["kind"] for e in ev]
        check("sifariş məlumatı və qısa nömrə", d["opportunity"]["id"] == oid
              and d["opportunity"]["number"] == oid[:8].upper()
              and d["opportunity"]["status"] == "completed", str(d["opportunity"]))
        check("hadisələr vaxta görə sıralanıb (hamısı UTC)",
              [e["at"] for e in ev] == sorted(e["at"] for e in ev)
              and all(e["at"].endswith("+00:00") for e in ev), str([e["at"] for e in ev]))
        check("təklif (saat qurşaqsız sütun) düzgün yerdədir: yaradılmadan sonra, ödənişdən əvvəl",
              kinds.index("offer") == 1 and kinds.index("paid") > kinds.index("offer"), str(kinds))
        check("ilk hadisə: müştəri sifariş yaratdı",
              ev[0]["kind"] == "created" and ev[0]["actor_name"] == "Aysel Müştəri"
              and ev[0]["actor_role"] == "customer" and ev[0]["at"].startswith("2026-12-20T10:00"),
              str(ev[0]))
        offers = [e for e in ev if e["kind"] == "offer"]
        check("2 təklif: usta adı və məbləği ilə", len(offers) == 2
              and {o["actor_name"] for o in offers} == {"Əli Usta", "Vüqar Usta"}
              and {float(o["amount"]) for o in offers} == {90.0, 120.0}
              and {o["new_status"] for o in offers} == {"accepted", "pending"}, str(offers))
        st = [e for e in ev if e["kind"] == "status"]
        check("status keçidləri: kim və hansı rolla",
              [(e["old_status"], e["new_status"]) for e in st] == [
                  ("pending", "accepted"), ("accepted", "ongoing"),
                  ("ongoing", "pending_review"), ("pending_review", "completed")]
              and st[0]["actor_name"] == "Aysel Müştəri" and st[0]["actor_role"] == "customer"
              and st[1]["actor_name"] == "Əli Usta" and st[1]["actor_role"] == "provider"
              and st[3]["actor_name"] == "Baş Admin" and st[3]["actor_role"] == "admin",
              str(st))
        check("ödəniş hadisəsi (kart, 90 ₼)", any(
            e["kind"] == "paid" and float(e["amount"]) == 90 and "kart" in e["note"]
            for e in ev), str(kinds))
        check("yola çıxdı / iş başladı / iş bitdi vaxtları", all(k in kinds for k in (
            "navigation_started", "work_started", "work_ended")), str(kinds))
        nav = next(e for e in ev if e["kind"] == "navigation_started")
        check("yola çıxma vaxtı dəqiqəsi ilə, usta tərəfindən",
              nav["at"].startswith("2026-12-20T11:00") and nav["actor_name"] == "Əli Usta",
              str(nav))
        check("pul ustaya köçürüldü hadisəsi", "escrow_released" in kinds, str(kinds))

        print("\n── 3. Sistem (cron) və ləğv səbəbi ──")
        o2 = str(uuid.uuid4())
        await db.execute(
            "insert into opportunities (id, title, created_by, status, location, date)"
            " values ($1::uuid, 'Boya', $2::uuid, 'pending', 'Bakı', current_date)", o2, cust)
        await as_actor(None, "update opportunities set status='cancelled',"
                             " cancellation_reason='Müddət bitdi' where id=$1::uuid", o2)
        r = await c.post("/rest/v1/rpc/admin_opportunity_timeline", headers=A(at),
                         json={"p_opportunity_id": o2})
        last = r.json()["events"][-1]
        check("sistem ləğvi: aktyor 'system', səbəb qeyddə",
              last["kind"] == "status" and last["actor_role"] == "system"
              and last["actor_name"] is None and last["note"] == "Müddət bitdi", str(last))

    await db.close()
    print("\nFÜRSƏT TARİXÇƏSİ TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
