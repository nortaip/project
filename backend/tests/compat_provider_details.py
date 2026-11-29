"""Ətraflı usta müraciəti (haqqında, telefon, alt sahələr, yeniləmə) və
yalnız oxuma insights giriş nöqtəsi.

    python tests/compat_provider_details.py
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

KEY = "test-insights-key-0123456789abcdef0123456789"


def check(name: str, cond: bool, extra: str = "") -> None:
    mark = "✓" if cond else "✗ FAIL"
    print(f"  [{mark}] {name} {'' if cond else extra}")
    if not cond:
        raise SystemExit(f"TEST UĞURSUZ: {name}")


async def main() -> None:
    from app.core.config import settings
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

        cat, sub = str(uuid.uuid4()), str(uuid.uuid4())
        await db.execute("insert into service_categories (id, label) values ($1::uuid, 'Məişət texnikası')", cat)
        await db.execute("insert into service_subcategories (id, category_id, label)"
                         " values ($1::uuid, $2::uuid, 'Kombi')", sub, cat)
        uid, ut = await signup("vusal@detal.az", "Vüsal Quliyev")      # Google kimi: telefonsuz
        adm, _ = await signup("admin@detal.az", "Admin")
        await db.execute("update profiles set role='admin' where id=$1::uuid", adm)
        await db.execute("update users set role='admin' where id=$1::uuid", adm)
        r = await c.post("/auth/v1/token?grant_type=password", headers=H,
                         json={"email": "admin@detal.az", "password": "Parol#12345"})
        at = r.json()["access_token"]

        print("\n── 1. Ətraflı müraciət ──")
        r = await c.post("/rest/v1/rpc/request_provider_role", headers=A(ut), json={
            "p_specialties": [cat], "p_about": "Rabitə mühəndisiyəm, tel 050 979 84 15",
            "p_phone": "050 979 84 15", "p_experience_years": 6})
        check("müraciət göndərildi", r.status_code == 200, r.text[:200])
        req = await db.fetchrow("select id, specialties, about, phone, experience_years"
                                " from provider_requests where user_id=$1::uuid", uid)
        check("haqqında, telefon (+994…), sahə, təcrübə yazıldı",
              list(req["specialties"]) == [cat] and req["phone"] == "+994509798415"
              and req["about"].startswith("Rabitə") and req["experience_years"] == 6, str(dict(req)))
        check("profildə telefon boş idi → müraciətdəki yazıldı",
              await db.fetchval("select phone_number from profiles where id=$1::uuid", uid)
              == "+994509798415")
        r = await c.post("/rest/v1/rpc/request_provider_role", headers=A(ut),
                         json={"p_specialties": [sub]})
        check("təkrar (köhnə klient) → əvvəlki kimi xəta", r.status_code == 400
              and "artıq aktiv müraciətiniz" in r.json()["message"], r.text[:200])
        r = await c.post("/rest/v1/rpc/request_provider_role", headers=A(ut), json={
            "p_specialties": [cat, sub], "p_about": "Kombi və rabitə işləri", "p_update": True})
        req2 = await db.fetchrow("select id, specialties, about, phone, experience_years"
                                 " from provider_requests where user_id=$1::uuid", uid)
        check("p_update: eyni müraciət yeniləndi (yeni sətir yox), verilməyənlər qaldı",
              r.status_code == 200 and req2["id"] == req["id"]
              and list(req2["specialties"]) == [cat, sub] and req2["about"] == "Kombi və rabitə işləri"
              and req2["phone"] == "+994509798415" and req2["experience_years"] == 6,
              str(dict(req2)))
        check("yeniləmə adminə ikinci bildiriş yaratmır",
              await db.fetchval("select count(*) from notifications where type='admin_request'"
                                " and kind='provider_request'") == 1)
        r = await c.post("/rest/v1/rpc/request_provider_role", headers=A(ut),
                         json={"p_phone": "12", "p_update": True})
        check("yanlış telefon rədd", r.status_code == 400, r.text[:200])

        print("\n── 2. Təsdiq: məlumatlar profilə keçir ──")
        r = await c.post("/rest/v1/rpc/admin_approve_provider_request", headers=A(at),
                         json={"p_request_id": str(req["id"])})
        check("admin təsdiqlədi", r.status_code in (200, 204), r.text[:200])
        p = await db.fetchrow("select role, about, specialties, experience_years, phone_number"
                              " from profiles where id=$1::uuid", uid)
        check("profil: usta, haqqında, sahə + alt sahə, təcrübə, telefon",
              p["role"] == "provider" and p["about"] == "Kombi və rabitə işləri"
              and list(p["specialties"]) == [cat, sub] and p["experience_years"] == 6
              and p["phone_number"] == "+994509798415", str(dict(p)))
        r = await c.post("/auth/v1/token?grant_type=password", headers=H,
                         json={"email": "vusal@detal.az", "password": "Parol#12345"})
        ut = r.json()["access_token"]
        r = await c.patch(f"/rest/v1/profiles?id=eq.{uid}", headers=A(ut),
                          json={"about": "İnternet xətləri, router, kombi quraşdırma"})
        check("usta öz 'haqqında' mətnini dəyişə bilir", r.status_code in (200, 204)
              and await db.fetchval("select about from profiles where id=$1::uuid", uid)
              == "İnternet xətləri, router, kombi quraşdırma", r.text[:200])
        r = await c.post("/rest/v1/rpc/admin_update_user", headers=A(at),
                         json={"p_user_id": uid, "p_data": {"about": "Admin düzəltdi"}})
        check("admin də dəyişə bilir", r.status_code == 200
              and await db.fetchval("select about from profiles where id=$1::uuid", uid)
              == "Admin düzəltdi", r.text[:200])

        print("\n── 3. Insights (yalnız oxuma) ──")
        conv = (await c.post("/rest/v1/rpc/open_support_conversation", headers=A(ut),
                             json={"p_category": "general"})).json()
        await c.post("/rest/v1/chat_messages", headers=A(ut), json={
            "conversation_id": conv, "sender_id": uid,
            "body": "Kombi bölməsi yoxdur, nömrəm 0509798415, mail v@x.az"})
        settings.INSIGHTS_API_KEY = ""
        r = await c.get("/api/v1/insights/feedback")
        check("açar təyin olunmayıb → giriş nöqtəsi yoxdur (404)", r.status_code == 404)
        settings.INSIGHTS_API_KEY = KEY
        r = await c.get("/api/v1/insights/feedback")
        check("açarsız → 401", r.status_code == 401, r.text[:100])
        r = await c.get("/api/v1/insights/feedback", headers={"X-Insights-Key": "yanlis"})
        check("yanlış açar → 401", r.status_code == 401)
        r = await c.get("/api/v1/insights/feedback?days=7", headers={"X-Insights-Key": KEY})
        check("düzgün açar → 200", r.status_code == 200, r.text[:200])
        d = r.json()
        msg = d["support"][0]["messages"][0] if d["support"] else {}
        check("dəstək mesajı oxunur, telefon və e-poçt gizlədilib",
              d["support"][0]["user"]["name"] == "Vüsal Quliyev" and msg.get("from") == "user"
              and "[telefon]" in msg["text"] and "[e-poçt]" in msg["text"]
              and "0509798415" not in str(d), str(d["support"])[:300])
        pr = d["provider_requests"][0]
        check("usta müraciəti sahə adları ilə (ID yox)",
              pr["fields"] == ["Məişət texnikası", "Məişət texnikası › Kombi"]
              and pr["status"] == "approved", str(pr))
        r = await c.post("/api/v1/insights/feedback", headers={"X-Insights-Key": KEY})
        check("yazmaq mümkün deyil (yalnız GET)", r.status_code == 405, str(r.status_code))
        r = await c.get("/api/v1/insights/feedback", headers=A(at))
        check("admin tokeni də açarı əvəz etmir", r.status_code == 401)
    await db.close()
    print("\nUSTA DETALLARI + INSIGHTS TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
