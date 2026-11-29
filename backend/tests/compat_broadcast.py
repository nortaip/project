"""Toplu mesaj: alıcı seçimi, push bildiriş, WhatsApp botu (saxta), idarəetmə.

    python tests/compat_broadcast.py
"""
from __future__ import annotations

import asyncio
import json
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


class FakeBot:
    """WhatsApp botunun API-si: /api/status, /api/settings, /api/bulk, /api/jobs/…"""

    def __init__(self) -> None:
        self.jobs: dict[str, dict] = {}
        self.calls: list[tuple[str, str, dict | None]] = []

    def handler(self, req: httpx.Request) -> httpx.Response:
        body = json.loads(req.content) if req.content else None
        path = req.url.path
        self.calls.append((req.method, path, body))
        if req.headers.get("authorization") != "Bearer wa_test":
            return httpx.Response(401, json={"ok": False, "error": "token"})
        if path == "/api/status":
            return httpx.Response(200, json={"ok": True, "status": "connected"})
        if path == "/api/settings":
            return httpx.Response(200, json={"ok": True, "settings": {
                "humanize": {"enabled": True, "dailyCap": 150}}})
        if path == "/api/bulk":
            jid = f"job{len(self.jobs) + 1}"
            n = len(body["recipients"])
            self.jobs[jid] = {"id": jid, "status": "queued", "name": body.get("name"),
                              "stats": {"total": n, "sent": 0, "failed": 0, "pending": n}}
            return httpx.Response(201, json={"ok": True, "job": self.jobs[jid]})
        if path.startswith("/api/jobs/"):
            parts = path.split("/")
            job = self.jobs.get(parts[3])
            if job is None:
                return httpx.Response(404, json={"ok": False, "error": "job not found"})
            if len(parts) == 5:
                job["status"] = {"pause": "paused", "resume": "queued",
                                 "cancel": "cancelled"}[parts[4]]
            return httpx.Response(200, json={"ok": True, "job": job})
        if path == "/api/send":
            return httpx.Response(200, json={"ok": True, "results": [{"status": "sent"}]})
        return httpx.Response(404, json={"ok": False})


