"""Admin → İstifadəçilər: məlumatların redaktəsi (admin_update_user).

    python tests/compat_admin_user_edit.py
"""
from __future__ import annotations

import asyncio
import json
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

        async def login(body: dict) -> httpx.Response:
            return await c.post("/auth/v1/token?grant_type=password", headers=H,
                                json={**body, "password": "Parol#12345"})

        def A(tok: str) -> dict:
            return {**H, "Authorization": f"Bearer {tok}", "Prefer": "return=representation"}

        uid = await signup("kohne@istifadeci.az", "Köhnə Ad")
        other = await signup("diger@istifadeci.az", "Digər")
        adm = await signup("admin@istifadeci.az", "Admin")
        for u, role in ((adm, "admin"),):
            await db.execute("update profiles set role=$2 where id=$1::uuid", u, role)
            await db.execute("update users set role=$2 where id=$1::uuid", u, role)
        await db.execute("update profiles set balance=77, phone_number='+994551112233'"
                         " where id=$1::uuid", other)
        await db.execute("update users set phone='994551112233' where id=$1::uuid", other)
        await db.execute("update profiles set balance=50 where id=$1::uuid", uid)
        at = (await login({"email": "admin@istifadeci.az"})).json()["access_token"]
        ut = (await login({"email": "kohne@istifadeci.az"})).json()["access_token"]

        async def upd(data: dict, tok: str = at, target: str = uid) -> httpx.Response:
            return await c.post("/rest/v1/rpc/admin_update_user", headers=A(tok),
                                json={"p_user_id": target, "p_data": data})

        print("\n── 1. Bütün məlumatlar ──")
        r = await upd({"name": "Yeni Ad Soyad", "email": "Yeni@Istifadeci.az",
                       "phone": "050 123 45 67", "address": "Bakı, Nəsimi",
                       "birth_date": "1990-04-15", "company_name": "Yeni Servis",
                       "experience_years": 7, "specialties": ["cat-1", "Santexnik"]})
        check("admin bütün sahələri dəyişdi", r.status_code == 200 and r.json()["ok"], r.text)
        p = await db.fetchrow("select name, email, phone_number, address, birth_date::text as bd,"
                              " company_name, experience_years, specialties, balance"
                              " from profiles where id=$1::uuid", uid)
        u = await db.fetchrow("select email, phone from users where id=$1::uuid", uid)
        check("profil yeniləndi", (p["name"], p["email"], p["phone_number"], p["address"],
                                   p["bd"], p["company_name"], p["experience_years"],
                                   list(p["specialties"]))
              == ("Yeni Ad Soyad", "yeni@istifadeci.az", "+994501234567", "Bakı, Nəsimi",
                  "1990-04-15", "Yeni Servis", 7, ["cat-1", "Santexnik"]), str(dict(p)))
        check("giriş məlumatları (users) da yeniləndi",
              u["email"] == "yeni@istifadeci.az" and u["phone"] == "994501234567", str(dict(u)))
        check("balansa toxunulmadı", p["balance"] == 50, str(p["balance"]))
        r = await login({"email": "yeni@istifadeci.az"})
        check("yeni e-poçtla daxil olur", r.status_code == 200, r.text[:150])
        r = await login({"email": "kohne@istifadeci.az"})
        check("köhnə e-poçtla daxil olmur", r.status_code == 400, r.text[:150])
        r = await login({"phone": "+994501234567"})
        check("yeni telefonla daxil olur", r.status_code == 200, r.text[:150])
        au = await db.fetchval("select payload from audit_log where action='user_update'"
                               " and target_id=$1 order by created_at desc limit 1", uid)
        check("audit log: dəyişikliklər yazıldı",
              au is not None and json.loads(au)["email"] == "yeni@istifadeci.az", str(au))

        print("\n── 2. Qadağalar ──")
        r = await upd({"balance": 1000})
        check("balans dəyişdirilmir (400)",
              r.status_code == 400 and r.json()["message"] == "Balans buradan dəyişdirilmir"
              and await db.fetchval("select balance from profiles where id=$1::uuid", uid) == 50,
              r.text[:200])
        r = await upd({"bonus_balance": 5, "name": "X"})
        check("bonus balansı da dəyişdirilmir", r.status_code == 400, r.text[:200])
        r = await upd({"rating": 5})
        check("naməlum/hesablanan sahə (reytinq) rədd", r.status_code == 400, r.text[:200])
        r = await upd({"email": "diger@istifadeci.az"})
        check("başqasının e-poçtu → rədd",
              r.status_code == 400 and "başqa hesabda" in r.json()["message"], r.text[:200])
        r = await upd({"phone": "+994 55 111 22 33"})
        check("başqasının telefonu → rədd",
              r.status_code == 400 and "başqa hesabda" in r.json()["message"], r.text[:200])
        r = await upd({"phone": "12"})
        check("yanlış telefon → 400", r.status_code == 400, r.text[:200])
        r = await upd({"birth_date": "2999-01-01"})
        check("gələcək doğum tarixi → 400", r.status_code == 400, r.text[:200])
        r = await upd({"email": None, "phone": None})
        check("həm e-poçt, həm telefon silinə bilməz", r.status_code == 400, r.text[:200])
        r = await upd({"name": "Hack"}, tok=ut, target=other)
        check("adi istifadəçi başqasını dəyişə bilmir", r.status_code == 403, r.text[:200])
        r = await upd({"status": "blocked"}, target=adm)
        check("admin özünü bloklaya bilmir", r.status_code == 400, r.text[:200])

        print("\n── 3. Bloklama ──")
        ut = (await login({"email": "yeni@istifadeci.az"})).json()["access_token"]
        await db.execute("update profiles set is_online=true where id=$1::uuid", uid)
        r = await upd({"status": "blocked"})
        check("bloklandı", r.status_code == 200, r.text[:200])
        row = await db.fetchrow("select u.is_active, p.status, p.is_online from users u"
                                " join profiles p on p.id=u.id where u.id=$1::uuid", uid)
        check("users.is_active=false, status blocked, oflayn",
              (row["is_active"], row["status"], row["is_online"]) == (False, "blocked", False),
              str(dict(row)))
        r = await login({"email": "yeni@istifadeci.az"})
        check("bloklanan daxil ola bilmir", r.status_code == 400, r.text[:150])
        r = await c.get("/rest/v1/profiles?select=id&limit=1", headers=A(ut))
        check("bloklananın köhnə tokeni işləmir", r.status_code in (401, 403), r.text[:150])
        r = await upd({"status": "active"})
        r2 = await login({"email": "yeni@istifadeci.az"})
        check("blok açıldı → yenidən daxil olur",
              r.status_code == 200 and r2.status_code == 200, r2.text[:150])
    await db.close()
    print("\nİSTİFADƏÇİ REDAKTƏ TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
