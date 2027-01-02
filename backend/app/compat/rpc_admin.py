"""Admin RPC-ləri — admin panelin (`src/MasterAdmin`, `src/admin`)
`supabase.rpc('admin_*')` çağırışları. Qaydalar: app/compat/rpc.py

Hər handler köhnə SQL funksiyası ilə eyni arqument adlarını qəbul edir və
eyni formada cavab qaytarır; iş məntiqi isə mövcud Python portundadır
(`app/api/v1/admin.py` → `svc_*`, `app/api/v1/kyc.py`, `app/api/v1/profiles.py`)
— burada yalnız arqument çevrilməsi və xəta tərcüməsi var.

İcazə iki pillədə yoxlanılır:
  1. `@rpc(..., admin=True)` — JWT-dəki rol admin/master/superadmin olmalıdır
     (anonim → 401, adi istifadəçi → 403).
  2. `@_db_admin` — rol BAZADAN yenidən oxunur (`require_roles` kimi): token
     veriləndən sonra rolu alınmış və ya bloklanmış admin köhnə tokenlə heç nə
     edə bilməz. İki rol sütununun ikisi də admin olmalıdır: `users.role`
     (API) və `profiles.role` (köhnə SQL funksiyaları və RLS bunu oxuyurdu).
"""
from __future__ import annotations

import datetime as dt
import functools
import uuid
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1 import admin as svc
from app.api.v1 import kyc as kyc_api
from app.api.v1 import profiles as profiles_api
from app.compat.context import ADMIN_ROLES
from app.compat.errors import ApiError, RpcError, from_pg
from app.compat.rpc import RpcContext, rpc
from app.models.user import User


# ── İcazə: bazadan rol yoxlaması ──────────────────────────────────
@dataclass
class AdminCtx:
    """Handler-ə ötürülən kontekst: sessiya + bazadan oxunmuş admin."""

    db: AsyncSession
    admin: User


async def _load_admin(ctx: RpcContext) -> User:
    uid = ctx.require_user()
    user = (
        await ctx.db.execute(select(User).where(User.id == uid))
    ).scalar_one_or_none()
    if user is None or not user.is_active:
        # get_current_user ilə eyni: silinmiş/bloklanmış hesabın tokeni keçmir
        raise ApiError(401, "PGRST301", "Hesab aktiv deyil")
    profile_role = (
        await ctx.db.execute(
            text("select lower(coalesce(role, '')) from profiles where id = :id"),
            {"id": uid},
        )
    ).scalar()
    if user.role not in ADMIN_ROLES or profile_role not in ADMIN_ROLES:
        raise ApiError(403, "42501", "Forbidden: admin only")
    return user


def _db_admin(fn):
    """Handler-dən əvvəl admin rolunu bazadan təsdiqləyir, servis xətalarını
    PostgREST formatına çevirir. `functools.wraps` imzanı saxlayır — reyestr
    arqument adlarını (p_...) əsl funksiyadan oxuyur."""

    @functools.wraps(fn)
    async def wrapper(ctx: RpcContext, **kwargs: Any) -> Any:
        admin = await _load_admin(ctx)
        try:
            return await fn(AdminCtx(db=ctx.db, admin=admin), **kwargs)
        except (svc.AdminError, kyc_api.KycError) as e:
            # köhnə `raise exception '...'` mətni → {code: 'P0001', message}
            raise RpcError(e.sql) from e
        except HTTPException as e:   # REST route funksiyalarından gələn xəta
            raise RpcError(str(e.detail)) from e
        except ValidationError as e:
            raise ApiError(400, "22023", "Arqument dəyəri yolverilməzdir",
                           details=str(e.errors()[0].get("msg"))) from e
        except DBAPIError as e:
            # məhdudiyyət pozuntusu və s. — PostgREST kimi SQLSTATE ilə
            pg = getattr(e.orig, "__cause__", None) or e.orig
            raise from_pg(pg, True) from e

    return wrapper


# ── Arqument çevrilməsi (JSON → Python; səhv tip → 22P02, PostgREST kimi) ──
def _invalid(pg_type: str, value: Any) -> ApiError:
    return ApiError(400, "22P02",
                    f'invalid input syntax for type {pg_type}: "{value}"')


def _uuid(value: Any) -> uuid.UUID:
    if isinstance(value, uuid.UUID):
        return value
    if not isinstance(value, str):
        raise _invalid("uuid", value)
    try:
        return uuid.UUID(value)
    except ValueError:
        raise _invalid("uuid", value) from None


