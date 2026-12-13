"""Avtomatik pul buraxma (cron): kartla ödənişli, amma escrow qeydi olmayan
təklif hər 5 dəqiqədə təkrar cəhd olunub jurnala xəbərdarlıq yazmasın —
adminlərə bir dəfə bildiriş getsin; adi (nağd) təkliflər əvvəlki kimi
buraxılsın.

    python tests/compat_cron_escrow_missing.py
"""
from __future__ import annotations

import asyncio
import logging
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


class _Grab(logging.Handler):
    def __init__(self) -> None:
        super().__init__(logging.WARNING)
        self.msgs: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.msgs.append(record.getMessage())


async def main() -> None:
    from app.main import app
    from app.services import cron

    db = await asyncpg.connect(os.environ["DATABASE_URL"].replace("+asyncpg", ""))
    H = {"apikey": "ellit-public"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                 base_url="http://t") as c:
        async def signup(email: str, role: str = "customer") -> str:
            r = await c.post("/auth/v1/signup", headers=H, json={
                "email": email, "password": "Parol#12345", "data": {"name": email}})
            assert r.status_code == 200, r.text
            uid = r.json()["user"]["id"]
            if role != "customer":
                await db.execute("update profiles set role=$2 where id=$1::uuid", uid, role)
                await db.execute("update users set role=$2 where id=$1::uuid", uid, role)
            return uid

        adm = await signup("admin@cron.az", "admin")
        cust = await signup("musteri@cron.az")
        prov = await signup("usta@cron.az", "provider")

    async def job(title: str, method: str) -> str:
        opp = await db.fetchval(
            "insert into opportunities (title, date, created_by, status, completed_at)"
            " values ($1, current_date - 3, $2::uuid, 'completed', now() - interval '2 days')"
            " returning id::text", title, cust)
        offer = await db.fetchval(
            "insert into opportunities_offers (opportunity_id, provider_id, offer_amount,"
            " status, payment_method) values ($1::uuid, $2::uuid, 50, 'accepted', $3)"
            " returning id::text", opp, prov, method)
        await db.execute("update opportunities set accepted_offer_id=$2::uuid where id=$1::uuid",
                         opp, offer)
        return offer

    card_offer = await job("Kombi təmiri", "card")      # escrow_lock yoxdur
    cash_offer = await job("Kran dəyişmə", "cash")

    grab = _Grab()
    logging.getLogger("cron").addHandler(grab)

    print("\n── 1. İlk dövrə ──")
    await cron.auto_release_completed_escrow()
    st = await db.fetchval("select status from opportunities_offers where id=$1::uuid", cash_offer)
    check("nağd təklif əvvəlki kimi buraxıldı", st == "completed", str(st))
    st = await db.fetchval("select status from opportunities_offers where id=$1::uuid", card_offer)
    check("escrow-suz kart təklifinə toxunulmadı", st == "accepted", str(st))
    n = await db.fetch("select title, body, link from notifications where user_id=$1::uuid"
                       " and type='admin_request' and kind='escrow_missing'"
                       " and related_id=$2", adm, card_offer)
    check("adminə bildiriş getdi (sifarişin adı və məbləği ilə)",
          len(n) == 1 and "Kombi təmiri" in n[0]["body"] and "50" in n[0]["body"]
          and n[0]["link"] == "/Administrator/opportunities", str([dict(x) for x in n]))

    print("\n── 2. Növbəti dövrələr (hər 5 dəq) ──")
    grab.msgs.clear()
    for _ in range(3):
        await cron.auto_release_completed_escrow()
    n = await db.fetchval("select count(*) from notifications where user_id=$1::uuid"
                          " and kind='escrow_missing'", adm)
    check("bildiriş təkrarlanmır", n == 1, str(n))
    check("jurnala təkrar xəbərdarlıq yazılmır", grab.msgs == [], str(grab.msgs))

    await db.close()
    print("\nESCROW-SUZ TƏKLİF: CRON SƏS-KÜYÜ YOXDUR ✓")


if __name__ == "__main__":
    asyncio.run(main())
