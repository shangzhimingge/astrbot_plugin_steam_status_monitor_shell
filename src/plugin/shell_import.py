"""One-way import. The live monitor store remains authoritative after import."""
import json
import re
from pathlib import Path

from ..shared.logging import logger
from ..shared.utils.notify_session import (
    extract_group_session_id, is_sendable_group_session, is_valid_group_id,
)


def keys(raw):
    values = raw if isinstance(raw, list) else [raw]
    return list(dict.fromkeys(k.strip() for item in values if isinstance(item, str)
                              for k in item.replace("，", ",").split(",") if k.strip()))


def mapping(row):
    sid, _, target = str(row).partition("|")
    sid, target = sid.strip(), target.strip()
    session = target if is_sendable_group_session(target) else ""
    gid = extract_group_session_id(session) if session else target
    if not re.fullmatch("[0-9]{17}", sid) or not is_valid_group_id(gid):
        raise ValueError("需要 SteamID64|群号 或 SteamID64|平台:GroupMessage:会话ID")
    return sid, gid, session


def read(path):
    if not path.is_file():
        return {}
    value = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(value, dict):
        raise ValueError(path.name)
    return value


def write(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def prepare(config, directory):
    """Run before runtime config and before loading group state."""
    dest = Path(directory)
    old = dest.parent / "steam_status_monitor"
    if old == dest or config is None:
        return []
    root = Path(config.config_path).parent if getattr(config, "config_path", None) else None
    rows = []
    for name in ("astrbot_plugin_steam_status_monitor_shell", "steam_status_monitor_shell"):
        if root is None:
            break
        source = root / (name + "_config.json")
        flag = dest / (".imported_" + name)
        if flag.exists() or not source.is_file():
            continue
        cfg = read(source)
        if not cfg:
            continue
        updates = {}
        for key, default in (("fixed_poll_interval", 0), ("retry_times", 3),
                             ("detailed_poll_log", True), ("enable_failure_blacklist", True),
                             ("sgdb_api_key", "")):
            value = cfg.get(key, False if key == "enable_failure_blacklist" else default)
            if config.get(key, default) == default and type(value) is type(default):
                updates[key] = value
        pool = keys(cfg.get("steam_api_key") or cfg.get("steam_api_keys"))
        if pool and (not keys(config.get("steam_api_key")) or source == Path(config.config_path)):
            updates["steam_api_key"] = ",".join(pool)
        entries = cfg.get("steam_group_mapping") or []
        if isinstance(entries, list):
            updates["steam_group_mapping"] = list(dict.fromkeys(
                list(config.get("steam_group_mapping") or []) + [r for r in entries if isinstance(r, str)]
            ))
        before = dict(config)
        config.update(updates)
        try:
            config.save_config()
        except Exception:
            config.clear()
            config.update(before)
            raise
        flag.touch()
    if old.is_dir() and not (dest / ".shell_data_done").exists():
        groups = read(old / "steam_groups.json")
        sessions = read(old / "notify_sessions.json")
        current = read(dest / "notify_sessions.json")
        for gid, session in sessions.items():
            if is_sendable_group_session(session) and extract_group_session_id(session) == gid:
                current.setdefault(gid, session)
        if current:
            write(dest / "notify_sessions.json", current)
        for gid, ids in groups.items():
            if is_valid_group_id(gid) and isinstance(ids, list):
                rows.extend(f"{sid}|{gid}" for sid in ids)
        for file in old.glob("*.json"):
            target = dest / file.name
            if target.exists() or file.is_symlink():
                continue
            if file.name in ("achievements_cache.json", "achievement_blacklist.json") or re.fullmatch(
                r"group_[a-zA-Z0-9_-]+_(states|start_play_times|last_quit_times|pending_logs|pending_quit|recent_games)[.]json",
                file.name,
            ):
                write(target, json.loads(file.read_text(encoding="utf-8-sig")))
        if not rows and (groups or sessions):
            (dest / ".shell_data_done").touch()
    # Fresh installations should not truncate larger Shell groups to the default 20.
    if root and not (dest / "steam_groups.json").exists() and config.get("max_group_size", 20) == 20:
        counts = {}
        for row in [*rows, *(config.get("steam_group_mapping") or [])]:
            try:
                sid, gid, _ = mapping(row)
            except ValueError:
                continue
            counts.setdefault(gid, set()).add(sid)
        size = max(map(len, counts.values()), default=0)
        if size > 20 and (rows or (dest / ".imported_astrbot_plugin_steam_status_monitor_shell").exists()):
            config["max_group_size"] = size
            config.save_config()
    return rows


def import_rows(plugin, legacy=()):
    dest = Path(plugin.data_dir)
    snapshot = dest / ".shell_mapping.json"
    previous = set(read(snapshot).get("rows", []))
    configured = plugin.config.get("steam_group_mapping") or []
    done = []
    checked = []
    complete = True
    for row in [*legacy, *configured]:
        if row in previous and row not in legacy:
            done.append(row)
            continue
        try:
            sid, gid, session = mapping(row)
        except ValueError as exc:
            logger.warning(f"[Shell] 跳过无效映射：{exc}")
            continue
        result = plugin.monitor_admin.add_player(gid, sid)
        if not result.changed and result.message not in ("already exists", "already push group"):
            logger.warning(f"[Shell] 群 {gid} 导入失败: {result.message}，调整群容量后重载")
            complete = False
            continue
        if session and gid not in plugin.notify_sessions:
            plugin.notify_sessions[gid] = session
            plugin._save_notify_session()
        checked.append((sid, gid, session))
        if row in configured:
            done.append(row)
    if checked:
        groups = read(dest / "steam_groups.json")
        push = read(dest / "push_groups.json")
        sessions = read(dest / "notify_sessions.json")
        for sid, gid, session in checked:
            if sid not in groups.get(gid, []) and gid not in push.get(sid, []):
                return False
            if session and gid not in sessions:
                return False
    if legacy and complete:
        (dest / ".shell_data_done").touch()
    if set(done) != previous:
        write(snapshot, {"rows": done})
    return complete