def _num(value: Any) -> Decimal | None:
    """numeric: JSON ədədi və ya sətir. float ikilik xətası olmasın deyə
    `Decimal(str(x))` ilə çevrilir (0.1 → Decimal('0.1'))."""
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float, str, Decimal)):
        raise _invalid("numeric", value)
    try:
        d = Decimal(str(value).strip())
    except InvalidOperation:
        raise _invalid("numeric", value) from None
    if not d.is_finite():
        raise _invalid("numeric", value)
    return d


def _int(value: Any) -> int | None:
    if value is None:
        return None
    d = _num(value)
    if d != d.to_integral_value():
        raise _invalid("integer", value)
    return int(d)


def _bool(value: Any) -> bool | None:
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, str) and value.lower() in ("true", "t", "1"):
        return True
    if isinstance(value, str) and value.lower() in ("false", "f", "0"):
        return False
    raise _invalid("boolean", value)


def _text(value: Any) -> str | None:
    if value is None or isinstance(value, str):
        return value
    if isinstance(value, (dict, list)):
        raise _invalid("text", value)
    return str(value)


# ── Balans / bonus ────────────────────────────────────────────────
@rpc("admin_credit_balance", admin=True)
@_db_admin
async def admin_credit_balance(a: AdminCtx, p_target_user_id, p_amount, p_reason):
    """returns numeric — yeni profiles.balance."""
    return await svc.svc_credit_balance(
        a.db, admin_id=a.admin.id, user_id=_uuid(p_target_user_id),
        amount=_num(p_amount), reason=_text(p_reason))


@rpc("admin_credit_bonus", admin=True)
@_db_admin
async def admin_credit_bonus(a: AdminCtx, p_target_user_id, p_amount, p_reason):
    """returns numeric — yeni provider_wallets.bonus_balance."""
    return await svc.svc_credit_bonus(
        a.db, admin_id=a.admin.id, user_id=_uuid(p_target_user_id),
        amount=_num(p_amount), reason=_text(p_reason))


@rpc("admin_adjust_balance", admin=True)
@_db_admin
async def admin_adjust_balance(a: AdminCtx, p_user_id, p_amount, p_reason,
                               p_target="balance"):
    """returns numeric — düzəlişdən sonrakı dəyər (balance | bonus | locked)."""
    return await svc.svc_adjust_balance(
        a.db, admin_id=a.admin.id, user_id=_uuid(p_user_id),
        amount=_num(p_amount), reason=_text(p_reason), target=_text(p_target))


# ── Dashboard ─────────────────────────────────────────────────────
@rpc("admin_dashboard_stats", admin=True)
@_db_admin
async def admin_dashboard_stats(a: AdminCtx):
    """returns jsonb — {totalUsers, ..., pendingWithdrawalsCount}."""
    return await svc.svc_dashboard_stats(a.db)


@rpc("admin_dashboard_daily", admin=True)
@_db_admin
async def admin_dashboard_daily(a: AdminCtx, p_days=14):
    """returns table(d date, gmv numeric, revenue numeric)."""
    days = _int(p_days)
    if days is None or days < 1:
        return []          # SQL: boş generate_series
    return await svc.svc_dashboard_daily(a.db, min(days, 3660))


@rpc("admin_pending_counts", admin=True)
@_db_admin
async def admin_pending_counts(a: AdminCtx):
    """Admin panelinin menyusundakı qırmızı saylar — baxılmamış müraciətlər."""
    row = (await a.db.execute(text(
        "select"
        " (select count(*) from provider_requests where status = 'pending') as providers,"
        " (select count(*) from provider_verifications where status = 'pending') as kyc,"
        " (select count(*) from brigade_applications where status = 'pending') as brigades,"
        " (select count(*) from withdrawals where status = 'pending') as withdrawals,"
        " (select count(*) from (select id from opportunities_offers"
        "     where payout_status = 'pending_review'"
        "   union select public.ellit_review_offer_id(op.id) from opportunities op"
        "     where op.status = 'pending_review') q where q.id is not null)"
        "   as job_completions,"
        " (select count(distinct m.conversation_id) from chat_messages m"
        "    join conversations c on c.id = m.conversation_id"
        "   where c.opportunity_id is null and c.category is not null"
        "     and m.sender_id = c.customer_id and m.read_at is null) as support,"
        " (select count(*) from disputes where status in ('open', 'under_review')) as disputes,"
        " (select count(*) from notifications where user_id = :me and not coalesce(is_read, false)"
        "   and type in ('admin_request', 'admin_review')) as unread_alerts"),
        {"me": a.admin.id})).mappings().one()
    return {k: int(v or 0) for k, v in row.items()}


