"""Admin "Sifariş təsdiqi" növbəsi: təsdiq gözləyən heç bir iş gizlənmir;
admin rəddi işi ustaya qaytarır, iş yenidən növbəyə düşə bilir.

    python tests/compat_review_queue.py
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
        async def signup(email: str, name: str) -> str:
            r = await c.post("/auth/v1/signup", headers=H, json={
                "email": email, "password": "Parol#12345", "data": {"name": name}})
            assert r.status_code == 200, r.text
            return r.json()["user"]["id"]

        async def login(email: str) -> str:
            r = await c.post("/auth/v1/token?grant_type=password", headers=H,
                             json={"email": email, "password": "Parol#12345"})
            return r.json()["access_token"]

        def A(tok: str) -> dict:
            return {**H, "Authorization": f"Bearer {tok}", "Prefer": "return=representation"}

        cust = await signup("c@rq.az", "Müştəri")
        prov = await signup("p@rq.az", "Usta")
        adm = await signup("a@rq.az", "Admin")
        await db.execute("update profiles set role='provider', is_verified=true where id=$1::uuid", prov)
        await db.execute("update users set role='provider' where id=$1::uuid", prov)
        await db.execute("update profiles set role='admin' where id=$1::uuid", adm)
        await db.execute("update users set role='admin' where id=$1::uuid", adm)
        await db.execute("update profiles set balance=100 where id=$1::uuid", cust)
        ct, pt, at = await login("c@rq.az"), await login("p@rq.az"), await login("a@rq.az")

        async def accepted_job(title: str) -> tuple[str, str]:
            r = await c.post("/rest/v1/opportunities", headers=A(ct), json={
                "title": title, "date": "2099-01-01", "created_by": cust, "status": "pending"})
            opp = (r.json()[0] if isinstance(r.json(), list) else r.json())["id"]
            off = await db.fetchval(
                "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status)"
                " values ($1::uuid, $2::uuid, 30, 'pending') returning id::text", opp, prov)
            r = await c.post("/rest/v1/rpc/accept_offer_with_payment", headers=A(ct), json={
                "p_offer_id": off, "p_method": "cash", "p_latitude": 40.4,
                "p_longitude": 49.8, "p_promo_code": None})
            assert r.status_code == 200, r.text
            return opp, off

        async def queue() -> list[str]:
            r = await c.post("/rest/v1/rpc/admin_review_queue", headers=A(at), json={})
            assert r.status_code == 200, r.text
            return r.json()

        async def count() -> int:
            r = await c.post("/rest/v1/rpc/admin_pending_counts", headers=A(at), json={})
            return r.json()["job_completions"]

        async def customer_done(opp: str):
            return await c.patch(f"/rest/v1/opportunities?id=eq.{opp}", headers=A(ct),
                                 json={"status": "pending_review",
                                       "work_ended_at": "2026-12-03T10:00:00Z"})

        print("\n── 1. Müştəri 'İş bitdi' → admin növbəsi ──")
        opp, off = await accepted_job("Kombi təmiri")
        r = await customer_done(opp)
        check("müştəri işi təsdiqə göndərdi", r.status_code == 200, r.text[:200])
        check("iş admin növbəsində", off in await queue())
        check("menyudakı say 1", await count() == 1)

        print("\n── 2. Köhnə data: status 'təsdiq gözləyir', təklif sahəsi boş ──")
        opp2, off2 = await accepted_job("Köhnə iş")
        await db.execute("update opportunities set status='pending_review' where id=$1::uuid", opp2)
        await db.execute("update opportunities_offers set payout_status=null where id=$1::uuid", off2)
        check("sahə boş olsa da növbədə görünür", off2 in await queue())
        check("say 2", await count() == 2)

        print("\n── 3. Admin rədd edir → iş ustaya qayıdır ──")
        r = await c.post("/rest/v1/rpc/admin_reject_completion", headers=A(at),
                         json={"p_offer_id": off, "p_reason": "Fotolar aydın deyil"})
        check("rədd edildi", r.status_code == 200, r.text[:200])
        row = await db.fetchrow("select op.status, oo.payout_status from opportunities op"
                                " join opportunities_offers oo on oo.id=$2::uuid where op.id=$1::uuid",
                                opp, off)
        check("sifariş 'davam edir', təklif 'rejected'", row["status"] == "ongoing"
              and row["payout_status"] == "rejected", str(dict(row)))
        check("növbədən çıxdı", off not in await queue())
        check("ustaya səbəb, müştəriyə xəbər getdi", await db.fetchval(
            "select count(*) from notifications where type='completion_rejected'"
            " and related_id=$1", opp) == 2 and await db.fetchval(
            "select count(*) from notifications where user_id=$1::uuid"
            " and type='completion_rejected' and body like '%Fotolar aydın deyil%'", prov) == 1)
        r = await c.post("/rest/v1/rpc/admin_reject_completion", headers=A(at),
                         json={"p_offer_id": off2, "p_reason": "  "})
        check("səbəbsiz rədd olmur", r.status_code == 400, r.text[:200])

        print("\n── 4. Yenidən təsdiqə göndərmək ──")
        r = await customer_done(opp)
        check("müştəri rəddən sonra yenidən 'İş bitdi' deyə bilir", r.status_code == 200
              and await db.fetchval("select payout_status from opportunities_offers"
                                    " where id=$1::uuid", off) == "pending_review", r.text[:200])
        check("iş yenidən növbədə", off in await queue())

        print("\n── 5. Admin təsdiqləyir ──")
        r = await c.post("/rest/v1/rpc/admin_complete_opportunity", headers=A(at),
                         json={"p_opportunity_id": opp})
        check("təsdiqləndi", r.status_code == 200, r.text[:200])
        check("növbədən çıxdı, say 1 (köhnə iş qalıb)", off not in await queue()
              and await count() == 1)
        r = await c.post("/rest/v1/rpc/admin_reject_completion", headers=A(at),
                         json={"p_offer_id": off, "p_reason": "gec"})
        check("təsdiqlənmiş işi rədd etmək olmur", r.status_code == 400
              and "artıq təsdiqlənib" in r.json()["message"], r.text[:200])
        r = await c.post("/rest/v1/rpc/admin_review_queue", headers=A(ct), json={})
        check("növbə yalnız adminə açıqdır", r.status_code == 403, r.text[:120])

        print("\n── 6. Təsdiqlənmiş işə şikayət (24 saat ərzində) ──")
        r = await c.post("/rest/v1/rpc/open_dispute", headers=A(ct), json={
            "p_opportunity_id": opp, "p_reason": "poor_quality",
            "p_description": "Kombi yenə işləmir, iş pis görülüb"})
        check("müştəri təsdiqlənmiş işə şikayət aça bilir (təklif 'completed')",
              r.status_code == 200 and r.json().get("ok") is True, r.text[:200])
        check("sifariş 'disputed' oldu", await db.fetchval(
            "select status from opportunities where id=$1::uuid", opp) == "disputed")
    await db.close()
    print("\nTƏSDİQ NÖVBƏSİ TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
