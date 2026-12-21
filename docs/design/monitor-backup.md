# 监控关系备份与恢复（快照 v1）

备份回答的是“谁由哪个群监控、向哪些群分发、使用哪些开关和绑定”。恢复以备份中的关系为目标，**替换而非追加**；不把机器人的游戏进度倒回备份时刻。

## 持久化与回滚

- [PersistenceMixin](../../src/infrastructure/persistence/plugin_data.py) 从各自的 JSON 文件加载关系。部分读取失败会回退为空值，加载时还可能清理无效项并写回；预览不能调用这些加载器，也不能把读取失败当成空快照。
- [monitor_write](../../src/infrastructure/persistence/monitor_write.py) 用同目录临时文件、刷新、`fsync`、`os.replace` 原子替换单文件。多文件变更先序列化，有至少两个实际变化时记录旧字节或原文件不存在，再依次替换。失败时恢复，回滚中断则保留日志、阻止新写入。[启动入口](../../src/plugin/steam_status_monitor.py) 在 Shell 迁移前调用 `recover_monitor_files`。这是可恢复的批次，不是多文件同时可见的原子替换。
- 同步 `monitor_batch` 还可回滚内存、合并保存并延后任务清理。成功后删除的 `.monitor-rollback.json` **不是**管理员可选的备份；提交后清理失败也不是写入回滚。旧目录迁移、成就黑名单备份均不能替代监控快照。

## v1 范围

从同一时点的已提交状态按下表投影，不遍历数据目录、不复制整个插件对象。键名是逻辑字段，不接受客户端提供的文件名。

| 快照字段 | 对应持久化文件 | 内容与边界 |
| --- | --- | --- |
| `groups` | `steam_groups.json` | 群 ID → 有序的主监控 SteamID 列表，保留手动空群。 |
| `routes` | `push_groups.json` | SteamID → 有序的分发群列表；保留仅作分发的群，不为其新增主轮询。 |
| `sessions` | `notify_sessions.json` | 上述主群及分发群已有的群投递会话，不含登录会话。缺失时提示，不从其他账号猜测。 |
| `switches` | `group_switches.json` | 上述群显式设置的 `monitor`、`achievement` 布尔值，区分缺省和关闭。 |
| `bindings` | `bind_data.json` | 仅监控玩家的账号绑定和备注，值只含 `sid`、`nickname`，保留 `__remark:<sid>` 形式的纯备注。 |

会话、开关和绑定只替换新旧监控范围内的记录。范围外记录原样保留；若新绑定键或投递账号与既有范围外记录冲突，拒绝而非覆盖。预览须列出移除的群、停止监控、切主、分发增删、投递变更、开关及绑定影响，包括恢复为空的情况。

**排除**：插件和宿主配置、密钥、代理、权限、日志、[通知偏好](notification-policy.md)、统计与排行订阅、游玩历史、成就数据、游戏库、头像等缓存；排除实时游戏会话、在线防抖、分群运行状态、轮询任务和计时器。也不复制草稿、回滚日志、备份本身、[Shell 导入](../../src/plugin/shell_import.py)配置与进度标志。重载仍遵循原有增量导入规则，不主动重放已导入行。

## 格式与校验

1. 单个 UTF-8 JSON 对象，固定字段 `format`（`steam-monitor-relations`）、`version`（严格整数 1）、`created_at`（UTC，精确到秒，末尾 Z）、`payload`（上表五项齐全）、`sha256`。版本独立于插件版本。拒绝过大、重复键、非有限数、缺项、未知字段、格式错误及未支持版本；不做宽松转换或部分导入。
2. 除 `sha256` 外的整个对象用 `json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)` 编码为 UTF-8，无 BOM、无尾换行；保留数组顺序。摘要为 SHA-256 小写十六进制。摘要只检测内容变化，不代替身份校验。另对规范化的当前 `payload` 计算基线摘要，不含创建时间。
3. 先验证原始结构，再复用[会话校验](../../src/shared/utils/notify_session.py)和[健康检查](../../src/application/services/monitor_health.py)规则。SteamID 为 17 位 ASCII 数字字符串；拒绝非法群、重复关系、多主、孤立分发、主群兼分发、绑定错位、会话指错群和超容量。容量恰满不是超限。停用、缺少投递与目录未知分别展示；目录未知不认定为退群。新增或改变投递目标须验证绑定账号与群归属，验证失败不启用新投递。

## 恢复顺序与验收条件

1. 备份存于插件数据目录下独立位置，用服务端生成的标识定位，拒绝路径穿越和符号链接。仅信任 Dashboard 绑定的管理身份，列表、创建、预览、确认分别校验。响应禁止缓存，仅返回必要摘要与脱敏差异，不回显完整会话、绑定账号、原始备份、异常或路径。
2. 复用[统一草稿](group-management-draft.md)的独立批次和确认入口。已有编辑先处理，不覆盖草稿。预览不写盘、不改运行状态；[恢复服务](../../src/application/services/monitor_restore.py)将一次性凭据绑定到身份、备份标识与摘要、当前基线和已展示的变更。每个身份只保留最新预览，取消或重载后失效。180 秒后过期的是预览凭据，不是历史备份。
3. 明确确认后重读并重验目标、基线、容量及投递条件。外部等待须在同步批次之前结束；最后一次核对至提交之间不得跨 `await`。冲突、重复确认、未决回滚日志或当前数据不可可靠读取时停止。无净变化不落盘。先独立原子保存并回读验证恢复前快照，失败则不碰关系；快照在提交成功后仍保留。
4. 用一个 `monitor_batch` 提交关系与必要的运行状态调整。复用[监控管理服务](../../src/application/services/monitor_admin.py)的切主迁移和退出清理语义，保留未变玩家的当前会话，不从备份重建游戏；避免调用全量清空、逐项提交或触发额外结算。提交后刷新视图并回读。写后清理异常或响应丢失先核对状态，不自动重试。

## 隔离验证

- [快照格式](../../tests/unit/test_monitor_backup.py)和[备份存储](../../tests/unit/test_monitor_backup_store.py)：编解码、越界字段拒绝、文件完整性和目录隔离。
- [恢复服务](../../tests/unit/test_monitor_restore.py)和[备份接口](../../tests/unit/test_monitor_backup_api.py)：预览、取消、冲突、失败回滚、重载和反向恢复。
- [Dashboard 登录链](../../tests/integration/test_dashboard_restore_auth.py)：进程内 ASGI 登录、身份传递、跨身份取消和确认拒绝、原身份恢复及重复确认拒绝，不连接真实机器人。