# ── İstifadəçilər ─────────────────────────────────────────────────
@rpc("admin_list_users_with_meta", admin=True)
@_db_admin
async def admin_list_users_with_meta(a: AdminCtx):
    """returns table(id, name, email, phone_number, avatar_url, role, is_active,
    created_at, auth_email, auth_meta, provider) + səhifənin oxuduğu profil
    sahələri (status, is_verified, balance, address, rating)."""
    return await svc.svc_users_with_meta(a.db)


@rpc("admin_set_user_role", admin=True)
@_db_admin
async def admin_set_user_role(a: AdminCtx, p_target_user_id, p_new_role):
    """returns void — profiles.role VƏ users.role yenilənir."""
    await svc.svc_set_user_role(
        a.db, admin=a.admin, user_id=_uuid(p_target_user_id),
        role=_text(p_new_role))


@rpc("admin_update_user", admin=True)
@_db_admin
async def admin_update_user(a: AdminCtx, p_user_id, p_data):
    """İstifadəçi məlumatları (balansdan başqa) — {ok, changed}."""
    return await svc.svc_update_user(a.db, admin=a.admin, user_id=_uuid(p_user_id),
                                     data=p_data)


@rpc("admin_delete_user", admin=True)
@_db_admin
async def admin_delete_user(a: AdminCtx, p_user_id):
    """returns jsonb — {ok, deleted?, banned?, error?} (xəta da 200 ilə qayıdır,
    panel `data.ok` / `data.error` oxuyur)."""
    return await svc.svc_delete_user(a.db, admin=a.admin, user_id=_uuid(p_user_id))


# ── Provayder müraciətləri ────────────────────────────────────────
async def _pending_provider_request(db: AsyncSession, request_id: uuid.UUID) -> None:
    """SQL funksiyasındakı xəta mətnləri ilə ilkin yoxlama (əsl iş və təkrar
    yoxlama profiles.py-dakı portdadır)."""
    status = (
        await db.execute(
            text("select status from provider_requests where id = :id"),
            {"id": request_id},
        )
    ).scalar()
    if status is None:
        raise RpcError("Request not found")
    if status != "pending":
        raise RpcError(f"Request already {status}")


@rpc("admin_approve_provider_request", admin=True)
@_db_admin
async def admin_approve_provider_request(a: AdminCtx, p_request_id, p_note=None):
    """returns void."""
    rid = _uuid(p_request_id)
    await _pending_provider_request(a.db, rid)
    await profiles_api.admin_approve_provider_request(
        rid, profiles_api.ProviderApproveIn(note=_text(p_note)),
        admin=a.admin, db=a.db)


@rpc("admin_reject_provider_request", admin=True)
@_db_admin
async def admin_reject_provider_request(a: AdminCtx, p_request_id, p_reason=None):
    """returns void."""
    rid = _uuid(p_request_id)
    await _pending_provider_request(a.db, rid)
    await profiles_api.admin_reject_provider_request(
        rid, profiles_api.ProviderRejectIn(reason=_text(p_reason)),
        admin=a.admin, db=a.db)


# ── Şirkətlər (briqadalar) ────────────────────────────────────────
@rpc("admin_companies_list", admin=True)
@_db_admin
async def admin_companies_list(a: AdminCtx):
    """returns jsonb — sətirlər massivi (boşdursa [])."""
    return await svc.svc_companies_list(a.db)


@rpc("admin_company_detail", admin=True)
@_db_admin
async def admin_company_detail(a: AdminCtx, p_brigade_id):
    """returns jsonb — {brigade, members, orders, finance, logs}."""
    return await svc.svc_company_detail(a.db, _uuid(p_brigade_id))


@rpc("admin_approve_brigade_application", admin=True)
@_db_admin
async def admin_approve_brigade_application(a: AdminCtx, p_application_id,
                                            p_note=None):
    """returns uuid — yaradılan briqadanın id-si."""
    return await svc.svc_approve_brigade_application(
        a.db, admin_id=a.admin.id, application_id=_uuid(p_application_id),
        note=_text(p_note))


@rpc("admin_reject_brigade_application", admin=True)
@_db_admin
async def admin_reject_brigade_application(a: AdminCtx, p_application_id,
                                           p_reason=None):
    """returns void."""
    await svc.svc_reject_brigade_application(
        a.db, admin_id=a.admin.id, application_id=_uuid(p_application_id),
        reason=_text(p_reason))


