import json
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock

import pytest

from src.presentation.web.admin_api import WebAdminAPI
from src.presentation.web.group_names import resolve_names


def plugin(platforms, sessions):
    return NS(
        group_steam_ids={gid: [] for gid in sessions},
        notify_sessions=sessions,
        context=NS(get_platform_inst=platforms.get,
                   platform_manager=NS(platform_insts=list(platforms.values()))),
    )


@pytest.mark.asyncio
async def test_onebot_auto_and_refresh():
    call = AsyncMock(side_effect=[{"group_name": "一群"}, {"data": {"group_name": "改名"}}])
    p = plugin({"bot": NS(get_client=lambda: NS(call_action=call))},
               {"123": "bot:GroupMessage:42_123"})
    api = WebAdminAPI(p, admin_service=NS())
    for query, expected in [({}, "一群"), ({}, "一群"), ({"refresh": "1"}, "改名")]:
        response = await api._api_groups_names(NS(query=query))
        assert json.loads(response.body)["group_names"] == {"123": expected}
    assert call.await_count == 2
    call.assert_awaited_with("get_group_info", group_id=123, self_id="42", no_cache=True)


@pytest.mark.asyncio
async def test_names_isolate_platforms_and_failures():
    native = NS(get_group_info=AsyncMock(return_value=NS(group_name="OpenID 群")))
    failing = NS(bot=NS(call_action=AsyncMock(side_effect=TimeoutError())))
    p = plugin({"official": native, "other": failing},
               {"abc_1234": "official:GroupMessage:abc_1234",
                "123": "other:GroupMessage:0_123", "456": ""})
    assert await resolve_names(p) == {"abc_1234": "OpenID 群"}
    native.get_group_info.assert_awaited_once_with("abc_1234")
    failing.bot.call_action.assert_awaited_once_with("get_group_info", group_id=123)


@pytest.mark.asyncio
async def test_unbound_and_shell_adapter_type():
    client = NS(call_action=AsyncMock(return_value={"group_name": "示例群"}))
    platform = NS(bot=client, meta=lambda: NS(name="aiocqhttp"))
    p = plugin({"custom": platform}, {"123": "", "456": "aiocqhttp:GroupMessage:456"})
    assert await resolve_names(p) == {"123": "示例群", "456": "示例群"}
    assert p.notify_sessions["123"] == ""
    p.context.platform_manager.platform_insts.append(platform)
    assert await resolve_names(p) == {}
