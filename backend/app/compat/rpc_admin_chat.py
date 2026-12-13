"""Admin ↔ sifarişin tərəfləri (müştəri, usta) yazışması.
Məntiq: app/services/admin_order_chat.py — mövcud dəstək çatı ("order" kateqoriyası).

  admin_order_chat_thread(p_opportunity_id, p_user_id, p_limit?)  — istifadəçi, sifariş, mesajlar
  admin_order_chat_send(p_opportunity_id, p_user_id, p_body)       — "Ellit Dəstək" adından mesaj
"""
from __future__ import annotations

import functools
from typing import Any

from app.compat.errors import RpcError
from app.compat.rpc import rpc
from app.compat.rpc_admin import AdminCtx, _db_admin
from app.services import admin_order_chat as svc


def _wrap(fn):
    @functools.wraps(fn)
    async def wrapper(ctx: Any, **kwargs: Any) -> Any:
        try:
            return await fn(ctx, **kwargs)
        except svc.ChatError as e:
            await ctx.db.rollback()
            raise RpcError(str(e), code=e.code, status=e.status) from e
    return wrapper


@rpc("admin_order_chat_thread", admin=True)
@_db_admin
@_wrap
async def admin_order_chat_thread(a: AdminCtx, p_opportunity_id, p_user_id, p_limit=100):
    return await svc.thread(a.db, opportunity_id=p_opportunity_id, user_id=p_user_id,
                            limit=p_limit)


@rpc("admin_order_chat_send", admin=True)
@_db_admin
@_wrap
async def admin_order_chat_send(a: AdminCtx, p_opportunity_id, p_user_id, p_body):
    return await svc.send(a.db, admin_id=a.admin.id, opportunity_id=p_opportunity_id,
                          user_id=p_user_id, body=p_body)