async def main() -> None:
    from app.core.config import settings
    from app.main import app
    from app.services import broadcast as bc
    from app.services import whatsapp

    bot = FakeBot()
    whatsapp._transport = httpx.MockTransport(bot.handler)
    settings.WHATSAPP_API_URL = "http://bot.test"
    settings.WHATSAPP_TOKEN = "wa_test"
    bc.PUSH_CHUNK = 1
    bc.PUSH_PAUSE = 0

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
            return {**H, "Authorization": f"Bearer {tok}"}

        async def rpc(tok: str, name: str, **args):
            return await c.post(f"/rest/v1/rpc/{name}", headers=A(tok), json=args)

        cat = str(uuid.uuid4())
        await db.execute("insert into service_categories (id, label) values ($1::uuid, 'Kombi')", cat)
        aysel, at_ = await signup("aysel@bc.az", "Aysel Məmmədova")
        bəhruz, _ = await signup("behruz@bc.az", "Bəhruz")
        usta, _ = await signup("usta@bc.az", "Elyar Quluyev")
        blok, _ = await signup("blok@bc.az", "Bloklanmış")
        robot, _ = await signup("bot_provider_1@ellit.bot", "Bot usta")
        adm, _ = await signup("admin@bc.az", "Admin Adminov")
        await db.execute("update profiles set phone_number='+994501234567' where id=$1::uuid", aysel)
        await db.execute("insert into user_devices (user_id, platform, fcm_token)"
                         " values ($1::uuid, 'android', 'tok-aysel')", aysel)
        await db.execute("insert into user_settings (user_id, notifications_enabled)"
                         " values ($1::uuid, false)", bəhruz)
        await db.execute("update profiles set role='provider', specialties=array[$2::text],"
                         " phone_number='0557654321' where id=$1::uuid", usta, cat)
        await db.execute("update users set is_active=false where id=$1::uuid", blok)
        await db.execute("update profiles set role='admin' where id=$1::uuid", adm)
        await db.execute("update users set role='admin' where id=$1::uuid", adm)
        await db.execute("update profiles set phone_number='0509990011' where id=$1::uuid", adm)
        r = await c.post("/auth/v1/token?grant_type=password", headers=H,
                         json={"email": "admin@bc.az", "password": "Parol#12345"})
        tok = r.json()["access_token"]

        print("\n── 1. İcazə və önizləmə ──")
        r = await rpc(at_, "admin_broadcast_preview", p_channels=["push"])
        check("adi istifadəçi → 403", r.status_code == 403, r.text[:120])
        r = await rpc(tok, "admin_broadcast_preview", p_channels=["push"],
                      p_audience={"role": "all"})
        p = r.json()
        check("hamısı: 3 nəfər (bloklanmış, bot, admin sayılmır)", r.status_code == 200
              and p["users"] == 3, r.text[:300])
        check("push: bildirişi söndürən çıxır (2), cihazı olan 1",
              p["push"]["recipients"] == 2 and p["push"]["with_device"] == 1
              and p["push"]["notifications_off"] == 1, str(p["push"]))
        r = await rpc(tok, "admin_broadcast_preview", p_channels=["push"],
                      p_audience={"role": "provider", "categories": [cat]})
        check("usta + Kombi sahəsi: 1 nəfər", r.json()["users"] == 1, r.text[:200])
        r = await rpc(tok, "admin_broadcast_preview", p_channels=["whatsapp"],
                      p_audience={"role": "all"}, p_phones="0501112233, 12\n0501112233")
        w = r.json()
        check("WhatsApp: 2 istifadəçi nömrəsi + 1 əl ilə (təkrar və yanlış çıxır)",
              w["whatsapp"]["recipients"] == 3 and w["whatsapp"]["manual"] == 1
              and w["whatsapp"]["manual_invalid"] == 1, str(w["whatsapp"]))
        check("botun vəziyyəti və gündəlik limiti görünür",
              w["bot"] == {"enabled": True, "status": "connected", "daily_cap": 150}, str(w.get("bot")))

        print("\n── 2. Yoxlamalar ──")
        r = await rpc(tok, "admin_broadcast_send", p_title="", p_body="x y", p_channels=["push"])
        check("boş başlıq → xəta", r.status_code == 400 and "Başlıq" in r.json()["message"])
        r = await rpc(tok, "admin_broadcast_send", p_title="T", p_body="Mətn", p_channels=[])
        check("kanalsız → xəta", r.status_code == 400 and "kanal" in r.json()["message"])
        r = await rpc(tok, "admin_broadcast_send", p_title="T", p_body="Mətn",
                      p_channels=["push"], p_phones="0501112233")
        check("əl ilə nömrə + yalnız push → xəta", r.status_code == 400
              and "WhatsApp" in r.json()["message"], r.text[:200])
        r = await rpc(tok, "admin_broadcast_send", p_title="T", p_body="Mətn",
                      p_channels=["push"], p_audience={"role": "provider", "categories": [str(uuid.uuid4())]})
        check("alıcı yoxdursa → xəta", r.status_code == 400 and "alıcı yoxdur" in r.json()["message"])

        print("\n── 3. Push + WhatsApp ──")
        r = await rpc(tok, "admin_broadcast_send", p_title="Endirim", p_channels=["push", "whatsapp"],
                      p_body="Salam {{name}}, bu həftə kombi təmiri 20% endirimlə!",
                      p_audience={"role": "all"}, p_phones="0501112233", p_link="https://ellit.az")
        check("göndəriş başladı", r.status_code == 200, r.text[:300])
        b1 = r.json()
        check("say: push 2, WhatsApp 3, 1 bot işi", b1["push"]["total"] == 2
              and b1["whatsapp"]["total"] == 3 and b1["whatsapp"]["jobs"] == 1, str(b1))
        bulk = [x for x in bot.calls if x[1] == "/api/bulk"][-1][2]
        check("bota alıcılar adla və mətn başlıq + link ilə getdi",
              {x["to"] for x in bulk["recipients"]} == {"994501234567", "994557654321", "994501112233"}
              and {"to": "994501234567", "data": {"name": "Aysel"}} in bulk["recipients"]
              and bulk["text"].startswith("*Endirim*\nSalam {{name}}") and "https://ellit.az" in bulk["text"],
              json.dumps(bulk, ensure_ascii=False)[:400])
        for _ in range(100):
            done = await db.fetchval("select push_done from broadcasts where id=$1::uuid", b1["id"])
            if done == 2:
                break
            await asyncio.sleep(0.05)
        rows = await db.fetch("select user_id::text, body, link, type from notifications"
                              " where related_id=$1 order by body", b1["id"])
        check("bildiriş 2 nəfərə, ad ilə, linklə (söndürən, bloklanmış, admin yox)",
              {x["user_id"] for x in rows} == {aysel, usta}
              and any(x["body"] == "Salam Aysel, bu həftə kombi təmiri 20% endirimlə!" for x in rows)
              and all(x["link"] == "https://ellit.az" and x["type"] == "broadcast" for x in rows),
              str([dict(x) for x in rows]))
        r = await rpc(tok, "admin_broadcast_list")
        b = r.json()[0]
        check("push bitib, WhatsApp hələ növbədə → göndərilir", b["status"] == "sending"
              and b["push"]["done"] == 2 and b["whatsapp"]["status"] == "queued", str(b))
        bot.jobs["job1"].update(status="done", stats={"total": 3, "sent": 2, "failed": 1, "pending": 0})
        r = await rpc(tok, "admin_broadcast_list")
        b = r.json()[0]
        check("bot işi bitəndə: göndərildi 2, alınmadı 1, status done", b["status"] == "done"
              and b["whatsapp"]["sent"] == 2 and b["whatsapp"]["failed"] == 1
              and b["finished_at"] and b["created_by_name"] == "Admin Adminov", str(b))
        r = await rpc(tok, "admin_broadcast_control", p_id=b1["id"], p_action="cancel")
        check("bitmiş göndərişi ləğv etmək olmur", r.status_code == 400
              and "artıq bitib" in r.json()["message"])

        print("\n── 4. İdarəetmə ──")
        r = await rpc(tok, "admin_broadcast_send", p_title="Yalnız WA", p_body="Salam!",
                      p_channels=["whatsapp"], p_audience={"none": True}, p_phones="0501112233\n0702223344")
        b2 = r.json()
        check("yalnız əl ilə nömrələrə WhatsApp", r.status_code == 200
              and b2["whatsapp"]["total"] == 2 and b2["push"]["total"] == 0, r.text[:300])
        r = await rpc(tok, "admin_broadcast_control", p_id=b2["id"], p_action="pause")
        check("dayandır → bot işi paused", r.status_code == 200
              and r.json()["whatsapp"]["status"] == "paused", r.text[:300])
        r = await rpc(tok, "admin_broadcast_control", p_id=b2["id"], p_action="resume")
        check("davam → yenidən növbədə", r.json()["whatsapp"]["status"] == "queued", r.text[:300])
        r = await rpc(tok, "admin_broadcast_control", p_id=b2["id"], p_action="cancel")
        check("ləğv → göndəriş və bot işi ləğv", r.json()["status"] == "cancelled"
              and r.json()["whatsapp"]["status"] == "cancelled", r.text[:300])

        # Yarımçıq qalan push (server yenidən başladı): "Davam et" qalanlara göndərir
        await db.execute("delete from notifications where related_id=$1 and user_id=$2::uuid",
                         b1["id"], usta)
        await db.execute("update broadcasts set status='sending', push_done=1, finished_at=null,"
                         " created_at=now()-interval '1 hour' where id=$1::uuid", b1["id"])
        await db.execute("update notifications set created_at=now()-interval '1 hour'"
                         " where related_id=$1", b1["id"])
        r = await rpc(tok, "admin_broadcast_list")
        check("yarımçıq push görünür (stalled)", r.json()[1]["push"]["stalled"] is True, str(r.json()[1]))
        r = await rpc(tok, "admin_broadcast_control", p_id=b1["id"], p_action="resume")
        for _ in range(100):
            done = await db.fetchval("select push_done from broadcasts where id=$1::uuid", b1["id"])
            if done == 2:
                break
            await asyncio.sleep(0.05)
        n = await db.fetchval("select count(*) from notifications where related_id=$1", b1["id"])
        check("davam et: yalnız almayana göndərildi (təkrar yox)", n == 2 and done == 2, f"{n} {done}")

        print("\n── 5. Özünə test ──")
        r = await rpc(tok, "admin_broadcast_test", p_title="Test", p_body="Salam {{name}}!",
                      p_channels=["push", "whatsapp"])
        check("test adminin özünə: push + WhatsApp", r.status_code == 200
              and r.json() == {"push": "sent", "whatsapp": "sent"}, r.text[:200])
        check("test bildirişi adminə ad ilə", await db.fetchval(
            "select body from notifications where user_id=$1::uuid and kind='broadcast_test'", adm)
            == "Salam Admin!")
        check("audit loga yazıldı", await db.fetchval(
            "select count(*) from audit_log where action like 'broadcast_%'") >= 5)
        check("cədvələ klient birbaşa çata bilmir",
              (await c.get("/rest/v1/broadcasts?select=id", headers=A(tok))).status_code != 200)
    whatsapp._transport = None
    await db.close()
    print("\nTOPLU MESAJ TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
