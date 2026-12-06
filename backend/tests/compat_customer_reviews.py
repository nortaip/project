"""Usta → müştəri rəyi (provider_reviews-dan ayrı): usta bitmiş iş üçün
müştərini qiymətləndirir, digər ustalar reytinqi və şərhləri görür, müştəri
yalnız öz ortalamasını görür (db/customer_reviews.sql).

    python tests/compat_customer_reviews.py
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

        cat = await db.fetchval(
            "insert into service_categories (label) values ('Santexnika') returning id::text")

        async def job(customer: str, provider: str, opp_status: str, offer_status: str,
                      accepted: bool = True) -> tuple[str, str]:
            opp = await db.fetchval(
                "insert into opportunities (title, date, created_by, category_id, status)"
                " values ('Kran təmiri', current_date, $1::uuid, $2::uuid, $3) returning id::text",
                customer, cat, opp_status)
            offer = await db.fetchval(
                "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status)"
                " values ($1::uuid, $2::uuid, 40, $3) returning id::text", opp, provider, offer_status)
            if accepted:
                await db.execute("update opportunities set accepted_offer_id=$2::uuid"
                                 " where id=$1::uuid", opp, offer)
            return opp, offer

        cust, ct = await signup("c@cr.az", "Müştəri Cavid")
        other_cust, oct_ = await signup("d@cr.az", "Müştəri Dəniz")
        prov, pt = await signup("p@cr.az", "Usta Pərviz", "provider")
        prov2, p2t = await signup("q@cr.az", "Usta Qasım", "provider")
        adm, at = await signup("a@cr.az", "Admin", "admin")

        _, done_offer = await job(cust, prov, "completed", "completed")
        _, review_offer = await job(cust, prov2, "pending_review", "accepted")
        _, active_offer = await job(cust, prov, "ongoing", "accepted")
        _, d_offer = await job(other_cust, prov, "completed", "completed")
        lost_opp, _ = await job(cust, prov2, "completed", "completed")
        lost_offer = await db.fetchval(
            "insert into opportunities_offers (opportunity_id, provider_id, offer_amount, status)"
            " values ($1::uuid, $2::uuid, 35, 'rejected') returning id::text", lost_opp, prov)

        print("\n── 1. Usta bitmiş iş üçün müştərini qiymətləndirir ──")
        r = await rpc(pt, "customer_review_submit", p_offer_id=done_offer, p_rating=5,
                      p_comment="Vaxtında ödədi, nəzakətli idi")
        check("tamamlanmış iş — qəbul olunur", r.status_code == 200, r.text[:200])
        check("müştəri avtomatik təyin olunur", r.json().get("customer_id") == cust, r.text[:200])
        r = await rpc(pt, "customer_review_submit", p_offer_id=done_offer, p_rating=4)
        check("bir işə ikinci rəy olmur (23505)",
              r.status_code == 409 and r.json().get("code") == "23505", r.text[:200])
        r = await rpc(p2t, "customer_review_submit", p_offer_id=done_offer, p_rating=1,
                      p_comment="saxta rəy cəhdi")
        check("başqa ustanın işinə rəy olmur (403)", r.status_code == 403, r.text[:200])
        r = await rpc(ct, "customer_review_submit", p_offer_id=done_offer, p_rating=1,
                      p_comment="müştəri özünə yazır")
        check("müştəri özünə rəy yaza bilmir (403)", r.status_code == 403, r.text[:200])
        r = await rpc(pt, "customer_review_submit", p_offer_id=active_offer, p_rating=5)
        check("iş hələ bitməyib — olmur (403)", r.status_code == 403, r.text[:200])
        r = await rpc(pt, "customer_review_submit", p_offer_id=lost_offer, p_rating=5)
        check("rədd olunmuş təklifin ustası rəy yaza bilmir", r.status_code == 403, r.text[:200])
        r = await rpc(p2t, "customer_review_submit", p_offer_id=review_offer, p_rating=6)
        check("reytinq 1–5 arası olmalıdır", r.status_code == 400
              and r.json().get("code") == "22023", r.text[:200])
        r = await rpc(p2t, "customer_review_submit", p_offer_id=review_offer, p_rating=2)
        check("1–2 ulduzda səbəb tələb olunur", r.status_code == 400
              and "səbəb" in r.json().get("message", ""), r.text[:200])
        r = await rpc(p2t, "customer_review_submit", p_offer_id=review_offer, p_rating=2,
                      p_comment="Ünvanda 40 dəqiqə gözlətdi")
        check("admin yoxlamasındakı iş (pending_review) — qəbul olunur",
              r.status_code == 200, r.text[:200])
        r = await rpc(pt, "customer_review_submit", p_offer_id=d_offer, p_rating=4)
        check("başqa müştəriyə də yazılır", r.status_code == 200, r.text[:200])

        print("\n── 2. Ustanın müştəriyə verdiyi rəy müştərinin ustaya verdiyindən ayrıdır ──")
        n = await db.fetchval("select count(*) from provider_reviews")
        check("provider_reviews-a heç nə yazılmayıb", n == 0, str(n))
        r = await rpc(pt, "customer_reviews_mine", p_offer_ids=[done_offer, active_offer])
        check("usta öz rəylərini görür (təkliflər üzrə)",
              r.status_code == 200 and [x["offer_id"] for x in r.json()] == [done_offer],
              r.text[:300])
        r = await rpc(p2t, "customer_reviews_mine")
        check("başqa ustanın rəyləri görünmür",
              r.status_code == 200 and [x["offer_id"] for x in r.json()] == [review_offer],
              r.text[:300])

        print("\n── 3. Ustalar müştərinin reytinqini görür ──")
        r = await rpc(p2t, "customer_ratings", p_customer_ids=[cust, other_cust, prov])
        got = {x["customer_id"]: (float(x["rating"]), x["reviews"]) for x in r.json()}
        check("ortalama + say (5 və 2 → 3.5, 2 rəy)", got.get(cust) == (3.5, 2), str(got))
        check("ikinci müştəri 4.0 (1 rəy), rəysiz istifadəçi siyahıda yoxdur",
              got.get(other_cust) == (4.0, 1) and prov not in got, str(got))
        r = await rpc(pt, "customer_rating_summary", p_customer_id=cust)
        s = r.json()
        check("xülasə: paylanma və son şərhlər (kateqoriya ilə)",
              r.status_code == 200 and s["reviews"] == 2 and s["distribution"]["5"] == 1
              and s["distribution"]["2"] == 1 and len(s["recent"]) == 2
              and s["recent"][0]["comment"] == "Ünvanda 40 dəqiqə gözlətdi"
              and s["recent"][0]["category"] == "Santexnika", str(s)[:400])
        check("şərhlərdə ustanın adı göstərilmir",
              "provider_id" not in s["recent"][0] and "provider_name" not in s["recent"][0])

        print("\n── 4. Müştəri yalnız öz ortalamasını görür ──")
        r = await rpc(ct, "customer_rating_summary", p_customer_id=cust)
        s = r.json()
        check("öz reytinqi: ortalama və say", r.status_code == 200
              and float(s["rating"]) == 3.5 and s["reviews"] == 2, str(s)[:300])
        check("öz haqqında şərhləri görmür", s["recent"] == [], str(s)[:300])
        r = await rpc(ct, "customer_rating_summary", p_customer_id=other_cust)
        check("başqa müştərinin reytinqinə baxa bilmir (403)", r.status_code == 403, r.text[:200])
        r = await rpc(ct, "customer_ratings", p_customer_ids=[cust, other_cust])
        check("toplu sorğuda da yalnız özü", [x["customer_id"] for x in r.json()] == [cust],
              r.text[:200])
        r = await c.post("/rest/v1/rpc/customer_ratings", headers=H,
                         json={"p_customer_ids": [cust]})
        check("girişsiz — olmur", r.status_code == 401, r.text[:200])

        print("\n── 5. Cədvəl birbaşa REST ilə əlçatan deyil ──")
        r = await c.get("/rest/v1/customer_reviews?select=*", headers=A(p2t))
        check("oxumaq: boş və ya qadağan",
              r.status_code in (401, 403, 404) or r.json() == [], r.text[:200])
        r = await c.post("/rest/v1/customer_reviews", headers=A(pt), json={
            "offer_id": active_offer, "provider_id": prov, "customer_id": cust, "rating": 1})
        check("REST ilə yazmaq olmur", r.status_code in (401, 403, 404), r.text[:200])
        n = await db.fetchval("select count(*) from customer_reviews where offer_id=$1::uuid",
                              active_offer)
        check("bazaya düşməyib", n == 0)

        print("\n── 6. Admin ──")
        r = await rpc(pt, "admin_customer_reviews")
        check("usta admin siyahısını görmür", r.status_code == 403, r.text[:200])
        r = await rpc(at, "admin_customer_reviews", p_customer_id=cust)
        rows = r.json()
        check("admin müştərinin rəylərini adlarla görür", r.status_code == 200 and len(rows) == 2
              and {x["provider_name"] for x in rows} == {"Usta Pərviz", "Usta Qasım"}
              and rows[0]["customer_name"] == "Müştəri Cavid", r.text[:400])
        bad = next(x["id"] for x in rows if x["rating"] == 2)
        r = await rpc(at, "admin_customer_review_delete", p_review_id=bad)
        check("admin rəyi silir", r.status_code == 200, r.text[:200])
        r = await rpc(p2t, "customer_ratings", p_customer_ids=[cust])
        check("ortalama yenilənir (yalnız 5)",
              [(float(x["rating"]), x["reviews"]) for x in r.json()] == [(5.0, 1)], r.text[:200])
        r = await rpc(at, "admin_customer_review_delete", p_review_id=bad)
        check("təkrar silmək — 404", r.status_code == 404, r.text[:200])

    await db.close()
    print("\nUSTA → MÜŞTƏRİ RƏYİ: HAMISI KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
