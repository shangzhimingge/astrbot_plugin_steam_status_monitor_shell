"""Dashboard-only maintenance batches. No file paths or arbitrary config patches."""
import hashlib
import json
import secrets
import time

from ...application.services.monitor_backup import decode_backup, decode_monitor_object
from ...application.services.monitor_health import apply_repairs, repair_plan
from ...domain.monitoring.notification_policy import normalize_notification_overrides
from ...infrastructure.persistence.monitor_backup_store import MonitorBackupStore
from ...infrastructure.persistence.monitor_write import monitor_batch
from ...plugin.runtime_config import SETTINGS_SCHEMA, publish_patch, validated_patch
from ...shared.utils.notify_session import is_valid_group_id
from .group_names import group_directory


# Explicit allow-list: no credentials, URLs, file names, user mappings or access controls.
PORTABLE = frozenset("""
    retry_times max_group_size fixed_poll_interval detailed_poll_log smart_poll_intervals
    rank_push_hour rank_push_minute enable_failure_blacklist notify_quiet_hours
    enable_game_start_notify enable_game_end_notify enable_owned_games_notify
    owned_games_poll_interval owned_games_notify_style daily_monitor_backups
""".split()) & SETTINGS_SCHEMA.keys()


def _digest(value):
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest()


def preferences(p):
    if getattr(p, "_notification_overrides_readonly", True):
        raise ValueError
    return {"notifications": normalize_notification_overrides(p.notification_overrides),
            "groups": list(p.rank_push_groups), "global": p.rank_push_all}


def settings(p):
    result = {}
    for key in sorted(PORTABLE):
        value = p.config.get(key, SETTINGS_SCHEMA[key]["default"])
        # Do not include arbitrary strings saved under an invalid numeric or switch field.
        kind = SETTINGS_SCHEMA[key]["type"]
        if (kind == "int" and type(value) is not int) or (kind == "bool" and type(value) is not bool):
            raise ValueError
        result[key] = value
    return result


def export_settings(p):
    body = {"format": "steam-settings-v1", "settings": settings(p), "delivery": preferences(p)}
    return {**body, "sha256": _digest(body)}


def configuration_plan(p, kind, raw):
    data = decode_monitor_object(raw.encode())
    if (data.pop("sha256", "") != _digest(data) or data.get("format") != "steam-settings-v1"
            or data.keys() != {"format", "settings", "delivery"}):
        raise ValueError
    target = data[kind]
    if not isinstance(target, dict):
        raise ValueError
    if kind == "settings":
        if not target.keys() <= PORTABLE:
            raise ValueError
        before = settings(p)
        target = validated_patch(target)
        if target.get("max_group_size", p.max_group_size) < max(map(len, p.group_steam_ids.values()), default=0):
            raise ValueError
        lines = [f"{k}：{before[k]} → {v}" for k, v in target.items() if before[k] != v]
    else:
        before = preferences(p)
        if (target.keys() != before.keys() or type(target["global"]) is not bool
                or not isinstance(target["groups"], list)
                or not all(isinstance(g, str) and is_valid_group_id(g) for g in target["groups"])
                or len(set(target["groups"])) != len(target["groups"])):
            raise ValueError
        target["notifications"] = normalize_notification_overrides(target["notifications"])
        lines = []
        if before["groups"] != target["groups"]:
            lines.append(f"订阅群：{before['groups']} → {target['groups']}")
        if before["global"] != target["global"]:
            lines.append("榜单范围 → " + ("全局" if target["global"] else "分群"))
        old, new = before["notifications"], target["notifications"]
        for gid in sorted(old.keys() | new.keys()):
            if old.get(gid) != new.get(gid):
                lines.append(f"群 {gid} 偏好：{old.get(gid, {})} → {new.get(gid, {})}")
    return before, target, lines


def restore_delivery(p, target):
    with monitor_batch(p) as batch:
        p.rank_push_groups = target["groups"]
        p.rank_push_all = target["global"]
        p.notification_overrides = target["notifications"]
        batch.save(p._save_rank_push_groups)
        batch.save(p._save_notification_overrides)


async def maintenance(api, username, data):
    p = api.plugin
    kind = data.get("kind")
    if kind == "history":
        return {"history": getattr(p, "_monitor_history", [])}
    if kind == "export":
        return {"file": export_settings(p)}
    if kind in ("download", "upload"):
        store = MonitorBackupStore(p.data_dir)
        if kind == "download":
            return {"file": store.load(data["id"], max_group_size=p.max_group_size)}
        body = decode_backup(data["raw"].encode(), max_group_size=p.max_group_size)
        return {"backup": store.create(body["payload"], max_group_size=p.max_group_size)}
    if kind == "repair":
        directory = await group_directory(p, refresh=True, include_names=False)
        target, lines = repair_plan(p, directory)
        before = [p.group_steam_ids, p.push_groups, p.notify_sessions]
    elif kind in ("settings", "delivery"):
        before, target, lines = configuration_plan(p, kind, data["raw"])
    else:
        raise ValueError
    revision = _digest([kind, before, target])
    if "token" not in data:
        token = secrets.token_hex(16)
        api._maintenance_tickets[username] = (token, time.monotonic() + 180, revision)
        return {"token": token, "lines": lines}
    ticket = api._maintenance_tickets.pop(username, None)
    if (not ticket or data["token"] != ticket[0] or time.monotonic() >= ticket[1]
            or revision != ticket[2] or not lines or data.get("confirmed") is not True):
        raise ValueError
    if kind == "repair":
        apply_repairs(p, target)
    elif kind == "delivery":
        restore_delivery(p, target)
    else:
        publish_patch(p, target)
    api._invalidate_statistics_cache()
    return {"ok": True, "count": len(lines)}
