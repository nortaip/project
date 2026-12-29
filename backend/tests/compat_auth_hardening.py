"""Auth sərtləşdirmə — təhlükəsizlik auditində tapılan zəifliklərin reqressiya testi.

1. OAuth "pre-hijack": hücumçu qurbanın e-poçtu ilə parol hesabı açır (e-poçt
   təsdiqsiz), qurban sonra Google ilə girir → hücumçunun parolu və
   sessiyaları ləğv olunmalıdır. Provayder e-poçtu təsdiqləməyibsə e-poçtla
   hesab bağlanmır.
2. Google ID token: icazəli client id siyahısı boşdursa token rədd olunur
   (`aud` yoxlaması heç vaxt ötürülmür); köhnə /api/v1/auth/google|apple → 410.
3. PUT /auth/v1/user ilə parol dəyişməsi: cari parol VƏ YA OTP təsdiqi (mobil
   axın) VƏ YA bərpa sessiyası (e-poçt keçidi) tələb olunur.
4. Admin master/superadmin hesabını bloklaya bilmir (yalnız superadmin).
5. Brute-force: IP-dən asılı olmayan identifikator sayğacı + naməlum
   istifadəçidə də Argon2 yoxlaması (vaxt bərabərliyi).
6. RPC: rol və is_active JWT-dən yox, bazadan oxunur.

İşə salma (təmiz baza + `alembic upgrade head` sonra):
    python tests/compat_auth_hardening.py
"""
from __future__ import annotations

import asyncio
import os
import re
import sys
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
os.environ.setdefault("RATE_LIMIT_AUTH", "100000/minute")
os.environ.setdefault("RATE_LIMIT_DEFAULT", "100000/minute")
os.environ.update({
    "SITE_URL": "https://ellit.az",
    "AUTH_REDIRECT_URLS": "https://ellit.az/reset-password",
    "API_EXTERNAL_URL": "http://t",
    "GOOGLE_OAUTH_CLIENT_ID": "web-client.apps.googleusercontent.com",
    "GOOGLE_OAUTH_CLIENT_SECRET": "test-secret",
})

import asyncpg  # noqa: E402
import httpx  # noqa: E402


def check(name: str, cond: bool, extra: str = "") -> None:
    mark = "✓" if cond else "✗ FAIL"
    print(f"  [{mark}] {name} {'' if cond else extra}")
    if not cond:
        raise SystemExit(f"TEST UĞURSUZ: {name}")


def frag(location: str) -> dict:
    return {k: v[0] for k, v in parse_qs(urlsplit(location).fragment).items()}


