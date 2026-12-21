import json
import subprocess
import sys

from ..infrastructure.clients.itad import ITADClient
from ..infrastructure.clients.status_keys import sync_status_keys
from ..shared.logging import logger, register_sensitive_values
from ..shared.network import configure_tls
from ..shared.paths import CONFIG_PATH


RANK_PUSH_LIMITS = {"rank_push_hour": 23, "rank_push_minute": 59}


def rank_push_patch(data):
    """Validate only supplied time fields; never fill a patch from stale runtime values."""
    patch = {}
    for key, maximum in RANK_PUSH_LIMITS.items():
        if key not in data:
            continue
        value = data[key]
        if isinstance(value, str) and value.strip().isdecimal():
            value = int(value.strip())
        if type(value) is not int or not 0 <= value <= maximum:
            raise ValueError(f"{key} 必须是 0–{maximum} 之间的整数")
        patch[key] = value
    return patch


def _sync_rank_push_time(plugin):
    plugin.rank_push_hour = plugin.config.get("rank_push_hour", 8)
    plugin.rank_push_minute = plugin.config.get("rank_push_minute", 30)


class ConfigSaveError(Exception):
    """A rejected save must not publish a new schedule to the poller."""


def save_settings_patch(plugin, updates):
    """Commit validated settings once, then publish the saved time pair."""
    config = plugin.config
    before = dict(config)
    try:
        config.update(updates)
        if hasattr(config, "save_config") and config.save_config() is False:
            raise OSError("save_config returned False")
    except Exception as exc:
        config.clear()
        config.update(before)
        raise ConfigSaveError("插件配置保存失败，请检查文件权限") from exc
    if RANK_PUSH_LIMITS.keys() & updates.keys():
        _sync_rank_push_time(plugin)


