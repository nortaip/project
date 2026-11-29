"""Toplu mesaj RPC-ləri (admin panel → Toplu mesaj). Məntiq: app/services/broadcast.py.

  admin_broadcast_preview(p_audience, p_channels, p_phones) — neçə nəfərə gedəcək
  admin_broadcast_send(p_title, p_body, p_channels, p_audience, p_phones, p_link)
  admin_broadcast_test(p_title, p_body, p_channels, p_link) — yalnız adminin özünə
  admin_broadcast_list(p_limit)                — tarixçə (WhatsApp irəliləyişi ilə)
  admin_broadcast_control(p_id, p_action)      — pause | resume | cancel
"""
from __future__ import annotations

from app.compat.errors import RpcError
from app.compat.rpc import rpc
from app.compat.rpc_admin import AdminCtx, _db_admin
from app.services import broadcast as bc


async def _run(coro):
    try:
        return await coro
    except bc.BroadcastError as e:
        raise RpcError(str(e)) from e


@rpc("admin_broadcast_preview", admin=True)
@_db_admin
async def admin_broadcast_preview(a: AdminCtx, p_audience=None, p_channels=None, p_phones=None):
    async def go():
        channels = bc.parse_channels(p_channels or ["push"])
        return await bc.preview(a.db, bc.parse_audience(p_audience), channels, p_phones)
    return await _run(go())


@rpc("admin_broadcast_send", admin=True)
@_db_admin
async def admin_broadcast_send(a: AdminCtx, p_title, p_body, p_channels,
                               p_audience=None, p_phones=None, p_link=None):
    return await _run(bc.start(
        a.db, admin_id=a.admin.id, title=p_title, body=p_body, link=p_link,
        channels_raw=p_channels, audience_raw=p_audience, phones_raw=p_phones))


@rpc("admin_broadcast_test", admin=True)
@_db_admin
async def admin_broadcast_test(a: AdminCtx, p_title, p_body, p_channels, p_link=None):
    return await _run(bc.send_test(
        a.db, admin_id=a.admin.id, title=p_title, body=p_body, link=p_link,
        channels_raw=p_channels))


@rpc("admin_broadcast_list", admin=True)
@_db_admin
async def admin_broadcast_list(a: AdminCtx, p_limit=20):
    return await _run(bc.list_recent(a.db, p_limit))


@rpc("admin_broadcast_control", admin=True)
@_db_admin
async def admin_broadcast_control(a: AdminCtx, p_id, p_action):
    return await _run(bc.control(a.db, admin_id=a.admin.id, bid_raw=p_id, action=p_action))
