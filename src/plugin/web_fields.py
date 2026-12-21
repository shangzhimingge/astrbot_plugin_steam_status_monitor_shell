"""Public summaries and the write-only contract shared by chat and Dashboard."""
MASK = "******"
WRITE_ONLY = frozenset("""
    steam_api_key itad_api_key sgdb_api_key proxy_url ssl_ca_file font_pack_url
    itad_api_base steam_api_base steam_store_base sgdb_api_base
""".split())
QQ_PRIVATE = frozenset({"qq_official_secret", "qq_official_callback_url"})
# Explicit: adding a config field does not make it public by default.
READABLE = frozenset("""
    enable_failure_blacklist price_currency price_region price_compare_regions
    fixed_poll_interval smart_poll_intervals retry_times max_group_size detailed_poll_log
    enable_achievement_poll enable_steam_style enable_game_start_notify enable_game_end_notify
    enable_network_fluctuation_notify enable_user_online_notify enable_user_offline_notify
    notify_send_image notify_send_text notify_quiet_hours enable_proxy font_download_enabled
    font_download_timeout_sec cache_avatar_hours cache_avatar_frame_hours cache_cover_vertical_hours
    cache_cover_horizontal_hours game_filter_mode game_filter_ids daily_monitor_backups
    rank_push_hour rank_push_minute enable_owned_games_notify owned_games_poll_interval
    owned_games_include_free owned_games_max_per_notify owned_games_daily_budget
    owned_games_ignore_appids owned_games_grace_days owned_games_notify_style
    owned_games_auto_compact_threshold owned_games_compact_page_size owned_games_compact_max_pages
    owned_games_compact_cover_concurrency image_render_style
""".split())


def public_summary(config):
    lines = ["当前配置摘要（群聊和玩家偏好可单独覆盖）"]
    for key, label, default in (
        ("enable_game_start_notify", "开始游戏", True),
        ("enable_game_end_notify", "结束游戏", True),
        ("enable_user_online_notify", "上线", False),
        ("enable_user_offline_notify", "下线", False),
        ("enable_owned_games_notify", "游戏入库", False),
        ("enable_achievement_poll", "成就轮询", True),
    ):
        state = config.get(key, default)
        lines.append(label + "：" + ("开启" if state is True else "关闭" if state is False else "待核对"))
    return "\n".join(lines)


def presence_options(config):
    from .runtime_config import SETTINGS_SCHEMA
    if "enable_presence_image" not in SETTINGS_SCHEMA:
        return config.get("notify_send_text", True), False
    from ..shared.config_policy import presence_channels
    return presence_channels(config)


def renderer_options(plugin):
    from .runtime_config import SETTINGS_SCHEMA
    if "image_render_style" not in SETTINGS_SCHEMA:
        return {}
    from ..shared.config_policy import resolve_plugin_style
    return {"style": resolve_plugin_style(getattr(plugin, "config", None))}


def web_settings_payload(config):
    result = {k: config[k] for k in READABLE if k in config}
    result.setdefault("daily_monitor_backups", 0)
    result["write_only_fields"] = sorted(WRITE_ONLY)
    result["configured_fields"] = sorted(k for k in WRITE_ONLY if config.get(k))
    # Older clients use a fixed marker for configured keys.
    for key in result["configured_fields"]:
        if key.endswith("_key"):
            result[key] = MASK
    from .runtime_config import SETTINGS_SCHEMA
    if "enable_presence_image" in SETTINGS_SCHEMA:
        from ..shared.config_policy import config_bool
        result["enable_presence_image"] = config_bool(config, "enable_presence_image")
    return result


def resolve_private_fields(data, allowed=WRITE_ONLY):
    """Blank/old masked values preserve credentials. Clearing must be explicit."""
    patch = dict(data)
    clear = patch.pop("clear_fields", [])
    if not isinstance(clear, list) or any(not isinstance(k, str) or k not in allowed for k in clear):
        raise ValueError("不支持清空该配置项")
    for key in allowed & patch.keys():
        value = patch[key]
        if key == "steam_api_key" and isinstance(value, list):
            if not value:
                del patch[key]
            elif not all(isinstance(v, str) and v.strip() and not v.strip().startswith(MASK) for v in value):
                raise ValueError("请核对 Steam Key 列表")
            continue
        if not isinstance(value, str):
            raise ValueError("受保护的配置必须为文本")
        if not value.strip() or value.strip().startswith(MASK):
            del patch[key]
    for key in set(clear):
        if key in patch:
            raise ValueError("不能同时更新并清空同一项")
        patch[key] = ""
    return patch