async def main() -> None:
    from app.api.v1 import auth as auth_core
    from app.core import oauth as oauth_core
    from app.core.config import settings
    from app.db.session import redis
    from app.main import app
    from app.services import mailer

    A = "/auth/v1"
    db = await asyncpg.connect(os.environ["DATABASE_URL"].replace("+asyncpg", ""))

    def client(ip: str = "10.0.0.1") -> httpx.AsyncClient:
        return httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app, client=(ip, 5000)), base_url="http://t")

    c = client()
    H = {"apikey": "ellit-public"}

    def bearer(tok: str) -> dict:
        return {**H, "Authorization": f"Bearer {tok}"}

    async def signup(email: str, password: str = "Parol#12345") -> dict:
        r = await c.post(f"{A}/signup", headers=H, json={
            "email": email, "password": password, "data": {"name": email[:6]}})
        assert r.status_code == 200, r.text
        return r.json()

    async def pw_login(cl: httpx.AsyncClient, email: str, password: str) -> httpx.Response:
        return await cl.post(f"{A}/token?grant_type=password", headers=H,
                             json={"email": email, "password": password})

    async def refresh(tok: str) -> httpx.Response:
        return await c.post(f"{A}/token?grant_type=refresh_token", headers=H,
                            json={"refresh_token": tok})

    # Google ID token yoxlaması şəbəkəsiz: token = açar
    google_users: dict[str, dict] = {}
    real_verify_google = oauth_core.verify_google_token

    def fake_verify_google(token, audiences=None):
        info = google_users[token]
        return {"provider": "google", "sub": info["sub"], "email": info["email"],
                "email_verified": info.get("verified", True), "name": "G",
                "avatar_url": None, "nonce": None}

    oauth_core.verify_google_token = fake_verify_google

    async def google_id_login(sub: str, email: str, verified: bool = True) -> httpx.Response:
        google_users[sub] = {"sub": sub, "email": email, "verified": verified}
        return await c.post(f"{A}/token?grant_type=id_token", headers=H,
                            json={"provider": "google", "id_token": sub})

    # ═════════════ 1. OAuth pre-hijack ═════════════
    print("\n── 1. OAuth pre-hijack ──")
    atk = await signup("qurban@gmail.com", "Hucumcu#123")
    atk_uid = atk["user"]["id"]
    r = await google_id_login("g-victim", "qurban@gmail.com")
    check("qurban Google ilə daxil oldu", r.status_code == 200, r.text[:200])
    check("eyni hesaba bağlandı (yeni hesab yox)", r.json()["user"]["id"] == atk_uid)
    row = await db.fetchrow("select password_hash, email_verified from users where id=$1::uuid",
                            atk_uid)
    check("hücumçunun parolu silindi (password_hash NULL)", row["password_hash"] is None,
          str(row["password_hash"])[:20])
    check("e-poçt təsdiqli sayıldı", row["email_verified"] is True)
    r = await pw_login(c, "qurban@gmail.com", "Hucumcu#123")
    check("hücumçu köhnə parolla girə bilmir", r.status_code == 400, r.text[:200])
    r = await refresh(atk["refresh_token"])
    check("hücumçunun sessiyası bağlandı", r.status_code == 400, r.text[:200])

    # Təsdiqli yerli hesab: Google bağlananda parol QALIR
    ok_acc = await signup("tesdiqli@gmail.com", "Oz#Parol123")
    await db.execute("update users set email_verified = true where id=$1::uuid",
                     ok_acc["user"]["id"])
    r = await google_id_login("g-ok", "tesdiqli@gmail.com")
    check("təsdiqli hesaba Google bağlandı", r.status_code == 200
          and r.json()["user"]["id"] == ok_acc["user"]["id"], r.text[:200])
    r = await pw_login(c, "tesdiqli@gmail.com", "Oz#Parol123")
    check("təsdiqli hesabın parolu saxlanır", r.status_code == 200, r.text[:200])
    r = await refresh(ok_acc["refresh_token"])
    check("təsdiqli hesabın sessiyası bağlanmır", r.status_code == 200, r.text[:200])

    # Provayder e-poçtu təsdiqləməyib → e-poçtla bağlama YOXDUR
    other = await signup("basqasi@test.az", "Basqa#12345")
    r = await google_id_login("g-unverified", "basqasi@test.az", verified=False)
    check("təsdiqsiz provayder e-poçtu mövcud hesaba bağlanmır",
          r.status_code == 200 and r.json()["user"]["id"] != other["user"]["id"], r.text[:200])
    n = await db.fetchval("select count(*) from oauth_identities where user_id=$1::uuid",
                          other["user"]["id"])
    check("qurban hesabında yad kimlik yoxdur", n == 0)
    r = await pw_login(c, "basqasi@test.az", "Basqa#12345")
    check("mövcud hesabın parolu toxunulmayıb", r.status_code == 200)

    # ═════════════ 2. Google aud ═════════════
    print("\n── 2. Google aud yoxlaması ──")
    from google.oauth2 import id_token as gid
    real_v = gid.verify_oauth2_token
    gid.verify_oauth2_token = lambda token, req, *a, **k: {
        "aud": "evil-app.apps.googleusercontent.com", "sub": "s", "email": "x@gmail.com",
        "email_verified": True}
    saved_ids = settings.GOOGLE_CLIENT_IDS
    try:
        settings.GOOGLE_CLIENT_IDS = ""
        for label, aud in (("audiences=None", None), ("audiences=[]", [])):
            try:
                real_verify_google("t", aud)
                ok = False
            except oauth_core.OAuthError:
                ok = True
            check(f"boş client id siyahısı ({label}) → token rədd", ok)
        settings.GOOGLE_CLIENT_IDS = "ellit-ios.apps.googleusercontent.com"
        try:
            real_verify_google("t")
            ok = False
        except oauth_core.OAuthError:
            ok = True
        check("başqa tətbiqin token-i (aud uyğunsuz) → rədd", ok)
        settings.GOOGLE_CLIENT_IDS = "evil-app.apps.googleusercontent.com"
        info = real_verify_google("t")
        check("uyğun aud → qəbul, email_verified qaytarılır",
              info["sub"] == "s" and info["email_verified"] is True, str(info))
    finally:
        settings.GOOGLE_CLIENT_IDS = saved_ids
        gid.verify_oauth2_token = real_v
    r = await c.post("/api/v1/auth/google", json={"id_token": "x"})
    check("köhnə /api/v1/auth/google → 410", r.status_code == 410, f"{r.status_code} {r.text[:100]}")
    r = await c.post("/api/v1/auth/apple", json={"identity_token": "x"})
    check("köhnə /api/v1/auth/apple → 410", r.status_code == 410, f"{r.status_code} {r.text[:100]}")

    # ═════════════ 3. PUT /user parol ═════════════
    print("\n── 3. PUT /auth/v1/user parol dəyişməsi ──")
    pu = await signup("parol@test.az", "Kohne#12345")
    tok = pu["access_token"]
    r = await c.put(f"{A}/user", headers=bearer(tok), json={"password": "Yeni#123456"})
    check("cari parolsuz / OTP-siz dəyişmə → rədd", r.status_code in (400, 401, 403)
          and r.json().get("error_code") == "reauthentication_needed", r.text[:200])
    r = await c.put(f"{A}/user", headers=bearer(tok), json={"password": "Kohne#12345"})
    check("eyni parol cəhdi parol oracle-u deyil (yenə reauthentication_needed)",
          r.json().get("error_code") == "reauthentication_needed", r.text[:200])
    r = await c.put(f"{A}/user", headers=bearer(tok),
                    json={"password": "Yeni#123456", "current_password": "sehv-parol"})
    check("yanlış current_password → rədd", r.status_code == 400
          and r.json().get("error_code") == "invalid_credentials", r.text[:200])
    r = await c.put(f"{A}/user", headers=bearer(tok),
                    json={"password": "Kohne#12345", "current_password": "Kohne#12345"})
    check("düzgün current_password + eyni parol → same_password",
          r.json().get("error_code") == "same_password", r.text[:200])
    r = await c.put(f"{A}/user", headers=bearer(tok),
                    json={"password": "Yeni#123456", "current_password": "Kohne#12345"})
    check("düzgün current_password → parol dəyişdi", r.status_code == 200, r.text[:200])
    check("yeni parolla giriş", (await pw_login(c, "parol@test.az", "Yeni#123456")).status_code == 200)

    # Mobil axın: request_password_change_otp → verify_password_change_otp → updateUser
    async def rpc(name: str, tok_: str, body: dict | None = None) -> httpx.Response:
        return await c.post(f"/rest/v1/rpc/{name}", headers=bearer(tok_), json=body or {})

    tok = (await pw_login(c, "parol@test.az", "Yeni#123456")).json()["access_token"]
    r = await rpc("request_password_change_otp", tok)
    check("mobil: OTP istəndi", r.status_code == 200 and r.json().get("ok") is True, r.text[:200])
    body = await db.fetchval(
        "select body from notifications where user_id=$1::uuid and type='password_otp'"
        " order by created_at desc limit 1", pu["user"]["id"])
    code = re.search(r"\b(\d{6})\b", body).group(1)
    r = await rpc("verify_password_change_otp", tok, {"p_otp": code})
    check("mobil: OTP təsdiqləndi", r.json().get("ok") is True, r.text[:200])
    r = await c.put(f"{A}/user", headers=bearer(tok), json={"password": "Yeni#123456"})
    check("mobil: OTP-dən sonra eyni parol → same_password (işarə yanmır)",
          r.json().get("error_code") == "same_password", r.text[:200])
    r = await c.put(f"{A}/user", headers=bearer(tok), json={"password": "Mobil#12345"})
    check("mobil: OTP təsdiqi ilə updateUser({password}) keçir", r.status_code == 200, r.text[:200])
    r = await c.put(f"{A}/user", headers=bearer(tok), json={"password": "Mobil#99999"})
    check("OTP işarəsi bir dəfəlikdir", r.json().get("error_code") == "reauthentication_needed",
          r.text[:200])

    # Bərpa (veb: resetPasswordForEmail → keçid → updateUser) — cari parolsuz
    sent: list[tuple] = []

    async def fake_send(to, subject, body, html=None):
        sent.append((to, subject, body, html))
        return True

    mailer.send_mail, mailer.mail_enabled = fake_send, (lambda: True)

    def last_link() -> str:
        return next(w for w in sent[-1][2].split() if w.startswith("http://t/auth/v1/verify"))

    r = await c.post(f"{A}/recover?redirect_to=https%3A%2F%2Fellit.az%2Freset-password",
                     headers=H, json={"email": "parol@test.az"})
    r = await c.get(last_link().replace("http://t", ""))
    f = frag(r.headers.get("location", ""))
    check("bərpa keçidi sessiya verdi", f.get("type") == "recovery" and f.get("access_token"))
    # supabase-js access token-in vaxtı çatanda refresh edir — bərpa işarəsi varisə keçməlidir
    rr = await refresh(f["refresh_token"])
    check("bərpa sessiyası refresh olundu", rr.status_code == 200, rr.text[:200])
    rtok = rr.json()["access_token"]
    r = await c.put(f"{A}/user", headers=bearer(rtok), json={"password": "Berpa#12345"})
    check("bərpa sessiyası ilə cari parolsuz updateUser keçir", r.status_code == 200, r.text[:200])
    check("bərpadan sonra yeni parolla giriş",
          (await pw_login(c, "parol@test.az", "Berpa#12345")).status_code == 200)
    r = await c.put(f"{A}/user", headers=bearer(rtok), json={"password": "Berpa#99999"})
    check("bərpa sessiyası bir dəfəlik parol dəyişir",
          r.json().get("error_code") == "reauthentication_needed", r.text[:200])
    # POST /verify (token_hash) bərpası
    await c.post(f"{A}/recover", headers=H, json={"email": "parol@test.az"})
    tk = parse_qs(urlsplit(last_link()).query)["token"][0]
    r = await c.post(f"{A}/verify", headers=H, json={"type": "recovery", "token_hash": tk})
    check("POST /verify bərpa sessiyası", r.status_code == 200, r.text[:200])
    r = await c.put(f"{A}/user", headers=bearer(r.json()["access_token"]),
                    json={"password": "Berpa#22222"})
    check("POST /verify bərpa sessiyası ilə updateUser keçir", r.status_code == 200, r.text[:200])
    # PKCE bərpa (keçid → ?code= → grant_type=pkce)
    import base64
    import hashlib
    import secrets
    verifier = base64.urlsafe_b64encode(secrets.token_bytes(40)).decode().rstrip("=")
    challenge = base64.urlsafe_b64encode(
        hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    await c.post(f"{A}/recover?redirect_to=https%3A%2F%2Fellit.az%2Freset-password", headers=H,
                 json={"email": "parol@test.az", "code_challenge": challenge,
                       "code_challenge_method": "s256"})
    r = await c.get(last_link().replace("http://t", ""))
    code_ = parse_qs(urlsplit(r.headers["location"]).query)["code"][0]
    r = await c.post(f"{A}/token?grant_type=pkce", headers=H,
                     json={"auth_code": code_, "code_verifier": verifier})
    check("PKCE bərpa kodu → sessiya", r.status_code == 200, r.text[:200])
    r = await c.put(f"{A}/user", headers=bearer(r.json()["access_token"]),
                    json={"password": "Berpa#33333"})
    check("PKCE bərpa sessiyası ilə updateUser keçir", r.status_code == 200, r.text[:200])
    # Adi (parolla) giriş sessiyası bərpa sayılmır
    tok = (await pw_login(c, "parol@test.az", "Berpa#33333")).json()["access_token"]
    r = await c.put(f"{A}/user", headers=bearer(tok), json={"password": "Berpa#44444"})
    check("adi sessiya bərpa imtiyazı almır", r.json().get("error_code") == "reauthentication_needed",
          r.text[:200])

    # Parolsuz (yalnız OAuth) hesab ilk parolunu qoya bilir
    r = await google_id_login("g-nopass", "parolsuz@gmail.com")
    r = await c.put(f"{A}/user", headers=bearer(r.json()["access_token"]),
                    json={"password": "Ilk#Parol123"})
    check("parolsuz OAuth hesabı ilk parolu qoyur", r.status_code == 200, r.text[:200])

    # ═════════════ 4. Admin → master/superadmin ═════════════
    print("\n── 4. Admin rol qoruması ──")
    roles = {}
    for name, role in (("adm", "admin"), ("mst", "master"), ("sup", "superadmin"),
                       ("sadə", "customer")):
        s = await signup(f"{name}@rol.az", "Rol#123456")
        # profiles.role yalnız customer|provider|admin ola bilər (CHECK) və
        # trigger onu users.role-a köçürür — ona görə users.role SONRA yazılır
        await db.execute("update profiles set role=$2 where id=$1::uuid", s["user"]["id"],
                         "customer" if role == "customer" else "admin")
        await db.execute("update users set role=$2 where id=$1::uuid", s["user"]["id"], role)
        lg = (await pw_login(c, f"{name}@rol.az", "Rol#123456")).json()
        roles[role] = {"id": s["user"]["id"], "h": {"Authorization": f"Bearer {lg['access_token']}"}}

    async def set_active(actor: str, target: str, active: bool) -> httpx.Response:
        return await c.post(f"/api/v1/admin/users/{roles[target]['id']}/active",
                            headers=roles[actor]["h"], json={"active": active})

    r = await set_active("admin", "master", False)
    check("admin master-i bloklaya bilmir → 403", r.status_code == 403, r.text[:200])
    r = await set_active("admin", "superadmin", False)
    check("admin superadmin-i bloklaya bilmir → 403", r.status_code == 403, r.text[:200])
    act = await db.fetchval("select is_active from users where id=$1::uuid", roles["master"]["id"])
    check("master aktiv qaldı", act is True)
    r = await set_active("admin", "customer", False)
    check("admin adi istifadəçini bloklayır", r.status_code == 200, r.text[:200])
    r = await set_active("admin", "customer", True)
    r = await set_active("superadmin", "master", False)
    check("superadmin master-i bloklayır", r.status_code == 200, r.text[:200])
    r = await set_active("superadmin", "master", True)
    check("superadmin master-i blokdan çıxarır", r.status_code == 200, r.text[:200])

    # ═════════════ 5. Brute-force ═════════════
    print("\n── 5. Brute-force (identifikator sayğacı) ──")
    await signup("hedef@test.az", "Hedef#12345")
    for i in range(auth_core._IDENT_LOCKOUT_LIMIT):
        async with client(f"10.9.{i // 200}.{i % 200 + 1}") as cl:   # hər cəhd başqa IP-dən
            await pw_login(cl, "hedef@test.az", f"sehv-{i}")
    async with client("10.250.0.1") as cl:
        r = await pw_login(cl, "hedef@test.az", "Hedef#12345")
    check("müxtəlif IP-lərdən 20 uğursuz cəhd → hesab kilidi (düzgün parol da)",
          r.status_code == 429 and "kilid" in r.json().get("msg", "").lower(), r.text[:200])
    async with client("10.250.0.2") as cl:
        r = await cl.post("/api/v1/auth/login", json={"email": "hedef@test.az",
                                                      "password": "Hedef#12345"})
    check("kilid /api/v1/auth/login-də də işləyir", r.status_code == 429, r.text[:200])

    calls = []
    real_vp = auth_core.verify_password

    def counting_vp(p, h):
        calls.append(h)
        return real_vp(p, h)

    auth_core.verify_password = counting_vp
    try:
        r = await pw_login(c, "hec-kim-yoxdur@test.az", "nese123")
        check("naməlum istifadəçi → eyni invalid_credentials", r.status_code == 400
              and r.json().get("error_code") == "invalid_credentials", r.text[:200])
        check("naməlum istifadəçidə də Argon2 yoxlaması işləyir (vaxt bərabərliyi)",
              len(calls) == 1 and calls[0].startswith("$argon2"), str(calls))
    finally:
        auth_core.verify_password = real_vp
    await redis.flushdb()

    # ═════════════ 6. RPC: rol / is_active bazadan ═════════════
    print("\n── 6. RPC rolu bazadan ──")
    dem = await signup("kecmis-admin@test.az", "Admin#12345")
    await db.execute("update users set role='admin' where id=$1::uuid", dem["user"]["id"])
    await db.execute("update profiles set role='admin' where id=$1::uuid", dem["user"]["id"])
    adm_tok = (await pw_login(c, "kecmis-admin@test.az", "Admin#12345")).json()["access_token"]
    await db.execute("update users set role='customer' where id=$1::uuid", dem["user"]["id"])
    await db.execute("update profiles set role='customer' where id=$1::uuid", dem["user"]["id"])
    r = await rpc("brigade_role", adm_tok, {
        "p_brigade_id": "00000000-0000-0000-0000-000000000001",
        "p_profile_id": roles["customer"]["id"]})
    check("rolu alınmış adminin köhnə tokeni admin hüququ vermir (403)",
          r.status_code == 403, f"{r.status_code} {r.text[:200]}")
    await db.execute("update users set is_active=false where id=$1::uuid", dem["user"]["id"])
    r = await rpc("brigade_role", adm_tok, {"p_brigade_id": "00000000-0000-0000-0000-000000000001"})
    check("bloklanmış istifadəçinin tokeni RPC çağıra bilmir (401)",
          r.status_code == 401, f"{r.status_code} {r.text[:200]}")
    r = await rpc("brigade_role", roles["customer"]["h"]["Authorization"][7:],
                  {"p_brigade_id": "00000000-0000-0000-0000-000000000001"})
    check("aktiv istifadəçi RPC-ni çağırır", r.status_code in (200, 204), r.text[:200])

    await c.aclose()
    await db.close()
    print("\nAUTH SƏRTLƏŞDİRMƏ TESTLƏRİ KEÇDİ ✓")


if __name__ == "__main__":
    asyncio.run(main())
    os._exit(0)
