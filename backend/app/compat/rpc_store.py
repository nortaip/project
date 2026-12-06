"""Mağaza RPC-ləri (veb + mobil). Məntiq: app/services/store.py.

İctimai (giriş tələb etmir):
  store_list()                                   — aktiv mağazalar
  store_info(p_store_id)                         — mağaza + kateqoriyaları
  store_products(p_store_id?, p_search?, p_category?, p_limit?, p_offset?)
  store_product(p_product_id)
Müştəri:
  store_checkout(p_store_id, p_items, p_payment_method, p_address, p_latitude?,
                 p_longitude?, p_contact_name?, p_contact_phone?, p_note?)
  store_my_orders(p_limit?, p_offset?)  store_order_detail(p_order_id)
  store_order_cancel(p_order_id, p_reason?)
  store_order_confirm_delivery(p_order_id, p_signature)   — PNG base64, imza
Şirkət paneli (store_members):
  store_panel_me()  store_panel_update(p_store_id, p_patch)
  store_panel_products(p_store_id)  store_panel_product_save(p_store_id, p_product)
  store_panel_product_delete(p_product_id)
  store_panel_orders(p_store_id, p_status?, p_limit?, p_offset?)
  store_panel_order(p_order_id)  store_panel_set_status(p_order_id, p_status, p_reason?)
  store_panel_ledger(p_store_id, p_limit?)
Admin:
  admin_store_list()  admin_store_save(p_store)  admin_store_detail(p_store_id)
  admin_store_set_owner(p_store_id, p_email? | p_user_id?, p_password?, p_name?, p_role?)
  admin_store_user_search(p_query?, p_store_id?, p_limit?)  — panel girişi üçün istifadəçi seçimi
  admin_store_remove_member(p_store_id, p_user_id)
  admin_store_orders(p_store_id?, p_status?, p_limit?)  admin_store_order(p_order_id)
  admin_store_order_set_status(p_order_id, p_status, p_reason)
  admin_store_adjust_balance(p_store_id, p_amount, p_kind, p_note)
"""
from __future__ import annotations

import functools
import uuid
from typing import Any

from sqlalchemy import text

from app.compat.errors import ApiError, RpcError
from app.compat.rpc import RpcContext, rpc
from app.compat.rpc_admin import AdminCtx, _db_admin
from app.services import store as svc


def _err(e: svc.StoreError) -> RpcError:
    if isinstance(e, svc.StoreForbidden):
        return RpcError(str(e), code="42501", status=403)
    if isinstance(e, svc.StoreNotFound):
        return RpcError(str(e), code="P0002", status=404)
    return RpcError(str(e))


def _wrap(fn):
    @functools.wraps(fn)
    async def wrapper(*args: Any, **kwargs: Any) -> Any:
        try:
            return await fn(*args, **kwargs)
        except svc.StoreError as e:
            await args[0].db.rollback()
            raise _err(e) from e
    return wrapper


async def _uid(ctx: RpcContext) -> uuid.UUID:
    uid = ctx.require_user()
    row = (await ctx.db.execute(text("select is_active from users where id = :u"),
                                {"u": uid})).first()
    if row is None or not row.is_active:
        raise ApiError(401, "PGRST301", "Hesab aktiv deyil")
    return uid


# ── İctimai kataloq ───────────────────────────────────────────────
@rpc("store_list", anon=True)
@_wrap
async def store_list(ctx: RpcContext):
    return await svc.list_stores(ctx.db)


@rpc("store_info", anon=True)
@_wrap
async def store_info(ctx: RpcContext, p_store_id):
    return await svc.store_info(ctx.db, p_store_id)


@rpc("store_products", anon=True)
@_wrap
async def store_products(ctx: RpcContext, p_store_id=None, p_search=None, p_category=None,
                         p_limit=60, p_offset=0):
    return await svc.list_products(ctx.db, store_id=p_store_id, search=p_search,
                                   category=p_category, limit=p_limit, offset=p_offset)


@rpc("store_product", anon=True)
@_wrap
async def store_product(ctx: RpcContext, p_product_id):
    return await svc.get_product(ctx.db, p_product_id)


# ── Müştəri ───────────────────────────────────────────────────────
@rpc("store_checkout")
@_wrap
async def store_checkout(ctx: RpcContext, p_store_id, p_items, p_payment_method, p_address,
                         p_latitude=None, p_longitude=None, p_contact_name=None,
                         p_contact_phone=None, p_note=None):
    return await svc.checkout(
        ctx.db, customer_id=await _uid(ctx), store_id=p_store_id, items=p_items,
        payment_method=p_payment_method, address=p_address, latitude=p_latitude,
        longitude=p_longitude, contact_name=p_contact_name, contact_phone=p_contact_phone,
        note=p_note)


@rpc("store_my_orders")
@_wrap
async def store_my_orders(ctx: RpcContext, p_limit=30, p_offset=0):
    return await svc.my_orders(ctx.db, await _uid(ctx), p_limit, p_offset)


@rpc("store_order_detail")
@_wrap
async def store_order_detail(ctx: RpcContext, p_order_id):
    return await svc.order_detail(ctx.db, user_id=await _uid(ctx), order_id=p_order_id)


@rpc("store_order_cancel")
@_wrap
async def store_order_cancel(ctx: RpcContext, p_order_id, p_reason=None):
    return await svc.customer_cancel(ctx.db, user_id=await _uid(ctx), order_id=p_order_id,
                                     reason=p_reason)


