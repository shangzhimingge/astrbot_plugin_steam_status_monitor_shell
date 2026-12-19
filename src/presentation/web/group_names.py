"""Resolve display names without changing notification routing."""
import asyncio
import inspect

from ...shared.logging import logger


def _platform(plugin, session):
    context = plugin.context
    platform_id = session.partition(":")[0]
    if platform_id:
        bound = context.get_platform_inst(platform_id)
        if bound is not None:
            return bound
    # Without a binding never guess between different accounts.
    manager = getattr(context, "platform_manager", None)
    candidates = list(getattr(manager, "platform_insts", ()) or ())
    if platform_id:
        # Older Shell bindings sometimes store the adapter type instead of its instance ID.
        candidates = [p for p in candidates if callable(getattr(p, "meta", None))
                      and getattr(p.meta(), "name", None) == platform_id]
    return candidates[0] if len(candidates) == 1 else None


async def _lookup(platform, gid, session, refresh):
    direct = getattr(platform, "get_group_info", None)
    if callable(direct):
        info = direct(gid)
    elif gid.isascii() and gid.isdigit():
        getter = getattr(platform, "get_client", None)
        client = getter() if callable(getter) else getattr(platform, "bot", None)
        action = getattr(client, "call_action", None)
        kwargs = {"group_id": int(gid)}
        if refresh:
            kwargs["no_cache"] = True
        if callable(action):
            account, sep, target = session.rsplit(":", 1)[-1].partition("_")
            if sep and target == gid and account.isdigit() and int(account):
                kwargs["self_id"] = account
            info = action("get_group_info", **kwargs)
        elif callable(getattr(client, "get_group_info", None)):
            info = client.get_group_info(**kwargs)
        else:
            return None
    else:
        return None
    if inspect.isawaitable(info):
        info = await info
    if isinstance(info, dict):
        info = info.get("data", info)
    name = info.get("group_name") if isinstance(info, dict) else getattr(info, "group_name", None)
    return name.strip() if isinstance(name, str) else None


async def resolve_names(plugin, refresh=False):
    sessions = getattr(plugin, "notify_sessions", {}) or {}
    names = {}
    limit = asyncio.Semaphore(4)

    async def resolve(gid):
        session = sessions.get(gid, "")
        try:
            platform = _platform(plugin, session)
            if platform is None:
                return
            async with limit:
                name = await asyncio.wait_for(_lookup(platform, gid, session, refresh), 3)
            if name:
                names[gid] = name
        except Exception as exc:
            logger.debug(f"群 {gid} 名称查询失败：{type(exc).__name__}")

    tasks = [asyncio.create_task(resolve(str(gid))) for gid in plugin.group_steam_ids]
    if tasks:
        try:
            await asyncio.wait(tasks, timeout=6)
        finally:
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
    return names