# ── Sifariş təsdiqi ───────────────────────────────────────────────
@rpc("admin_complete_opportunity", admin=True)
@_db_admin
async def admin_complete_opportunity(a: AdminCtx, p_opportunity_id):
    """returns text — 'completed' | 'already_completed'."""
    return await svc.svc_complete_opportunity(
        a.db, admin=a.admin, opportunity_id=_uuid(p_opportunity_id))


@rpc("admin_reject_completion", admin=True)
@_db_admin
async def admin_reject_completion(a: AdminCtx, p_offer_id, p_reason):
    """İşin tamamlanmasını qəbul etmə — iş ustaya qaytarılır."""
    return await svc.svc_reject_completion(
        a.db, admin=a.admin, offer_id=_uuid(p_offer_id), reason=str(p_reason or ""))


@rpc("admin_review_queue", admin=True)
@_db_admin
async def admin_review_queue(a: AdminCtx):
    """Admin təsdiqi gözləyən işlərin təklif id-ləri: təklifi növbədə olanlar
    VƏ statusu 'pending_review' olan sifarişlərin təklifləri (heç biri gizlənmir)."""
    rows = (await a.db.execute(text(
        "select id::text from opportunities_offers where payout_status = 'pending_review'"
        " union"
        " select public.ellit_review_offer_id(op.id)::text from opportunities op"
        "  where op.status = 'pending_review'"
        "    and public.ellit_review_offer_id(op.id) is not null"))).all()
    return [r[0] for r in rows]


# ── KYC ───────────────────────────────────────────────────────────
@rpc("admin_kyc_list", admin=True)
@_db_admin
async def admin_kyc_list(a: AdminCtx, p_status=None):
    """returns jsonb — müraciətlər massivi, provayder məlumatı ilə."""
    return await kyc_api.admin_list(status=_text(p_status), _admin=a.admin, db=a.db)


@rpc("admin_kyc_review", admin=True)
@_db_admin
async def admin_kyc_review(a: AdminCtx, p_id, p_approve, p_reason=None,
                           p_notes=None):
    """returns void."""
    await kyc_api.svc_review_kyc(
        a.db, admin_id=a.admin.id, verification_id=_uuid(p_id),
        approve=bool(_bool(p_approve)), reason=_text(p_reason),
        notes=_text(p_notes), pending_only=False)


# ── Komissiya ─────────────────────────────────────────────────────
@rpc("admin_update_commission", admin=True)
@_db_admin
async def admin_update_commission(a: AdminCtx, p_key, p_value):
    """returns void."""
    await svc.svc_update_commission(
        a.db, admin_id=a.admin.id, key=_text(p_key), value=_num(p_value))


# ── Fürsətin tarixçəsi (admin) ────────────────────────────────────
_STAFF_ROLES = ("admin", "master", "superadmin", "support")


def _role_of(uid, prof_role: str | None, customer_id, provider_ids: set) -> str | None:
    if uid is None:
        return "system"
    if uid == customer_id:
        return "customer"
    r = (prof_role or "").lower()
    if r in _STAFF_ROLES:
        return r
    if uid in provider_ids:
        return "provider"
    return r or None