@rpc("store_order_confirm_delivery")
@_wrap
async def store_order_confirm_delivery(ctx: RpcContext, p_order_id, p_signature):
    return await svc.confirm_delivery(ctx.db, user_id=await _uid(ctx), order_id=p_order_id,
                                      signature=p_signature)


# ── Şirkət paneli ─────────────────────────────────────────────────
@rpc("store_panel_me")
@_wrap
async def store_panel_me(ctx: RpcContext):
    return await svc.my_stores(ctx.db, await _uid(ctx))


@rpc("store_panel_update")
@_wrap
async def store_panel_update(ctx: RpcContext, p_store_id, p_patch):
    return await svc.update_settings(ctx.db, user_id=await _uid(ctx), store_id=p_store_id,
                                     patch=p_patch)


@rpc("store_panel_products")
@_wrap
async def store_panel_products(ctx: RpcContext, p_store_id):
    return await svc.panel_products(ctx.db, user_id=await _uid(ctx), store_id=p_store_id)


@rpc("store_panel_product_save")
@_wrap
async def store_panel_product_save(ctx: RpcContext, p_store_id, p_product):
    return await svc.save_product(ctx.db, user_id=await _uid(ctx), store_id=p_store_id,
                                  product=p_product)


@rpc("store_panel_product_delete")
@_wrap
async def store_panel_product_delete(ctx: RpcContext, p_product_id):
    return await svc.delete_product(ctx.db, user_id=await _uid(ctx), product_id=p_product_id)


@rpc("store_panel_orders")
@_wrap
async def store_panel_orders(ctx: RpcContext, p_store_id, p_status=None, p_limit=50,
                             p_offset=0):
    return await svc.panel_orders(ctx.db, user_id=await _uid(ctx), store_id=p_store_id,
                                  status=p_status, limit=p_limit, offset=p_offset)


@rpc("store_panel_order")
@_wrap
async def store_panel_order(ctx: RpcContext, p_order_id):
    return await svc.panel_order(ctx.db, user_id=await _uid(ctx), order_id=p_order_id)


@rpc("store_panel_set_status")
@_wrap
async def store_panel_set_status(ctx: RpcContext, p_order_id, p_status, p_reason=None):
    return await svc.panel_set_status(ctx.db, user_id=await _uid(ctx), order_id=p_order_id,
                                      status=p_status, reason=p_reason)


@rpc("store_panel_ledger")
@_wrap
async def store_panel_ledger(ctx: RpcContext, p_store_id, p_limit=100):
    return await svc.panel_ledger(ctx.db, user_id=await _uid(ctx), store_id=p_store_id,
                                  limit=p_limit)


# ── Admin ─────────────────────────────────────────────────────────
@rpc("admin_store_list", admin=True)
@_db_admin
@_wrap
async def admin_store_list(a: AdminCtx):
    return await svc.admin_list(a.db)


@rpc("admin_store_save", admin=True)
@_db_admin
@_wrap
async def admin_store_save(a: AdminCtx, p_store):
    return await svc.admin_save(a.db, admin_id=a.admin.id, data=p_store)


@rpc("admin_store_detail", admin=True)
@_db_admin
@_wrap
async def admin_store_detail(a: AdminCtx, p_store_id):
    return await svc.admin_detail(a.db, store_id=p_store_id)


@rpc("admin_store_set_owner", admin=True)
@_db_admin
@_wrap
async def admin_store_set_owner(a: AdminCtx, p_store_id, p_email=None, p_password=None,
                                p_name=None, p_role="owner", p_user_id=None):
    return await svc.admin_set_owner(a.db, admin_id=a.admin.id, store_id=p_store_id,
                                     email=p_email, password=p_password, name=p_name,
                                     role=p_role, user_id=p_user_id)


@rpc("admin_store_user_search", admin=True)
@_db_admin
@_wrap
async def admin_store_user_search(a: AdminCtx, p_query=None, p_store_id=None, p_limit=20):
    return await svc.admin_user_search(a.db, query=p_query, store_id=p_store_id, limit=p_limit)


@rpc("admin_store_remove_member", admin=True)
@_db_admin
@_wrap
async def admin_store_remove_member(a: AdminCtx, p_store_id, p_user_id):
    return await svc.admin_remove_member(a.db, admin_id=a.admin.id, store_id=p_store_id,
                                         user_id=p_user_id)


@rpc("admin_store_orders", admin=True)
@_db_admin
@_wrap
async def admin_store_orders(a: AdminCtx, p_store_id=None, p_status=None, p_limit=100):
    return await svc.admin_orders(a.db, store_id=p_store_id, status=p_status, limit=p_limit)


@rpc("admin_store_order", admin=True)
@_db_admin
@_wrap
async def admin_store_order(a: AdminCtx, p_order_id):
    return await svc.admin_order(a.db, order_id=p_order_id)


@rpc("admin_store_order_set_status", admin=True)
@_db_admin
@_wrap
async def admin_store_order_set_status(a: AdminCtx, p_order_id, p_status, p_reason):
    return await svc.admin_set_order_status(a.db, admin_id=a.admin.id, order_id=p_order_id,
                                            status=p_status, reason=p_reason)


@rpc("admin_store_adjust_balance", admin=True)
@_db_admin
@_wrap
async def admin_store_adjust_balance(a: AdminCtx, p_store_id, p_amount, p_kind, p_note):
    return await svc.admin_adjust_balance(a.db, admin_id=a.admin.id, store_id=p_store_id,
                                          amount=p_amount, kind=p_kind, note=p_note)