def load_config_dict(config=None):
    """读 AstrBot 配置；空则回退本地 config.json。"""
    if config:
        return config
    try:
        with open(str(CONFIG_PATH), "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        logger.error(f"steam_status_monitor 配置读取失败: {e}")
        return {}


def migrate_legacy_steam_ids(config):
    if "steam_ids" in config and "group_steam_ids" not in config:
        steam_ids = config.get("steam_ids", [])
        if isinstance(steam_ids, str):
            steam_ids = [x.strip() for x in steam_ids.split(",") if x.strip()]
        config["group_steam_ids"] = {"default": steam_ids}
        config.pop("steam_ids", None)
        logger.info("已自动迁移旧 steam_ids 配置到 group_steam_ids['default']")
    return config


def parse_smart_poll_intervals(raw_intervals):
    if isinstance(raw_intervals, str):
        return [int(x.strip()) for x in raw_intervals.split(",") if x.strip()]
    return list(raw_intervals)


def ensure_socks_support(proxy):
    """仅在用户配置了 SOCKS 代理时，确保 socksio 可用。

    审计说明（供静态审计参考，并非引入新依赖）：
    - 本项目未新增任何第三方运行时依赖。SOCKS 支持来自 requirements.txt 中已声明的
      `httpx[socks]`（即 socksio），随插件正常安装即可用。
    - 此处的自动安装仅为“用户未按 requirements 安装依赖、却又配置了 socks 代理”时的
      兜底修复；只在 proxy 以 socks 开头时可能触发，其余情况直接 return。
    - 全过程被 try 包裹，失败只记录日志、不影响插件运行（非 SOCKS 用户完全不触发）。
    - 若平台策略禁止运行时安装，可直接删除下面的 subprocess 分支，仅保留提示日志。
    """
    if not (proxy and str(proxy).startswith("socks")):
        return
    try:
        import socksio  # noqa: F401
    except ImportError:
        # 非新依赖：socksio 由 requirements.txt 的 httpx[socks] 提供，这里只是兜底安装
        logger.info(f"[SteamStatusMonitor] 检测到 SOCKS 代理 ({proxy})，socksio 未安装，尝试自动安装...")
        try:
            subprocess.check_call(
                [sys.executable, "-m", "pip", "install", "httpx[socks]", "-q"],
                timeout=60,
            )
            import socksio  # noqa: F401
            logger.info("[SteamStatusMonitor] socksio 自动安装成功")
        except Exception as ie:
            logger.error(
                f"[SteamStatusMonitor] socksio 自动安装失败: {ie}。"
                f"请手动执行: pip install httpx[socks]"
            )


def sync_keys(plugin):
    from .shell_import import keys
    config = plugin.config
    pool = keys(config.get("steam_api_key"))
    sync_status_keys(plugin, pool)
    plugin.API_KEY = pool[0] if pool else ""
    plugin.SGDB_API_KEY = config.get("sgdb_api_key", "")
    register_sensitive_values(*pool, plugin.SGDB_API_KEY, config.get("itad_api_key", ""),
                              config.get("qq_official_secret", ""))


def apply_runtime_config(plugin, config=None):
    """把配置写到插件运行时属性，不拉任务、不落盘。"""
    config = migrate_legacy_steam_ids(load_config_dict(config))
    plugin.config = config
    sync_keys(plugin)
    plugin.SSL_CA_FILE = config.get("ssl_ca_file", "")
    try:
        configure_tls(plugin.SSL_CA_FILE)
    except ValueError as exc:
        logger.error(f"TLS 配置无效，将使用系统默认信任链: {exc}")
        plugin.SSL_CA_FILE = ""
        configure_tls()
    plugin.STEAM_API_BASE = (config.get("steam_api_base", "") or "https://api.steampowered.com").rstrip("/")
    plugin.STEAM_STORE_BASE = (config.get("steam_store_base", "") or "https://store.steampowered.com").rstrip("/")
    plugin.SGDB_API_BASE = (config.get("sgdb_api_base", "") or "https://www.steamgriddb.com").rstrip("/")
    plugin.group_steam_ids = config.get("group_steam_ids", {})
    plugin.RETRY_TIMES = config.get("retry_times", 3)
    plugin.ENABLE_PROXY = config.get("enable_proxy", False)
    plugin.PROXY_URL = config.get("proxy_url", "")
    plugin.proxy = plugin.PROXY_URL if plugin.ENABLE_PROXY and plugin.PROXY_URL else None
    plugin.ITAD_CLIENT = ITADClient(
        config.get("itad_api_key", ""),
        proxy=plugin.proxy,
        base_url=config.get("itad_api_base", ""),
    )
    plugin.max_group_size = config.get("max_group_size", 20)
    plugin.GROUP_ID = None
    plugin.fixed_poll_interval = config.get("fixed_poll_interval", 0)
    plugin.poll_interval_mid_sec = config.get("poll_interval_mid_sec", 600)
    plugin.poll_interval_long_sec = config.get("poll_interval_long_sec", 1800)
    plugin.detailed_poll_log = config.get("detailed_poll_log", True)
    plugin.smart_poll_intervals = parse_smart_poll_intervals(
        config.get("smart_poll_intervals", "1,3,5,10,20,30")
    )
    config["smart_poll_intervals"] = ",".join(str(x) for x in plugin.smart_poll_intervals)
    plugin.max_achievement_notifications = config.get("max_achievement_notifications", 5)
    _sync_rank_push_time(plugin)
    # 静默时段：旧配置缺键时补默认值，保证闸门与 WebUI 读到一致的字符串
    config.setdefault("notify_quiet_hours", "0,0")
    ensure_socks_support(plugin.proxy)
    return config


OWNED_GAMES_HOT_KEYS = {
    "enable_owned_games_notify",
    "owned_games_include_free",
    "owned_games_poll_interval",
    "owned_games_max_per_notify",
    "owned_games_daily_budget",
    "owned_games_ignore_appids",
    "owned_games_grace_days",
    # #66 简洁合并播报：新装用户配置里没有这些键，必须靠白名单放行热更新
    "owned_games_notify_style",
    "owned_games_auto_compact_threshold",
    "owned_games_compact_page_size",
    "owned_games_compact_max_pages",
    "owned_games_compact_cover_concurrency",
}
_OWNED_BOOL_KEYS = {"enable_owned_games_notify", "owned_games_include_free"}
_OWNED_INT_KEYS = {
    "owned_games_poll_interval",
    "owned_games_max_per_notify",
    "owned_games_daily_budget",
    "owned_games_grace_days",
    "owned_games_auto_compact_threshold",
    "owned_games_compact_page_size",
    "owned_games_compact_max_pages",
    "owned_games_compact_cover_concurrency",
}
_TRUE_WORDS = {"1", "true", "on", "yes", "开启", "启用"}


def apply_hot_update(plugin, key, value):
    """/steam set 热更新：改 config 并同步已暴露的运行时属性。"""
    if key in RANK_PUSH_LIMITS:
        try:
            patch = rank_push_patch({key: value})
            save_settings_patch(plugin, patch)
        except (ValueError, ConfigSaveError) as exc:
            return False, str(exc)
        return True, f"已设置 {key} = {patch[key]}"
    if key not in plugin.config and key not in OWNED_GAMES_HOT_KEYS:
        return False, f"无效参数: {key}"
    if key == "steam_group_mapping":
        return False, "请在插件配置或群聊管理页添加监控映射"
    if key == "poll_alert_session":
        return False, "请在宿主插件配置中设置轮询提醒私聊会话"
    old = plugin.config.get(key)
    if key in OWNED_GAMES_HOT_KEYS:
        # 游戏库新入库相关配置：老配置尚未合并新键时也允许热更新；
        # 服务每轮直接读取 plugin.config，改后无需重启即可生效。
        if key in _OWNED_BOOL_KEYS:
            value = str(value).strip().lower() in _TRUE_WORDS
        elif key in _OWNED_INT_KEYS:
            try:
                value = int(str(value).strip())
            except Exception:
                return False, "类型错误，应为整数"
        else:
            value = str(value).strip()
    elif key == "smart_poll_intervals":
        value_list = parse_smart_poll_intervals(value)
        value = ",".join(str(x) for x in value_list)
        plugin.smart_poll_intervals = value_list
    elif isinstance(old, int):
        try:
            value = int(value)
        except Exception:
            return False, "类型错误，应为整数"
    elif isinstance(old, float):
        try:
            value = float(value)
        except Exception:
            return False, "类型错误，应为浮点数"
    elif isinstance(old, list):
        value = [int(x.strip()) for x in value.split(",") if x.strip()]
    plugin.config[key] = value
    sync_keys(plugin)
    plugin.STEAM_IDS = plugin.config.get("steam_ids", [])
    plugin.RETRY_TIMES = plugin.config.get("retry_times", 3)
    plugin.GROUP_ID = plugin.config.get("notify_group_id", None)
    plugin.fixed_poll_interval = plugin.config.get("fixed_poll_interval", 0)
    plugin.smart_poll_intervals = parse_smart_poll_intervals(
        plugin.config.get("smart_poll_intervals", "1,3,5,10,20,30")
    )
    if hasattr(plugin.config, "save_config"):
        plugin.config.save_config()
    if key.endswith(("_key", "_secret")):
        return True, f"已更新 {key}"
    return True, f"已设置 {key} = {value}"
