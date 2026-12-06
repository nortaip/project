"""Usta → müştəri rəyi RPC-ləri. Məntiq: app/services/customer_reviews.py.

Usta:
  customer_review_submit(p_offer_id, p_rating, p_comment?)  — bitmiş iş üçün, bir dəfə
  customer_reviews_mine(p_offer_ids?)                       — yazdığım rəylər
Usta / admin (müştəri yalnız özünü):
  customer_ratings(p_customer_ids)                          — [{customer_id, rating, reviews}]
  customer_rating_summary(p_customer_id, p_limit?)          — ortalama, paylanma, son şərhlər
Admin:
  admin_customer_reviews(p_customer_id?, p_limit?)  admin_customer_review_delete(p_review_id)
"""
from __future__ import annotations

import functools
from typing import Any

from app.compat.errors import RpcError
from app.compat.rpc import RpcContext, rpc
from app.compat.rpc_admin import AdminCtx, _db_admin
from app.services import customer_reviews as svc


def _wrap(fn):
    """ReviewError → PostgREST xətası (həm RpcContext, həm AdminCtx üçün)."""
    @functools.wraps(fn)
    async def wrapper(ctx: Any, **kwargs: Any) -> Any:
        try:
            return await fn(ctx, **kwargs)
        except svc.ReviewError as e:
            await ctx.db.rollback()
            raise RpcError(str(e), code=e.code, status=e.status) from e
    return wrapper


@rpc("customer_review_submit")
@_wrap
async def customer_review_submit(ctx: RpcContext, p_offer_id, p_rating, p_comment=None):
    return await svc.submit(ctx.db, ctx.require_user(), p_offer_id, p_rating, p_comment)


@rpc("customer_reviews_mine")
@_wrap
async def customer_reviews_mine(ctx: RpcContext, p_offer_ids=None):
    return await svc.mine(ctx.db, ctx.require_user(), p_offer_ids)


@rpc("customer_ratings")
@_wrap
async def customer_ratings(ctx: RpcContext, p_customer_ids):
    return await svc.ratings(ctx.db, ctx.require_user(), p_customer_ids)


@rpc("customer_rating_summary")
@_wrap
async def customer_rating_summary(ctx: RpcContext, p_customer_id, p_limit=10):
    return await svc.summary(ctx.db, ctx.require_user(), p_customer_id, p_limit)


@rpc("admin_customer_reviews", admin=True)
@_db_admin
@_wrap
async def admin_customer_reviews(ctx: AdminCtx, p_customer_id=None, p_limit=100):
    return await svc.admin_list(ctx.db, p_customer_id, p_limit)


@rpc("admin_customer_review_delete", admin=True)
@_db_admin
@_wrap
async def admin_customer_review_delete(ctx: AdminCtx, p_review_id):
    return await svc.admin_delete(ctx.db, p_review_id)
