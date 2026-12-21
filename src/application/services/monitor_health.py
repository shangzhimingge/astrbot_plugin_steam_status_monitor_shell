"""监控关系只读诊断。仅输出问题代码、有效群/玩家标识和容量数字。"""

from collections import Counter, defaultdict

from ...shared.utils.notify_session import bound_group_platform, is_valid_group_id


def _valid_player(sid):
    return len(sid) == 17 and sid.isascii() and sid.isdigit()


def build_monitor_health(plugin, membership):
    """消费 promotion_membership 的完整账号目录；不查网络、不修复或写回状态。

    不使用 MonitorGroups 的展示索引：它会合并重复边，并只保留首个主群。
    """
    issues = []
    sizes = {}
    owners = defaultdict(set)
    players = set()

    def report(code, **details):
        issues.append({"code": code, **details})

    def relations(mapping):
        if not isinstance(mapping, dict):
            report("invalid_relationships")
            return
        for key, values in mapping.items():
            if not isinstance(values, (list, tuple)):
                report("invalid_relationships")
                continue
            yield str(key), values

    state = getattr(plugin, "monitor_state", plugin)
    for gid, ids in relations(state.group_steam_ids):
        if not is_valid_group_id(gid):
            report("invalid_group")
            continue
        # 与 plan_successors 一致：原始主群列表占用槽位，分发不占用。
        sizes[gid] = len(ids)
        for sid, count in Counter(map(str, ids)).items():
            if not _valid_player(sid):
                report("invalid_player", group_id=gid)
                continue
            owners[sid].add(gid)
            players.add(sid)
            if count > 1:
                report("duplicate_primary", group_id=gid, steamid=sid)

    for sid, groups in owners.items():
        if len(groups) > 1:
            for gid in sorted(groups):
                report("multiple_primaries", group_id=gid, steamid=sid)

    for sid, targets in relations(getattr(plugin, "push_groups", {})):
        if not _valid_player(sid):
            report("invalid_player")
            continue
        for gid, count in Counter(map(str, targets)).items():
            if not is_valid_group_id(gid):
                report("invalid_group", steamid=sid)
                continue
            sizes.setdefault(gid, 0)
            players.add(sid)
            if count > 1:
                report("duplicate_push", group_id=gid, steamid=sid)
            if sid not in owners:
                report("orphan_push", group_id=gid, steamid=sid)
            elif gid in owners[sid]:
                report("primary_as_push", group_id=gid, steamid=sid)

    sessions = getattr(plugin, "notify_sessions", {}) or {}
    enabled = getattr(plugin, "group_monitor_enabled", {}) or {}
    limit = plugin.max_group_size
    if type(limit) is not int or limit < 1:
        report("invalid_capacity")
        limit = None

    for gid, size in sizes.items():
        if not enabled.get(gid, True):
            report("disabled", group_id=gid)
        if limit is not None and size >= limit:
            code = "capacity_full" if size == limit else "capacity_exceeded"
            report(code, group_id=gid, size=size, limit=limit)

        platform = bound_group_platform(sessions.get(gid), gid)
        if not platform:
            report("invalid_session", group_id=gid)
            continue
        joined = membership.get(platform)
        if joined is None:
            report("directory_unknown", group_id=gid)
        elif gid not in joined:
            report("left_group", group_id=gid)

    return {"group_count": len(sizes), "player_count": len(players), "issues": issues}
