"""Alt kateqoriyalar (xidmət növləri): usta konkret növ seçəndə yalnız o
növlərin sifarişi gəlir; "Hamısı" (yalnız kateqoriya) — hamısı; müştəri
alt növ seçərkən hər növdə neçə usta olduğunu görür (db/subcategory_matching.sql).

    python tests/compat_subcategories.py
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

        cat = await db.fetchval(
            "insert into service_categories (label) values ('Santexnika') returning id::text")
        other = await db.fetchval(
            "insert into service_categories (label) values ('Elektrik') returning id::text")
        sa, sb, sc = [await db.fetchval(
            "insert into service_subcategories (category_id, label) values ($1::uuid, $2)"
            " returning id::text", cat, lbl) for lbl in ("Kran", "Unitaz", "Kombi")]

        cust, ct = await signup("c@sub.az", "Müştəri")
        provs = {}
        for key, specs, online in (
            ("all", [cat], True),             # kateqoriya — "Hamısı"
            ("onlyA", [cat, sa], True),       # yalnız Kran
            ("onlyB", [sb], False),           # yalnız Unitaz (əsas kateqoriyasız, oflayn)
            ("legacy", ["Santexnika"], True), # köhnə veb: kateqoriya adı
            ("none", [], True),               # ixtisas seçməyib
            ("other", [other], True),         # başqa kateqoriya
        ):
            uid, _ = await signup(f"{key}@sub.az", key)
            await db.execute("update profiles set role='provider', specialties=$2::text[],"
                             " is_online=$3 where id=$1::uuid", uid, specs, online)
            await db.execute("update users set role='provider' where id=$1::uuid", uid)
            provs[key] = uid

        print("\n── 1. Alt növlər üzrə usta sayı (müştəri ekranı) ──")
        r = await c.post("/rest/v1/rpc/subcategory_provider_counts", headers=H,
                         json={"p_category_id": cat})
        check("giriş etmədən də oxunur", r.status_code == 200, r.text[:200])
        counts = {x["subcategory_id"]: (x["providers"], x["online"]) for x in r.json()}
        check("Kran: Hamısı + yalnız-Kran + köhnə = 3 usta (3 onlayn)",
              counts.get(sa) == (3, 3), str(counts))
        check("Unitaz: Hamısı + yalnız-Unitaz + köhnə = 3 usta (2 onlayn)",
              counts.get(sb) == (3, 2), str(counts))
        check("Kombi: yalnız-Kran ustası sayılmır (2 usta)", counts.get(sc) == (2, 2), str(counts))
        check("ixtisas seçməmiş və başqa kateqoriyanın ustası sayılmır",
              all(v[0] <= 3 for v in counts.values()))
        r = await c.post("/rest/v1/rpc/subcategory_provider_counts", headers=A(ct),
                         json={"p_category_id": other})
        check("alt növü olmayan kateqoriya → boş siyahı", r.status_code == 200 and r.json() == [],
              r.text[:200])

        print("\n── 1b. Hazırda aktiv ustalar (alt xidmət ekranı) ──")
        prov_ids = {v: k for k, v in provs.items()}
        await db.execute("insert into provider_reviews (provider_id, rating) values ($1::uuid, 5),"
                         " ($1::uuid, 4)", provs["all"])
        r = await c.post("/rest/v1/rpc/category_active_providers", headers=H,
                         json={"p_category_id": cat})
        check("giriş etmədən oxunur", r.status_code == 200, r.text[:200])
        act = {prov_ids[x["id"]]: x for x in r.json()}
        check("yalnız onlayn və bu kateqoriyada işləyənlər (oflayn yalnız-Unitaz, "
              "ixtisassız və başqa kateqoriya yox)", set(act) == {"all", "onlyA", "legacy"},
              str(set(act)))
        check("reytinqli usta birinci, orta 4.5 (2 rəy)", r.json()[0]["id"] == provs["all"]
              and act["all"]["rating"] == 4.5 and act["all"]["reviews"] == 2, str(r.json()[0]))
        check("hansı növləri gördüyü: Hamısı → 3 növ, yalnız-Kran → 1",
              set(act["all"]["subcategory_ids"]) == {sa, sb, sc}
              and act["onlyA"]["subcategory_ids"] == [sa], str(act["onlyA"]))
        check("açıq sahələrdən başqa heç nə qaytarılmır (telefon, e-poçt, balans yox)",
              set(r.json()[0]) == {"id", "name", "avatar_url", "rating", "reviews",
                                   "subcategory_ids"})

        async def notified(sub: str | None) -> set[str]:
            body = {"title": "Test", "date": "2099-01-01", "created_by": cust,
                    "status": "pending", "category_id": cat}
            if sub:
                body["subcategory_id"] = sub
            r = await c.post("/rest/v1/opportunities", headers=A(ct), json=body)
            assert r.status_code in (200, 201), r.text
            opp = (r.json()[0] if isinstance(r.json(), list) else r.json())["id"]
            rows = await db.fetch("select user_id::text from notifications"
                                  " where type='new_opportunity' and related_id=$1", opp)
            inv = {v: k for k, v in provs.items()}
            return {inv[r["user_id"]] for r in rows if r["user_id"] in inv}

        print("\n── 2. Yeni sifariş bildirişi alt növə görə ──")
        got = await notified(sc)
        check("Kombi sifarişi: Hamısı + köhnə + ixtisassız; yalnız-Kran ALMIR",
              got == {"all", "legacy", "none"}, str(got))
        got = await notified(sa)
        check("Kran sifarişi: yalnız-Kran ustası da alır",
              got == {"all", "onlyA", "legacy", "none"}, str(got))
        await db.execute("update profiles set is_online=true where id=$1::uuid", provs["onlyB"])
        got = await notified(sb)
        check("Unitaz sifarişi: yalnız-Unitaz (əsas kateqoriyasız) ustası alır, yalnız-Kran yox",
              got == {"all", "onlyB", "legacy", "none"}, str(got))
        got = await notified(None)
        check("alt növsüz sifariş: kateqoriyada işləyən hamı alır",
              got == {"all", "onlyA", "onlyB", "legacy", "none"}, str(got))
    await db.close()
    print("\nALT KATEQORİYA TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