@rpc("admin_opportunity_timeline", admin=True)
@_db_admin
async def admin_opportunity_timeline(a: AdminCtx, p_opportunity_id):
    """Fürsətin bütün mərhələləri vaxt sırası ilə: yaradılma, təkliflər,
    ödəniş, status keçidləri (kim, hansı rolla, səbəb), yola çıxma / iş
    başlama / bitmə, admin təsdiqi, escrow köçürməsi, geri ödəniş.
    returns {opportunity: {...}, events: [{at, kind, title, actor_*, ...}]}"""
    opp_id = _uuid(p_opportunity_id)
    opp = (await a.db.execute(text(
        "select id, title, status, created_by, created_at, provider_id, accepted_offer_id,"
        " navigation_started_at, work_started_at, work_ended_at, completed_at,"
        " cancellation_reason, budget, location"
        " from opportunities where id = :id"), {"id": opp_id})).mappings().first()
    if opp is None:
        raise ApiError(404, "P0002", "Sifariş tapılmadı")
    offers = (await a.db.execute(text(
        "select f.id, f.provider_id, f.offer_amount, f.status, f.created_at, f.paid_at,"
        " f.payment_method, f.escrow_released_at, f.admin_approved_at, f.admin_approved_by"
        " from opportunities_offers f"
        " where f.opportunity_id = :id order by f.created_at"), {"id": opp_id})).mappings().all()
    logs = (await a.db.execute(text(
        "select old_status, new_status, actor_id, actor_role, reason, created_at"
        " from opportunity_audit_log where opportunity_id = :id order by created_at"),
        {"id": opp_id})).mappings().all()
    refunds = (await a.db.execute(text(
        "select t.amount, t.created_at, t.created_by, t.related_id from transactions t"
        " where t.type = 'refund' and t.related_id = any(:ids)"),
        {"ids": [str(f["id"]) for f in offers] or [""]})).mappings().all()

    accepted_id = opp["accepted_offer_id"]
    accepted = next((f for f in offers if f["id"] == accepted_id), None)
    worker = opp["provider_id"] or (accepted["provider_id"] if accepted else None)
    provider_ids = {f["provider_id"] for f in offers}
    people = {opp["created_by"], worker, *provider_ids,
              *(x["actor_id"] for x in logs), *(f["admin_approved_by"] for f in offers),
              *(r["created_by"] for r in refunds)}
    people.discard(None)
    names: dict = {}
    if people:
        for row in (await a.db.execute(text(
                "select id, name, role from profiles where id = any(:ids)"),
                {"ids": list(people)})).mappings():
            names[row["id"]] = (row["name"], row["role"])

    events: list[dict] = []

    def add(at, kind: str, title: str, actor=None, **extra) -> None:
        if at is None:
            return
        if at.tzinfo is None:   # opportunities_offers.created_at saat qurşaqsızdır (UTC)
            at = at.replace(tzinfo=dt.timezone.utc)
        at = at.astimezone(dt.timezone.utc)
        name, prole = names.get(actor, (None, None)) if actor else (None, None)
        events.append({
            "at": at.isoformat(), "kind": kind, "title": title,
            "actor_id": str(actor) if actor else None, "actor_name": name,
            "actor_role": extra.pop("actor_role", None)
            or _role_of(actor, prole, opp["created_by"], provider_ids),
            "old_status": None, "new_status": None, "amount": None, "note": None, **extra})

    add(opp["created_at"], "created", "Sifariş yaradıldı", opp["created_by"])
    for f in offers:
        add(f["created_at"], "offer", "Təklif göndərildi", f["provider_id"],
            amount=f["offer_amount"], new_status=f["status"])
        if f["paid_at"]:
            method = {"card": "kartla", "cash": "nağd (depozit)", "balance": "balansdan"}.get(
                f["payment_method"] or "", f["payment_method"] or "")
            add(f["paid_at"], "paid", "Təklif qəbul edildi və ödənildi", opp["created_by"],
                amount=f["offer_amount"], note=f"Ödəniş {method}".strip())
        add(f["admin_approved_at"], "admin_approved", "Admin işi təsdiqlədi",
            f["admin_approved_by"])
        add(f["escrow_released_at"], "escrow_released", "Pul ustanın balansına köçürüldü",
            None, actor_role="system", amount=f["offer_amount"])
    add(opp["navigation_started_at"], "navigation_started", "Usta yola çıxdı", worker)
    add(opp["work_started_at"], "work_started", "İş başladı", worker)
    add(opp["work_ended_at"], "work_ended", "Usta işi bitirdi", worker)
    for x in logs:
        add(x["created_at"], "status", "Status dəyişdi", x["actor_id"],
            actor_role=x["actor_role"] if x["actor_id"] is None else None,
            old_status=x["old_status"], new_status=x["new_status"], note=x["reason"])
    for rf in refunds:
        add(rf["created_at"], "refund", "Müştəriyə geri ödəniş", rf["created_by"],
            amount=rf["amount"])

    # Eyni an üçün məntiqi sıra: yaradılma → təklif → ödəniş → status → qalanlar
    order = {"created": 0, "offer": 1, "paid": 2, "status": 3}
    events.sort(key=lambda e: (e["at"], order.get(e["kind"], 4)))
    c_name = names.get(opp["created_by"], (None, None))[0]
    w_name = names.get(worker, (None, None))[0] if worker else None
    return {
        "opportunity": {
            "id": str(opp["id"]), "number": str(opp["id"])[:8].upper(),
            "title": opp["title"], "status": opp["status"],
            "created_at": opp["created_at"].isoformat() if opp["created_at"] else None,
            "customer_id": str(opp["created_by"]) if opp["created_by"] else None,
            "customer_name": c_name,
            "provider_id": str(worker) if worker else None, "provider_name": w_name,
            "budget": opp["budget"], "location": opp["location"],
            "cancellation_reason": opp["cancellation_reason"],
        },
        "events": events,
    }
