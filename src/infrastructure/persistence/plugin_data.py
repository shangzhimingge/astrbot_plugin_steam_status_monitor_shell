from datetime import datetime, timedelta
import json
import os
from pathlib import Path
import time

from ...domain.monitoring.notification_policy import normalize_notification_overrides
from ...shared.logging import logger
from .monitor_write import (
    NOTIFICATION_OVERRIDES_FILE, MonitorWriteError, recover_monitor_files, save_monitor_json,
)
from ...shared.utils.notify_session import (
    build_group_notify_session,
    is_sendable_group_session,
    is_valid_group_id,
)

_STALE_STATE_THRESHOLD = 3600


def _unique_settings(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("重复的通知配置字段。")
    return obj


class PersistenceMixin:
    def _get_group_data_path(self, group_id, key):
        """获取分群数据文件路径"""
        return os.path.join(self.data_dir, f"group_{group_id}_{key}.json")

    def _is_group_state_stale(self, group_id, threshold=_STALE_STATE_THRESHOLD):
        """判断该群状态缓存是否为插件停止期间遗留的旧数据。"""
        try:
            path = self._get_group_data_path(group_id, "states")
            if not os.path.exists(path):
                return False
            mtime = os.path.getmtime(path)
            return mtime < self._startup_time and (time.time() - mtime) > threshold
        except Exception as e:
            logger.warning(f"[陈旧状态] 判断 states 新鲜度失败: {e} (group_id={group_id})")
            return False

    def _load_persistent_data(self):
        # 分群加载各群的状态数据
        legacy_start_play_times = {}
        legacy_pending_quit = {}
        for group_id in self.group_steam_ids:
            try:
                path = self._get_group_data_path(group_id, "states")
                if os.path.exists(path):
                    with open(path, "r", encoding="utf-8") as f:
                        self.group_last_states[group_id] = json.load(f)
            except Exception as e:
                logger.warning(f"加载 group_last_states 失败: {e} (group_id={group_id})")
            try:
                path = self._get_group_data_path(group_id, "start_play_times")
                if os.path.exists(path):
                    with open(path, "r", encoding="utf-8") as f:
                        legacy_start_play_times[group_id] = json.load(f)
            except Exception as e:
                logger.warning(f"加载旧 start_play_times 失败: {e} (group_id={group_id})")
            try:
                path = self._get_group_data_path(group_id, "last_quit_times")
                if os.path.exists(path):
                    with open(path, "r", encoding="utf-8") as f:
                        self.group_last_quit_times[group_id] = json.load(f)
            except Exception as e:
                logger.warning(f"加载 group_last_quit_times 失败: {e} (group_id={group_id})")
            try:
                path = self._get_group_data_path(group_id, "pending_logs")
                if os.path.exists(path):
                    with open(path, "r", encoding="utf-8") as f:
                        self.group_pending_logs[group_id] = json.load(f)
            except Exception as e:
                logger.warning(f"加载 group_pending_logs 失败: {e} (group_id={group_id})")
            try:
                path = self._get_group_data_path(group_id, "pending_quit")
                if os.path.exists(path):
                    with open(path, "r", encoding="utf-8") as f:
                        legacy_pending_quit[group_id] = json.load(f)
            except Exception as e:
                logger.warning(f"加载旧 pending_quit 失败: {e} (group_id={group_id})")
            try:
                path = self._get_group_data_path(group_id, "recent_games")
                if os.path.exists(path):
                    with open(path, "r", encoding="utf-8") as f:
                        self.group_recent_games[group_id] = json.load(f)
            except Exception as e:
                logger.warning(f"加载 group_recent_games 失败: {e} (group_id={group_id})")
        session_path = os.path.join(self.data_dir, "playing_sessions.json")
        has_session_store = os.path.exists(session_path)
        try:
            if has_session_store:
                with open(session_path, "r", encoding="utf-8") as f:
                    self.session_service.load(json.load(f))
        except Exception as e:
            logger.warning(f"加载 playing_sessions 失败: {e}")
        # 旧 pending_quit/start_play_times 只允许在首次升级时迁移一次。
        # playing_sessions.json 一旦存在就是唯一数据源，否则旧文件中的 notified=false
        # 会在每次重启时把已结算会话重新复活并重复发送结束卡。
        if not has_session_store:
            self.session_service.hydrate_from_legacy(
                pending_all=legacy_pending_quit,
                start_all=legacy_start_play_times,
                last_all=self.group_last_states,
            )
            save_monitor_json(self, "playing_sessions.json", self.session_service.dump())
        # 在线起始时间（presence）：离线推送"本次在线"时长的数据源，跨重启保持计时
        online_since = self._load_plain_json("presence_online_since.json")
        self._presence_online_since = (
            {str(key): value for key, value in online_since.items() if isinstance(value, (int, float))}
            if isinstance(online_since, dict)
            else {}
        )
        # 下线防抖待定（presence）：180 秒确认窗内重启不丢，重启后由主循环继续结算
        pending = self._load_plain_json("presence_pending_offline.json")
        self._presence_pending_offline = (
            {str(key): value for key, value in pending.items() if isinstance(value, dict)}
            if isinstance(pending, dict)
            else {}
        )

    def _load_plain_json(self, filename, default=None):
        """加载 data 目录下的全局 JSON 文件；缺失/损坏返回 default。"""
        path = os.path.join(self.data_dir, filename)
        try:
            if os.path.exists(path):
                with open(path, "r", encoding="utf-8") as f:
                    return json.load(f)
        except Exception as e:
            logger.warning(f"加载 {filename} 失败: {e}")
        return {} if default is None else default

    def _save_plain_json(self, filename, data):
        """保存 data 目录下的全局 JSON 文件。"""
        try:
            save_monitor_json(self, filename, data)
        except MonitorWriteError as exc:
            if getattr(self, "_monitor_batch", None) is not None:
                raise
            # Periodic saves remain best-effort and retry on the next flush.
            self._data_dirty = True
            logger.warning(f"保存 {filename} 失败: {exc}")

    def _save_presence_state(self):
        """立即写入 presence 两个小文件；不经过 300 秒节流。"""
        self._save_plain_json(
            "presence_online_since.json",
            getattr(self, "_presence_online_since", {}),
        )
        self._save_plain_json(
            "presence_pending_offline.json",
            getattr(self, "_presence_pending_offline", {}),
        )

    def _save_persistent_data(self, force=False):
        '''分群保存各群的状态数据。
        - force=True 或距上次保存超过 _save_interval 才真正落盘
        - 否则只标记脏位，由主循环周期性 flush
        '''
        if not force and (time.time() - self._last_save_time) < getattr(self, '_save_interval', 300):
            self._data_dirty = True
            return
        batch = getattr(self, "_monitor_batch", None)
        if batch is None:
            self._data_dirty = False
            self._last_save_time = time.time()
        # A deleted group can be added back later. Clear its previous state
        # in the same commit so it cannot revive an already migrated session.
        retired = batch.initial_groups - self.group_steam_ids.keys() if batch else set()
        for gid in (*self.group_steam_ids, *sorted(retired)):
            for key, values, default in (
                ("states", self.group_last_states, {}),
                ("last_quit_times", self.group_last_quit_times, {}),
                ("pending_logs", self.group_pending_logs, {}),
                ("recent_games", self.group_recent_games, []),
            ):
                if gid in retired and not os.path.exists(self._get_group_data_path(gid, key)):
                    continue
                self._save_plain_json(f"group_{gid}_{key}.json", default if gid in retired else values.get(gid, default))
        try:
            self._save_plain_json("playing_sessions.json", self.session_service.dump())
        except Exception as exc:
            if batch is not None:
                raise
            self._data_dirty = True
            logger.warning(f"保存 playing_sessions 失败: {type(exc).__name__}")
        self._save_presence_state()
        if batch is not None:
            # History is unrelated to monitor edits; leave its periodic flush scheduled.
            return
        # 保存游玩时长记录（全局，不分群）
        try:
            self._save_play_records()
        except Exception as e:
            logger.warning(f"保存 play_records 失败: {e}")
        # 保存 session 记录（甘特图/热力图数据源）
        try:
            self._save_session_records()
        except Exception as e:
            logger.warning(f"保存 session_records 失败: {e}")

    def _load_notify_session(self):
        path = os.path.join(self.data_dir, "notify_sessions.json")
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    self.notify_sessions = json.load(f)
                logger.info(f"[SteamStatusMonitor] 已加载 notify_sessions: {self.notify_sessions}")
            except Exception as e:
                logger.warning(f"加载 notify_sessions 失败: {e}")
                self.notify_sessions = {}
        else:
            self.notify_sessions = {}
        self._sanitize_notify_sessions()

    def _save_notify_session(self):
        if hasattr(self, "notify_sessions"):
            save_monitor_json(self, "notify_sessions.json", self.notify_sessions)

    def _record_platform_id(self, event):
        """从消息事件中提取并缓存平台ID，用于WebUI自动构造通知目标"""
        if self._platform_id:
            return
        self._platform_id = event.unified_msg_origin.split(":")[0]
        self._auto_fill_notify_sessions()

    def _auto_fill_notify_sessions(self):
        """为WebUI添加的群（有群有ID但无notify_sessions）自动构造通知目标"""
        if not self._platform_id:
            return
        if not hasattr(self, 'notify_sessions'):
            self.notify_sessions = {}
        filled = 0
        group_ids = set(getattr(self, 'group_steam_ids', {}) or {})
        for targets in (getattr(self, 'push_groups', {}) or {}).values():
            group_ids.update(str(gid) for gid in (targets or []))
        for gid in group_ids:
            if not is_valid_group_id(gid):
                continue
            current = self.notify_sessions.get(gid)
            if is_sendable_group_session(current):
                continue
            self.notify_sessions[gid] = build_group_notify_session(self._platform_id, gid)
            filled += 1
        if filled:
            self._save_notify_session()
            logger.info(f"[WebUI自动投递] 已为 {filled} 个群补全通知目标")

    def _sanitize_notify_sessions(self):
        sessions = getattr(self, "notify_sessions", {}) or {}
        cleaned = {}
        dropped = []
        for gid, session in sessions.items():
            if is_valid_group_id(gid) and is_sendable_group_session(session):
                cleaned[str(gid)] = session
            else:
                dropped.append(gid)
        self.notify_sessions = cleaned
        if dropped:
            logger.warning("已丢弃无效 notify_sessions: %s", dropped)
            self._save_notify_session()

    def _sanitize_group_steam_ids(self):
        groups = getattr(self, "group_steam_ids", {}) or {}
        cleaned = {}
        dropped = []
        for gid, steam_ids in groups.items():
            if is_valid_group_id(gid):
                cleaned[str(gid)] = steam_ids
            else:
                dropped.append(gid)
        if dropped:
            self.monitor_state.group_steam_ids = cleaned
            logger.warning("已丢弃无效监控群: %s", dropped)
            self._save_group_steam_ids()

    def _load_group_steam_ids(self):
        """从 steam_groups.json 加载所有群的 SteamID 列表"""
        recover_monitor_files(self.data_dir)
        path = os.path.join(self.data_dir, "steam_groups.json")
        groups = {}
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    groups = json.load(f)
                logger.info(f"[SteamStatusMonitor] 已加载 steam_groups.json: {groups}")
            except Exception as e:
                logger.warning(f"加载 steam_groups.json 失败: {e}")
        self.monitor_state.group_steam_ids = groups
        self._sanitize_group_steam_ids()

    def _save_group_steam_ids(self):
        save_monitor_json(self, "steam_groups.json", self.monitor_state.group_steam_ids)

    def _get_push_groups_path(self):
        """获取 push_groups.json 文件路径"""
        return os.path.join(self.data_dir, "push_groups.json")

    def _load_push_groups(self):
        """加载 SteamID -> 群号列表 的推送映射"""
        path = self._get_push_groups_path()
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    self.push_groups = json.load(f)
            except Exception as e:
                logger.warning(f"加载 push_groups.json 失败: {e}")
        else:
            self.push_groups = {}

    def _save_push_groups(self):
        save_monitor_json(self, "push_groups.json", self.push_groups)

    def _get_group_switches_path(self):
        return os.path.join(self.data_dir, "group_switches.json")

    def _load_group_switches(self):
        """加载各群监控/成就开关。缺省为开启，避免旧数据把群误关。"""
        path = self._get_group_switches_path()
        monitor = {}
        achievement = {}
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    payload = json.load(f) or {}
                monitor = {
                    str(gid): bool(enabled)
                    for gid, enabled in (payload.get("monitor") or {}).items()
                    if is_valid_group_id(gid)
                }
                achievement = {
                    str(gid): bool(enabled)
                    for gid, enabled in (payload.get("achievement") or {}).items()
                    if is_valid_group_id(gid)
                }
            except Exception as e:
                logger.warning(f"加载 group_switches.json 失败: {e}")
        self.group_monitor_enabled = monitor
        self.group_achievement_enabled = achievement

    def _save_group_switches(self):
        payload = {
            "monitor": {
                str(gid): bool(enabled)
                for gid, enabled in (getattr(self, "group_monitor_enabled", {}) or {}).items()
                if is_valid_group_id(gid)
            },
            "achievement": {
                str(gid): bool(enabled)
                for gid, enabled in (getattr(self, "group_achievement_enabled", {}) or {}).items()
                if is_valid_group_id(gid)
            },
        }
        save_monitor_json(self, "group_switches.json", payload)

    def _load_notification_overrides(self):
        """不回写旧数据；损坏或读取失败时禁止后续整表覆盖原文件。"""
        path = Path(self.data_dir) / NOTIFICATION_OVERRIDES_FILE
        self._notification_overrides_readonly = False
        try:
            if path.is_symlink():
                raise ValueError("通知配置路径异常。")
            with path.open(encoding="utf-8") as stream:
                raw = json.load(stream, object_pairs_hook=_unique_settings)
            if not isinstance(raw, dict):
                raise ValueError("通知配置格式异常。")
        except FileNotFoundError:
            self.notification_overrides = {}
        except (OSError, ValueError, RecursionError):
            self.notification_overrides = getattr(self, "notification_overrides", {})
            self._notification_overrides_readonly = True
            logger.warning("通知配置读取失败，保留原有偏好。请检查文件格式及权限后重载。")
        else:
            try:
                self.notification_overrides = normalize_notification_overrides(raw)
            except ValueError:
                self.notification_overrides = normalize_notification_overrides(raw, strict=False)
                self._notification_overrides_readonly = True
                logger.warning("通知配置存在无效字段，已按上层偏好继承。请修复文件后重载。")

    def _save_notification_overrides(self):
        if getattr(self, "_notification_overrides_readonly", True):
            raise MonitorWriteError("通知配置未完整加载，请检查文件格式及权限后重载。")
        payload = normalize_notification_overrides(self.notification_overrides)
        save_monitor_json(self, NOTIFICATION_OVERRIDES_FILE, payload)

    # ========== 排行榜功能：游玩时长记录持久化 ==========

    def _load_play_records(self):
        """加载游玩时长记录"""
        path = os.path.join(self.data_dir, "play_records.json")
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    self.play_records = json.load(f)
            except Exception as e:
                logger.warning(f"加载 play_records.json 失败: {e}")
                self.play_records = {}
        else:
            self.play_records = {}

    def _save_play_records(self):
        """保存游玩时长记录，并自动清理超过30天的旧记录"""
        if not hasattr(self, 'play_records'):
            return
        cutoff_date = (datetime.now() - timedelta(days=30)).strftime("%Y-%m-%d")
        cleaned = {}
        for date_str, data in self.play_records.items():
            if date_str >= cutoff_date:
                cleaned[date_str] = data
        self.play_records = cleaned
        path = os.path.join(self.data_dir, "play_records.json")
        try:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(self.play_records, f, ensure_ascii=False)
        except Exception as e:
            logger.warning(f"保存 play_records.json 失败: {e}")

    # ========== Session 游玩记录（甘特图/热力图数据源）==========

    def _load_session_records(self):
        """加载 session 级别的游玩记录"""
        path = os.path.join(self.data_dir, "session_records.json")
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    self.session_records = json.load(f)
            except Exception as e:
                logger.warning(f"加载 session_records.json 失败: {e}")
                self.session_records = {}
        else:
            self.session_records = {}

    def _save_session_records(self):
        """保存 session 记录，自动清理超过90天的旧数据"""
        if not hasattr(self, "session_records"):
            return
        cutoff_date = (datetime.now() - timedelta(days=90)).strftime("%Y-%m-%d")
        cleaned = {}
        for sid, sessions in self.session_records.items():
            cleaned[sid] = [s for s in sessions if s.get("date", "") >= cutoff_date]
        self.session_records = cleaned
        path = os.path.join(self.data_dir, "session_records.json")
        try:
            with open(path, "w", encoding="utf-8") as f:
                json.dump(self.session_records, f, ensure_ascii=False)
        except Exception as e:
            logger.warning(f"保存 session_records.json 失败: {e}")

    def _record_session(self, sid, gameid, game_name, start_time, end_time, duration_min, group_id):
        """记录单次游玩 session（在游戏退出确认后调用）。"""
        ranking = getattr(self, "ranking_service", None)
        if ranking is not None:
            ranking.record_session(sid, gameid, game_name, start_time, end_time, duration_min, group_id)
            return
        if duration_min <= 0 or not gameid:
            return
        date_str = self._get_day_key(0)
        start_timestamp = int(start_time) if start_time else 0
        end_timestamp = int(end_time) if end_time else 0
        session_id = f"{date_str}_{start_timestamp}_{gameid}"
        sessions = self.session_records.setdefault(str(sid), [])
        if any(item.get("session_id") == session_id for item in sessions):
            return
        sessions.append({
            "session_id": session_id,
            "gameid": str(gameid),
            "game_name": str(game_name),
            "start_time": start_timestamp,
            "end_time": end_timestamp,
            "duration_min": round(float(duration_min), 2),
            "date": date_str,
            "group_id": str(group_id),
        })
        self._session_dirty = True

    def _get_day_key(self, offset_days=0):
        ranking = getattr(self, "ranking_service", None)
        if ranking is not None:
            return ranking.day_key(offset_days)
        current = datetime.now()
        if current.hour < 4:
            current = current - timedelta(days=1)
        current = current + timedelta(days=offset_days)
        return current.strftime("%Y-%m-%d")

    # ========== QQ-SteamID 绑定系统 ==========

    def _load_bind_data(self):
        """加载QQ-SteamID绑定数据"""
        path = os.path.join(self.data_dir, "bind_data.json")
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    self._bind_data = json.load(f)
            except Exception as e:
                logger.warning(f"加载 bind_data.json 失败: {e}")
                self._bind_data = {}
        else:
            self._bind_data = {}

    def _save_bind_data(self):
        save_monitor_json(self, "bind_data.json", self._bind_data)

    def _resolve_bind_name(self, sid, steam_name=None):
        """根据绑定表返回显示名：自定义备注 > QQ昵称 > Steam原始名"""
        bind_data = getattr(self, '_bind_data', {})
        for qq, info in bind_data.items():
            if info.get("sid") == str(sid):
                nick = info.get("nickname", "")
                if nick and nick != "*":
                    return nick
                break
        return steam_name or str(sid)

    def _load_rank_push_groups(self):
        """加载开启了每日排行榜推送的群列表及 rank_push_all 标志"""
        self._last_rank_push_date = None
        path = os.path.join(self.data_dir, "rank_push_groups.json")
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    raw = json.load(f)
                if isinstance(raw, dict):
                    self._last_rank_push_date = raw.get("last_date")
                    self.rank_push_groups = raw.get("groups", [])
                    self.rank_push_all = raw.get("all", False) is True
                elif isinstance(raw, list):
                    # 兼容旧格式（纯列表）
                    self.rank_push_groups = raw
                    self.rank_push_all = False
                else:
                    self.rank_push_groups = []
                    self.rank_push_all = False
                if not isinstance(self.rank_push_groups, list):
                    raise ValueError("订阅列表格式异常")
                self.rank_push_groups = list(dict.fromkeys(
                    str(gid).strip() for gid in self.rank_push_groups if is_valid_group_id(gid)
                ))
            except Exception as e:
                logger.warning(f"加载 rank_push_groups.json 失败: {e}")
                self.rank_push_groups = []
                self.rank_push_all = False
        else:
            self.rank_push_groups = []
            self.rank_push_all = False

    def _save_rank_push_groups(self):
        """保存开启了每日排行榜推送的群列表及 rank_push_all 标志"""
        save_monitor_json(self, "rank_push_groups.json", {
            "groups": self.rank_push_groups, "all": getattr(self, "rank_push_all", False),
            "last_date": getattr(self, "_last_rank_push_date", None),
        })
