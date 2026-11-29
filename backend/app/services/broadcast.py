"""Toplu mesaj — admin seçdiyi istifadəçilərə push bildiriş və/və ya WhatsApp.

Kanallar:
  push      — hər alıcıya `notifications` sətri (tətbiqdəki Bildirişlər siyahısı)
              + FCM push (worker-in push növbəsi, db/notify_triggers.sql).
              Sətirlər hissə-hissə yazılır ki, push növbəsi dolmasın.
  whatsapp  — öz WhatsApp botumuzun toplu göndərişi (POST /api/bulk). Bot
              mesajları insan ritmi ilə, saatlıq/gündəlik limitə uyğun göndərir
              (standart 150/gün) — böyük siyahı günlərlə çəkə bilər.

Alıcılar (audience):
  role        all | customer | provider
  categories  [kateqoriya / alt kateqoriya id] — usta: sahələrində var;
              müştəri: bu kateqoriyada sifariş verib
  activity    any | active_7 | active_30 | inactive_30
Həmişə çıxarılır: bloklanmış hesablar, botlar, adminlər. Push yalnız
bildirişləri söndürməyənlərə gedir. WhatsApp-a əlavə olaraq əl ilə nömrə
siyahısı da vermək olar.

Mətndə {{name}} — alıcının adı (WhatsApp-da botun şablonu, push-da burada).
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import uuid
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import SessionLocal
from app.services import whatsapp

log = logging.getLogger("ellit.broadcast")

TITLE_MAX = 120
BODY_MAX = 1000
LINK_MAX = 300
WA_JOB_MAX = 5000          # botun bir işdə qəbul etdiyi alıcı sayı
PUSH_CHUNK = 200           # bir dəfəyə yazılan bildiriş sətri
PUSH_PAUSE = 5.0           # hissələr arası fasilə, san (push növbəsi dolmasın)
PUSH_STALL_SECONDS = 120   # bu qədər irəliləyiş yoxdursa göndəriş yarımçıq sayılır
CHANNELS = ("push", "whatsapp")
ROLES = ("all", "customer", "provider")
ACTIVITY = ("any", "active_7", "active_30", "inactive_30")
ADMIN_ROLES = ("admin", "master", "superadmin")
BOT_EMAIL = "bot_provider_%@ellit.bot"
WA_DONE = {"done", "cancelled"}

_tasks: set[asyncio.Task] = set()


class BroadcastError(Exception):
    """Adminə göstərilən xəta (Azərbaycanca)."""


# ── Giriş məlumatının yoxlanması ────────────────────────────────────
def parse_channels(raw: Any) -> list[str]:
    items = raw if isinstance(raw, list) else [raw] if raw else []
    out = [c for c in CHANNELS if c in {str(x).strip().lower() for x in items}]
    if not out:
        raise BroadcastError("Ən azı bir kanal seçin: push bildiriş və ya WhatsApp")
    return out


def parse_audience(raw: Any) -> dict:
    if isinstance(raw, str):
        try:
            raw = json.loads(raw) if raw.strip() else {}
        except ValueError:
            raw = {}
    a = raw if isinstance(raw, dict) else {}
    role = str(a.get("role") or "all").lower()
    activity = str(a.get("activity") or "any").lower()
    cats: list[str] = []
    for c in a.get("categories") or []:
        try:
            cats.append(str(uuid.UUID(str(c))))
        except ValueError:
            continue
    return {
        "role": role if role in ROLES else "all",
        "categories": sorted(set(cats))[:50],
        "activity": activity if activity in ACTIVITY else "any",
        "none": bool(a.get("none")),   # yalnız əl ilə nömrələr (istifadəçi seçilmir)
    }


def parse_phones(raw: Any) -> tuple[list[str], int]:
    """Əl ilə yazılmış nömrələr → (botun formatında unikal nömrələr, yanlışların sayı)."""
    if isinstance(raw, list):
        parts = [str(x) for x in raw]
    else:
        parts = re.split(r"[\n,;]+", str(raw or ""))
    out: list[str] = []
    bad = 0
    for p in parts:
        if not p.strip():
            continue
        n = whatsapp.normalize_phone(p)
        if n is None:
            bad += 1
        elif n not in out:
            out.append(n)
    if len(out) > WA_JOB_MAX * 4:
        raise BroadcastError(f"Əl ilə ən çox {WA_JOB_MAX * 4} nömrə vermək olar")
    return out, bad


def check_text(title: Any, body: Any, link: Any) -> tuple[str, str, str | None]:
    t, b = str(title or "").strip(), str(body or "").strip()
    lnk = str(link or "").strip() or None
    if not t:
        raise BroadcastError("Başlıq boş ola bilməz")
    if len(t) > TITLE_MAX:
        raise BroadcastError(f"Başlıq ən çox {TITLE_MAX} simvol ola bilər")
    if len(b) < 2:
        raise BroadcastError("Mesaj mətni boş ola bilməz")
    if len(b) > BODY_MAX:
        raise BroadcastError(f"Mesaj ən çox {BODY_MAX} simvol ola bilər")
    if lnk and (len(lnk) > LINK_MAX or not re.match(r"^(https?://|/)", lnk)):
        raise BroadcastError("Link https:// ilə və ya / ilə başlamalıdır")
    return t, b, lnk


def personalize(body: str, name: str | None) -> str:
    """{{name}} → alıcının adı (yoxdursa boş; "Salam , " kimi qalıqlar düzəlir)."""
    first = (name or "").strip().split(" ")[0] if name else ""
    out = re.sub(r"\{\{\s*name\s*\}\}", first, body)
    out = re.sub(r"[ \t]+([,!.?])", r"\1", out)
    return re.sub(r"[ \t]{2,}", " ", out).strip()


# ── Alıcılar ────────────────────────────────────────────────────────
def _where(aud: dict) -> tuple[str, dict]:
    conds = [
        "u.is_active",
        "lower(coalesce(p.role, 'customer')) not in ('admin', 'master', 'superadmin')",
        "not coalesce(p.is_bot, false)",
        "coalesce(p.email, '') not like :bot",
    ]
    params: dict[str, Any] = {"bot": BOT_EMAIL}
    if aud["role"] == "provider":
        conds.append("lower(coalesce(p.role, '')) = 'provider'")
    elif aud["role"] == "customer":
        conds.append("lower(coalesce(p.role, 'customer')) = 'customer'")
    if aud["categories"]:
        conds.append(
            "((lower(coalesce(p.role, '')) = 'provider'"
            "   and coalesce(p.specialties, '{}') && cast(:cats as text[]))"
            " or (lower(coalesce(p.role, 'customer')) = 'customer' and exists ("
            "   select 1 from opportunities o where o.created_by = p.id"
            "     and (o.category_id::text = any(cast(:cats as text[]))"
            "          or o.subcategory_id::text = any(cast(:cats as text[]))))))")
        params["cats"] = aud["categories"]
    if aud["activity"] == "active_7":
        conds.append("p.last_seen_at >= now() - interval '7 days'")
    elif aud["activity"] == "active_30":
        conds.append("p.last_seen_at >= now() - interval '30 days'")
    elif aud["activity"] == "inactive_30":
        conds.append("coalesce(p.last_seen_at, p.created_at) < now() - interval '30 days'")
    return " and ".join(conds), params


async def recipients(db: AsyncSession, aud: dict) -> list:
    if aud.get("none"):
        return []
    where, params = _where(aud)
    return (await db.execute(text(
        "select p.id, p.name,"
        "       coalesce(nullif(p.phone_number, ''), u.phone) as phone,"
        "       coalesce(s.notifications_enabled, true) as notif_on,"
        "       exists(select 1 from user_devices d where d.user_id = p.id) as has_device"
        "  from profiles p"
        "  join users u on u.id = p.id"
        "  left join user_settings s on s.user_id = p.id"
        f" where {where}"
        " order by p.created_at"), params)).all()


def _wa_list(rows: list, phones: list[str]) -> list[dict]:
    """WhatsApp alıcıları: istifadəçilərin nömrələri + əl ilə nömrələr (unikal)."""
    out: list[dict] = []
    seen: set[str] = set()
    for r in rows:
        n = whatsapp.normalize_phone(r.phone)
        if n and n not in seen:
            seen.add(n)
            first = (r.name or "").strip().split(" ")[0]
            out.append({"to": n, "data": {"name": first}})
    for n in phones:
        if n not in seen:
            seen.add(n)
            out.append({"to": n, "data": {"name": ""}})
    return out


async def bot_info() -> dict:
    """Botun vəziyyəti və gündəlik limiti (önizləmədə göstərilir)."""
    if not whatsapp.enabled():
        return {"enabled": False, "status": None, "daily_cap": None}
    code, st = await whatsapp.bot_call("GET", "/api/status", timeout=8)
    status = (st.get("status") or st.get("session", {}).get("status")) if code == 200 else None
    cap = None
    code2, cfg = await whatsapp.bot_call("GET", "/api/settings", timeout=8)
    if code2 == 200:
        hz = (cfg.get("settings") or cfg).get("humanize") or {}
        if hz.get("enabled", True) and isinstance(hz.get("dailyCap"), (int, float)):
            cap = int(hz["dailyCap"]) or None
    return {"enabled": True, "status": status or "unknown", "daily_cap": cap}


async def preview(db: AsyncSession, aud: dict, channels: list[str], phones_raw: Any) -> dict:
    phones, bad = parse_phones(phones_raw)
    rows = await recipients(db, aud)
    wa = _wa_list(rows, phones) if "whatsapp" in channels else []
    push_rows = [r for r in rows if r.notif_on]
    res: dict[str, Any] = {
        "users": len(rows),
        "push": {"recipients": len(push_rows),
                 "with_device": sum(1 for r in push_rows if r.has_device),
                 "notifications_off": len(rows) - len(push_rows)},
        "whatsapp": {"recipients": len(wa),
                     "from_users": sum(1 for r in rows if whatsapp.normalize_phone(r.phone)),
                     "manual": len(phones), "manual_invalid": bad},
        "sample": [r.name for r in rows[:5] if r.name],
    }
    if "whatsapp" in channels:
        res["bot"] = await bot_info()
    return res


# ── Göndərmə ────────────────────────────────────────────────────────
async def start(db: AsyncSession, *, admin_id, title: Any, body: Any, link: Any,
                channels_raw: Any, audience_raw: Any, phones_raw: Any) -> dict:
    t, b, lnk = check_text(title, body, link)
    channels = parse_channels(channels_raw)
    aud = parse_audience(audience_raw)
    phones, _bad = parse_phones(phones_raw)
    if phones and "whatsapp" not in channels:
        raise BroadcastError("Əl ilə nömrələrə yalnız WhatsApp ilə göndərmək olar")
    rows = await recipients(db, aud)
    push_rows = [r for r in rows if r.notif_on] if "push" in channels else []
    wa = _wa_list(rows, phones) if "whatsapp" in channels else []
    if "whatsapp" in channels and wa and not whatsapp.enabled():
        raise BroadcastError("WhatsApp botu qoşulmayıb (serverdə WHATSAPP_API_URL / WHATSAPP_TOKEN)")
    if not push_rows and not wa:
        raise BroadcastError("Seçimə uyğun alıcı yoxdur")

    bid = (await db.execute(text(
        "insert into broadcasts (created_by, title, body, link, channels, audience,"
        "  push_total, wa_total, wa_status)"
        " values (:a, :t, :b, :l, cast(:ch as text[]), cast(:aud as jsonb), :pt, :wt, :ws)"
        " returning id"), {
            "a": admin_id, "t": t, "b": b, "l": lnk, "ch": channels,
            "aud": json.dumps({**aud, "manual_phones": len(phones)}, ensure_ascii=False),
            "pt": len(push_rows), "wt": len(wa), "ws": "queued" if wa else None,
        })).scalar_one()

    # WhatsApp: botda toplu göndəriş işi (≤ 5000 alıcı bir işdə)
    job_ids: list[str] = []
    wa_error = None
    for i in range(0, len(wa), WA_JOB_MAX):
        part = wa[i:i + WA_JOB_MAX]
        code, data = await whatsapp.bot_call("POST", "/api/bulk", {
            "name": f"Ellit: {t}"[:80] + (f" ({i // WA_JOB_MAX + 1})" if len(wa) > WA_JOB_MAX else ""),
            "recipients": part,
            "text": f"*{t}*\n{b}" + (f"\n{lnk}" if lnk and lnk.startswith("http") else ""),
        }, timeout=60)
        job = data.get("job") if isinstance(data, dict) else None
        if code in (200, 201) and isinstance(job, dict) and job.get("id"):
            job_ids.append(str(job["id"]))
        else:
            wa_error = str(data.get("error") or f"bot cavabı: HTTP {code}")[:300]
            log.warning("Toplu mesaj %s: WhatsApp işi yaradılmadı: %s", bid, wa_error)
            break
    await db.execute(text(
        "update broadcasts set wa_job_ids = cast(:j as text[]),"
        "  wa_status = case when cast(:err as text) is not null"
        "                        and cardinality(cast(:j as text[])) = 0"
        "                   then 'failed' else wa_status end,"
        "  error = :err where id = :id"),
        {"j": job_ids, "err": wa_error, "id": bid})
    await db.execute(text(
        "insert into audit_log (actor_id, action, target_type, target_id, payload)"
        " values (:a, 'broadcast_send', 'broadcast', :t, cast(:p as jsonb))"),
        {"a": admin_id, "t": str(bid), "p": json.dumps({
            "title": t, "channels": channels, "push": len(push_rows), "whatsapp": len(wa),
            "audience": aud}, ensure_ascii=False)})
    await db.commit()

    if push_rows:
        _spawn(_push_fanout(bid, t, b, lnk))
    else:
        await _maybe_finish(bid)
    log.info("Toplu mesaj %s başladı: push %d, WhatsApp %d (%s)", bid, len(push_rows),
             len(wa), ", ".join(channels))
    return await get(db, bid)


def _spawn(coro) -> None:
    task = asyncio.create_task(coro)
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)


async def _push_fanout(bid, title: str, body: str, link: str | None) -> None:
    """Alıcılara bildiriş sətirləri — hissə-hissə. Artıq alanlar ötürülür, ona
    görə yarımçıq qalan göndəriş "Davam et" ilə qalanlara davam edir."""
    try:
        async with SessionLocal() as db:
            row = (await db.execute(text(
                "select audience, status from broadcasts where id = :id"), {"id": bid})).first()
            if row is None or row.status == "cancelled":
                return
            aud = parse_audience(row.audience)
            done_ids = {r[0] for r in (await db.execute(text(
                "select user_id from notifications where type = 'broadcast'"
                " and related_id = :id"), {"id": str(bid)})).all()}
            todo = [r for r in await recipients(db, aud)
                    if r.notif_on and r.id not in done_ids]
        for i in range(0, len(todo), PUSH_CHUNK):
            part = todo[i:i + PUSH_CHUNK]
            async with SessionLocal() as db:
                st = (await db.execute(text(
                    "select status from broadcasts where id = :id"), {"id": bid})).scalar()
                if st == "cancelled":
                    log.info("Toplu mesaj %s: push dayandırıldı (%d qaldı)", bid, len(todo) - i)
                    return
                await db.execute(text(
                    "insert into notifications (user_id, type, kind, title, body, related_id, link)"
                    " select u, 'broadcast', 'broadcast', :t, b, :rid, :l"
                    "   from unnest(cast(:u as uuid[]), cast(:b as text[])) as x(u, b)"), {
                        "u": [r.id for r in part],
                        "b": [personalize(body, r.name) for r in part],
                        "t": title, "rid": str(bid), "l": link,
                    })
                await db.execute(text(
                    "update broadcasts set push_done = (select count(*) from notifications"
                    "  where type = 'broadcast' and related_id = :rid) where id = :id"),
                    {"rid": str(bid), "id": bid})
                await db.commit()
            if i + PUSH_CHUNK < len(todo) and PUSH_PAUSE > 0:
                await asyncio.sleep(PUSH_PAUSE)
        log.info("Toplu mesaj %s: push bitdi (%d yeni alıcı)", bid, len(todo))
        await _maybe_finish(bid)
    except Exception as e:  # noqa: BLE001
        log.warning("Toplu mesaj %s: push xətası: %s", bid, e)
        async with SessionLocal() as db:
            await db.execute(text(
                "update broadcasts set error = left(:e, 300) where id = :id"),
                {"e": f"Push xətası: {e}", "id": bid})
            await db.commit()


async def _maybe_finish(bid) -> None:
    """Push bitib və WhatsApp işləri qurtarıbsa göndərişi bağla."""
    async with SessionLocal() as db:
        await db.execute(text(
            "update broadcasts set status = 'done', finished_at = now()"
            " where id = :id and status = 'sending'"
            "   and (not ('push' = any(channels)) or push_done >= push_total)"
            "   and (wa_total = 0 or wa_status in ('done', 'cancelled', 'failed'))"),
            {"id": bid})
        await db.commit()


# ── Vəziyyət ────────────────────────────────────────────────────────
def _row_dict(r) -> dict:
    aud = r.audience
    if isinstance(aud, str):
        try:
            aud = json.loads(aud)
        except ValueError:
            aud = {}
    return {
        "id": str(r.id), "created_at": r.created_at.isoformat(),
        "finished_at": r.finished_at.isoformat() if r.finished_at else None,
        "title": r.title, "body": r.body, "link": r.link,
        "channels": list(r.channels or []), "audience": aud or {},
        "status": r.status, "error": r.error, "created_by_name": r.admin_name,
        "push": {"total": r.push_total, "done": r.push_done,
                 "stalled": bool(r.stalled)},
        "whatsapp": {"total": r.wa_total, "sent": r.wa_sent, "failed": r.wa_failed,
                     "status": r.wa_status, "jobs": len(r.wa_job_ids or [])},
    }


_SELECT = (
    "select b.*, p.name as admin_name,"
    "  ('push' = any(b.channels) and b.status = 'sending' and b.push_done < b.push_total"
    "   and b.created_at < now() - make_interval(secs => :stall)"
    "   and coalesce((select max(n.created_at) from notifications n"
    "                  where n.type = 'broadcast' and n.related_id = b.id::text),"
    "                b.created_at) < now() - make_interval(secs => :stall)) as stalled"
    "  from broadcasts b left join profiles p on p.id = b.created_by")


async def get(db: AsyncSession, bid) -> dict:
    r = (await db.execute(text(_SELECT + " where b.id = :id"),
                          {"id": bid, "stall": PUSH_STALL_SECONDS})).first()
    if r is None:
        raise BroadcastError("Toplu mesaj tapılmadı")
    return _row_dict(r)


async def _sync_wa(db: AsyncSession, r) -> None:
    """Botdakı işlərin irəliləyişini cədvələ köçür."""
    sent = failed = 0
    states: list[str] = []
    for jid in r.wa_job_ids or []:
        code, data = await whatsapp.bot_call("GET", f"/api/jobs/{jid}", timeout=8)
        job = data.get("job") if code == 200 else None
        if not isinstance(job, dict):
            return   # bot əlçatan deyil — köhnə rəqəmlər qalır
        stats = job.get("stats") or {}
        sent += int(stats.get("sent") or 0)
        failed += int(stats.get("failed") or 0)
        states.append(str(job.get("status") or "queued"))
    if not states:
        return
    if all(s in WA_DONE for s in states):
        wa_status = "cancelled" if all(s == "cancelled" for s in states) else "done"
    elif "running" in states:
        wa_status = "running"
    elif "paused" in states:
        wa_status = "paused"
    else:
        wa_status = states[0]
    await db.execute(text(
        "update broadcasts set wa_sent = :s, wa_failed = :f, wa_status = :st where id = :id"),
        {"s": sent, "f": failed, "st": wa_status, "id": r.id})
    await db.commit()


async def list_recent(db: AsyncSession, limit: int = 20) -> list[dict]:
    limit = max(1, min(int(limit or 20), 100))
    rows = (await db.execute(text(_SELECT + " order by b.created_at desc limit :l"),
                             {"l": limit, "stall": PUSH_STALL_SECONDS})).all()
    changed = False
    for r in rows:
        if r.wa_job_ids and r.status == "sending" and r.wa_status not in WA_DONE:
            await _sync_wa(db, r)
            await _maybe_finish(r.id)
            changed = True
    if changed:
        rows = (await db.execute(text(_SELECT + " order by b.created_at desc limit :l"),
                                 {"l": limit, "stall": PUSH_STALL_SECONDS})).all()
    return [_row_dict(r) for r in rows]


async def control(db: AsyncSession, *, admin_id, bid_raw: Any, action: str) -> dict:
    try:
        bid = uuid.UUID(str(bid_raw))
    except ValueError as e:
        raise BroadcastError("Toplu mesaj tapılmadı") from e
    action = str(action or "").lower()
    if action not in ("pause", "resume", "cancel"):
        raise BroadcastError("Əməliyyat: pause, resume və ya cancel")
    r = (await db.execute(text("select * from broadcasts where id = :id"), {"id": bid})).first()
    if r is None:
        raise BroadcastError("Toplu mesaj tapılmadı")
    if r.status != "sending":
        raise BroadcastError("Bu toplu mesaj artıq bitib")
    errors = []
    for jid in r.wa_job_ids or []:
        code, data = await whatsapp.bot_call("POST", f"/api/jobs/{jid}/{action}", timeout=15)
        if code != 200:
            errors.append(str(data.get("error") or f"HTTP {code}"))
    if action == "cancel":
        await db.execute(text(
            "update broadcasts set status = 'cancelled', finished_at = now(),"
            "  wa_status = case when wa_total > 0 then 'cancelled' else wa_status end"
            " where id = :id"), {"id": bid})
    await db.execute(text(
        "insert into audit_log (actor_id, action, target_type, target_id, payload)"
        " values (:a, :act, 'broadcast', :t, cast(:p as jsonb))"),
        {"a": admin_id, "act": f"broadcast_{action}", "t": str(bid),
         "p": json.dumps({"errors": errors}, ensure_ascii=False)})
    await db.commit()
    # yarımçıq qalmış push (server yenidən başladı və s.) — qalanlara davam
    if action == "resume" and "push" in (r.channels or []) and r.push_done < r.push_total:
        _spawn(_push_fanout(bid, r.title, r.body, r.link))
    if errors and len(errors) == len(r.wa_job_ids or []) and action != "cancel":
        raise BroadcastError("WhatsApp botu əmri qəbul etmədi: " + errors[0][:200])
    out = await get(db, bid)
    if r.wa_job_ids:
        row = (await db.execute(text("select * from broadcasts where id = :id"), {"id": bid})).first()
        await _sync_wa(db, row)
        out = await get(db, bid)
    return out


async def send_test(db: AsyncSession, *, admin_id, title: Any, body: Any, link: Any,
                    channels_raw: Any) -> dict:
    """Mesajı yalnız adminin özünə göndərir (necə görünəcəyini yoxlamaq üçün)."""
    t, b, lnk = check_text(title, body, link)
    channels = parse_channels(channels_raw)
    me = (await db.execute(text(
        "select p.name, coalesce(nullif(p.phone_number, ''), u.phone) as phone"
        "  from profiles p join users u on u.id = p.id where p.id = :id"),
        {"id": admin_id})).first()
    res: dict[str, Any] = {}
    if "push" in channels:
        await db.execute(text(
            "insert into notifications (user_id, type, kind, title, body, link)"
            " values (:u, 'broadcast', 'broadcast_test', :t, :b, :l)"),
            {"u": admin_id, "t": t, "b": personalize(b, me.name if me else None), "l": lnk})
        await db.commit()
        res["push"] = "sent"
    if "whatsapp" in channels:
        phone = whatsapp.normalize_phone(me.phone if me else None)
        if not phone:
            res["whatsapp"] = "Profilinizdə telefon nömrəsi yoxdur"
        elif not whatsapp.enabled():
            res["whatsapp"] = "WhatsApp botu qoşulmayıb"
        else:
            text_ = personalize(f"*{t}*\n{b}", me.name if me else None)
            if lnk and lnk.startswith("http"):
                text_ += f"\n{lnk}"
            ok = await whatsapp.send_text(phone, text_, timeout=90)
            res["whatsapp"] = "sent" if ok else "Bot göndərmədi (Server jurnalına baxın)"
    return res
