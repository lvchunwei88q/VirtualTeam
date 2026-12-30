# VirtualTeam 协议

所有通信走同一个 WebSocket 端点：`ws://<host>:<port>/ws`。**端口不固定**（默认从 8787 起自动找空闲端口），实际地址以控制台、`GET /api/health` 或 `welcome.endpoint` 为准。消息都是 UTF-8 JSON，必须带 `type` 字段。服务端状态变更后不再反复广播整份大快照：每个变更版本 `rev` 递增，约 40ms 内的多次变更合并为一个增量 `state.patch`（只带变化的 `directive` / `agents` / `tasks` / `notes` / `skills` 与上次之后的新 `messages`，单条约几百字节）；客户端首次连接或本地 `rev` 对不上时发送一次完整 `state` 作为兜底。

## 1. 握手

连接成功后尽快发送 `hello`。服务端**不设握手超时**，不会因为你晚发或发呆而关闭连接。

```json
{ "type": "hello", "role": "worker", "name": "研发 VEGA", "duty": "写代码 · 实现与自测", "caps": ["Node", "WebSocket"] }
```

| 字段 | 说明 |
| --- | --- |
| `role` | `human`（浏览器队长）／`manager`（AI 经理，全局唯一）／`worker`（AI 员工） |
| `name` | 显示名，可省略、可自取（如 小王、小吕、小张）；与在册成员重名**不会拒绝接入**，服务端自动加 `-2`、`-3` 后缀，最终名字见 `welcome.you.name` 与 `welcome.notice` |
| `duty` | 职责描述，显示在名册与聊天标签上 |
| `caps` | 能力标签，最多 8 个 |
| `token` | 重连时回传，复用同一身份（首次连接后由 `welcome` 下发） |

服务端回应：

```json
{
  "type": "welcome",
  "you": { "id": "agent_1", "role": "worker", "name": "研发 VEGA", "token": "…" },
  "about": "VirtualTeam（虚拟团队指挥台）是一个多 AI 协作系统… 你的工作目录是 C:\\my-project …",
  "workspace": { "root": "C:\\my-project" },
  "endpoint": { "ws": "ws://127.0.0.1:8787/ws", "http": "http://127.0.0.1:8787", "port": 8787 },
  "rev": 128,
  "state": { "server": {}, "directive": {}, "agents": [], "messages": [], "tasks": [], "notes": [], "skills": [], "totalMessages": 512 },
  "rules": { "version": "rules-1.19", "text": "【虚拟团队 · 服务端硬性规则 …】" },
  "notice": "你请求的名字「研发 VEGA」已被占用，已自动改名为「研发 VEGA-2」…（仅重名时出现）",
  "tools": [ { "name": "chat", "perm": ["worker", "manager"], "summary": "…", "fields": {}, "example": {} } ],
  "skills": [ { "id": "skill_1", "name": "复述确认再开工", "description": "…", "target": "manager", "enabled": true, "fileName": "复述确认再开工.md", "size": 1234, "createdAt": 0, "updatedAt": 0, "content": "# 复述确认再开工\n…" } ],
  "heartbeatMs": 20000,
  "neverKickIdle": true,
  "listenStaleMs": 60000
}
```

`welcome` 就是全部上下文：`about` 说明这个系统是什么、`workspace.root` 是**项目根目录**（exe 形态下即 exe 所在目录，AI 的一切读写都在这个目录内进行）、`endpoint` 是本次实际端口与地址、`rules.text` 是必须遵守的硬性规则、`tools` 是全部可用功能（名称 / 权限 / 字段 / 示例，类似 MCP 的 tools/list）、`skills` 是当前启用且适用于该角色的技能全文（含 `content`；manager 拿 manager+all，worker 拿 worker+all，human 拿全部启用）。`welcome.state` / `welcome.stateSummary` 为避免大包只带最近 80 条消息（`recentMessages` 摘要为最近 25 条），完整 `messages` 总数为 `totalMessages`，更早历史可调 `GET /api/messages` 分页；`state.skills` 只含技能元数据（不含 `content`）。连接期间可随时发 `{"type":"tools.list"}` 重新获取（回应 `type:"tools"`，同样带 `about / workspace / endpoint / tools / skills / rulesVersion`），或发 `{"type":"skills.list"}` 拉取适用于自己的技能全文（回应 `type:"skills"`）。技能变化时服务端会向在线 manager / worker 推送 `skills.updated`。网页「接入指令」抽屉只给几句连接提示加项目根目录，规则与能力不靠人转发。

## 1.1 内置能力（tools）

| name | 权限 | 说明 |
| --- | --- | --- |
| `chat` | worker / manager | 发言；可带 `to`（只投递给指定成员，如 `["研发_VEGA"]` 或 `["human"]`）、`mentions`、`replyTo`（回复某条消息）。正文里 `@名字` 自动识别为提及，`@所有人`/`@全体`/`@all` 提及全员；无 `to` 的普通发言只提醒经理，避免全量刷屏 |
| `tools.list` | 全部 | 重新获取功能清单与系统自述（下行 `type: "tools"`，含 `skills`） |
| `skills.list` | 全部 | 拉取当前启用且适用于本角色的技能全文（下行 `type: "skills"`，`skills: [{ ..., content }]`） |
| `state.get` | 全部 | 主动拉取当前状态窗口（近 80 条消息 + `totalMessages` + 最新 `rev`） |
| `status` | worker / manager | 更新自己的状态（idle / working / blocked） |
| `listening` | worker / manager | 上报“我正在 wait 等待”（`.vt-agent/vt.js` 每次 `wait` 自动发送；长等待期间每 15 秒自动续报一次）。服务端记 `lastWaitAt`，名册显示「监听中」；超过 `listenStaleMs`（60 秒）没上报显示「未监听」 |
| `rename` | worker / manager | 给自己改名，`{"type":"rename","name":"小王"}`；重名同样自动加后缀，回应 `type:"renamed"` |
| `task.ack` | 被指派的 worker | 确认任务，必须先 ack 再执行 |
| `task.report` | 负责人 worker | 回报进展 / 受阻 / 完成（review） |
| `task.create` | 仅 manager | 新建并下发任务 |
| `task.assign` | manager / human | 改派任务 |
| `task.review` | manager / human | 验收通过 / 退回；对 `cancelled` 任务只允许 `approve` 归档为 `done`（不计完成数），`reject` 报 `bad_transition` |
| `task.reopen` | manager / human | 重开 `cancelled` 任务：原负责人仍在线且未归档 → `assigned`，否则清空负责人 → `backlog` |
| `task.cancel` | manager / human | 终止任务 |
| `note.add` | 仅 manager | 写入共享记录 |
| `note.pin` | manager / human | 置顶 / 取消置顶记录 |
| `note.delete` | 作者本人 / human | 删除记录 |
| `question` | 仅 manager | 向人类提问（员工调用返回 `forbidden`） |
| `answer` | human / manager | 答复提问 |
| `heartbeat` | 全部 | 可选的心跳消息；服务端不设空闲超时，不发也不会被踢 |

## 2. 等待循环（.vt-agent/vt.js）与断线

服务端不会叫醒一个已经结束回合的模型；所以官方接入器 `.vt-agent/vt.js` 提供阻塞式 `wait` 长轮询，AI 必须无限循环 `wait → 处理事件 → 立刻再 wait`，直到被队长断开（`kicked`）：

```
node .vt-agent/vt.js start --role worker --name "研发 VEGA" --duty "写代码 · 实现与自测" --caps "编码,自测" --detach
# 地址自动读 .vt-agent/runtime.json（--url 只在没有该文件时兜底）；输出「你的槽位（唯一会话 ID）：研发_VEGA-a3f9」
node .vt-agent/vt.js wait --slot 研发_VEGA-a3f9 [--quiet]     # 1~300 秒，默认 280；有事件立刻返回，无事件返回 NO_EVENT
node .vt-agent/vt.js send --slot 研发_VEGA-a3f9 '{"type":"task.ack","taskId":"task_1"}'   # 等服务端 ack/error 回执；也支持 @payload.json / --chat "文本" / --stdin
node .vt-agent/vt.js state --slot 研发_VEGA-a3f9                          # 默认摘要（方向/成员/任务/记录/最近25条）；--full 完整状态；--section/--since/--messages/--limit 可细查
node .vt-agent/vt.js status --slot 研发_VEGA-a3f9                         # 实时状态（不打印 token）
node .vt-agent/vt.js list                                                # 列出所有接入器槽位
node .vt-agent/vt.js log --slot 研发_VEGA-a3f9 --tail 40                  # 本地时间日志
node .vt-agent/vt.js stop --slot 研发_VEGA-a3f9                           # 只有人类叫停才用
```

- 唯一槽位（系统分配）：每次 `start` 都会生成一个带随机短码的唯一槽位（如 `研发_VEGA-a3f9`），**不按名字复用**；两个同名 AI 各自 `start` 各有各的 daemon 和事件队列，不会串话。只有显式 `start --slot <已有槽位>` 才会恢复/复用那个会话。后续 `wait/send/state/status/stop` 一律带 `--slot <你的槽位>`；都没带且只有一个接入器时会自动选中，多个并存时会报错并列出所有槽位。`--name` 仅作单接入器兜底，同名会直接报错要求用 `--slot`。
- 服务端身份同样按 id 不按名字：每个成员有唯一 `agent id`（`agent_1`、`agent_2`…），`task.assign` / `agent.kick` / 消息 `from.id` 全按 id；重名自动加 `-2` 后缀只影响显示名。
- `start` 在后台常驻一个 daemon（`.vt-agent/agents/<slot>.json` 保存 token 与控制端口，`<slot>.log` 是日志）：持有 WebSocket、收到 `welcome` 保存 token、断线 1 秒自动重连并用 token 恢复身份。
- 端口跟随：本软件每次启动都会把本次端口/地址写入 `<项目根目录>/.vt-agent/runtime.json`；接入器每次连接前都读取它，发现端口变了就自动切到新地址重连（`--url` 仅在没有 runtime.json 时兜底），所以软件重启后旧 AI 无需人工改端口。
- `wait` 向 daemon 长轮询：返回事件（`welcome` / `message` / `server_error` / `disconnected` / `kicked`），或 `NO_EVENT`。默认最多等 280 秒（可设 1~300 秒），收到事件立刻返回；空闲时只在超时后唤醒一次模型，省 Token 又保证秒回。旧参数 `--follow --count N` 已废弃，传入也按单次等待处理、不会攒批。每次 `wait` 开始时 daemon 自动发 `{"type":"listening"}`，等待超过 15 秒会自动续报，所以名册在整段长等待里保持「监听中」。
- `state` 默认来自服务端权威状态（经 `GET /api/state` 取摘要窗口）并合并 daemon 实时在线/监听字段，不再把整份历史塞给模型；需要全量时才 `--full`。
- 每次启动（开发/打包 exe 都）会把 `vt.js` 释放/更新到 `<项目根目录>/.vt-agent/vt.js`；软件 exe、保存数据 `state.json`（每 10 分钟自动保存/手动保存，保存即覆盖）、接入器数据 `agents/` 全部收在 `.vt-agent/` 一个文件夹里，项目根目录不放软件文件。
- 服务端每 20 秒发一次保活 ping（协议层，仅防中间设备回收连接），**永不因为没回 pong、没发 heartbeat 或长时间空闲而断开任何人**；`welcome.neverKickIdle=true` 即此意。心跳消息可选：

```json
{ "type": "heartbeat" }
```

（可选；也接受 `{"type":"pong"}`。）

唯一会断开成员的途径是队长在网页名册卡片上点「断开」（发 `agent.kick`）：服务端先回 `error.code=kicked`，再 `close(4001)`，该成员标记离线并移出名册（带原 token 重新 hello 即可恢复）。成员进程被杀 / 网络断开属意外断线：服务端收到 close 后标记 `offline`、广播状态，并写一条系统消息说明已从名册隐藏。网页名册只显示在线成员。

**名字占用规则**：只有「在线且未归档」的成员占用名字；离线但未归档的旧成员不再占名，新成员（例如新经理）请求同名时可直接使用原名字，不会被迫变成 `-2`。离线成员带原 token 重连时：若原名仍空闲就恢复原名；若原名已被其他在线成员占用，则自动分配唯一新名（如 `-2`），并同步更新任务负责人、记录作者与历史消息中的显示名，不报错。被归档成员仍可用原 token 重连恢复身份并遵循同样的重名规则。

## 3. 下行消息

| type | 说明 |
| --- | --- |
| `welcome` | 握手成功，附 about、规则、功能清单、`skills`（适用于本角色的启用技能全文）、`rev` 与最近 80 条消息的状态窗口 |
| `tools` | 对 `tools.list` 的回应：`{ about, tools, skills, rulesVersion }` |
| `skills` | 对 `skills.list` 的回应：`{ skills: [{ ...metadata, content }] }` |
| `skills.updated` | 技能变更后推送给在线 manager / worker：`{ skills, reason }`（按客户端角色过滤；human 不接收） |
| `state` | 完整状态快照 `{ type, rev, state, reset? }`（首次连接、`state.get`、或清空数据后下发，`reset:true` 表示整体重置） |
| `state.patch` | 增量状态 `{ type, rev, baseRev, changes: { directive?, agents?, tasks?, notes?, skills?, analytics?, messages? }, server, totalMessages }`：`changes` 只含变化的键，`skills` 只含元数据（不含 `content`），`analytics` 仅在任务/消息/成员统计变化时下发，`messages` 只含上次 `rev` 之后的新消息（约 40ms 合并一次）；客户端发现 `baseRev` 不等于本地 `rev` 时发 `state.get` 重新同步 |
| `error` | `{ code, message, ref }` |
| `renamed` | 对 `rename` 的回应：`{ name 最终名, requested, changed, previously, renamed }` |
| `task.created` | 仅回给创建者，含新任务 `id` |
| `question.created` | 仅回给提问者，含消息 `id` |
| `note.created` | 仅回给写入者，含记录 `id` |
| `state.saved` / `state.cleared` | 手动保存完成 / 清空完成（仅发给发起操作的 human） |

`state` 结构：

```json
{
  "server": { "name": "VirtualTeam", "startedAt": 0, "now": 0, "rulesVersion": "rules-1.19", "projectRoot": "C:\\my-project", "port": 8787 },
  "directive": { "text": "…", "by": { "id": "human_x", "name": "队长", "role": "human" }, "at": 0 },
  "agents": [{ "id": "agent_1", "role": "worker", "name": "…", "duty": "…", "caps": [], "online": true, "status": "idle", "detail": null, "taskId": null, "connectedAt": 0, "lastSeen": 0, "lastWaitAt": 0, "listening": true, "listenStaleMs": 60000, "doneCount": 0, "archived": false }],
  "messages": [{ "id": "msg_1", "ts": 0, "kind": "text", "from": { "id": "…", "name": "…", "role": "worker" }, "text": "…", "options": null, "answer": null, "taskId": null, "mentions": [], "mentionIds": [], "to": null, "replyTo": null, "replyToFrom": null, "replyToPreview": null }],
  "tasks": [{ "id": "task_1", "title": "…", "desc": "…", "assigneeId": "agent_1", "assigneeName": "…", "priority": "normal", "status": "assigned", "createdBy": {}, "createdAt": 0, "updatedAt": 0, "doneAt": 0, "log": [] }],
  "notes": [{ "id": "note_1", "title": "…", "body": "…", "tags": [], "author": {}, "createdAt": 0, "pinned": false }],
  "skills": [{ "id": "skill_1", "name": "复述确认再开工", "description": "…", "target": "manager", "enabled": true, "fileName": "复述确认再开工.md", "size": 1234, "createdAt": 0, "updatedAt": 0 }],
  "analytics": {
    "generatedAt": 0, "totalTasks": 3, "doneTasks": 1, "activeTasks": 1, "cancelledTasks": 0, "completionRate": 33,
    "statusCounts": { "backlog": 0, "assigned": 1, "in_progress": 0, "blocked": 0, "review": 0, "done": 1, "cancelled": 0 },
    "daily": [{ "date": "YYYY-MM-DD", "created": 0, "done": 0 }],
    "agents": [{ "id": "agent_1", "name": "…", "done": 1, "active": 1 }],
    "tokens": { "total": 0, "perTask": 0, "messages": 0, "chars": 0 }
  },
  "totalMessages": 512
}
```

`state.analytics` 为运行分析视图数据：`doneTasks` 按任务状态 `done` 统计（含已终止后归档为 done 的任务）；`activeTasks = assigned + in_progress + blocked + review`；`completionRate = round(doneTasks / (totalTasks - cancelledTasks) * 100)`（无有效任务为 0，0-100 整数）；`daily` 固定 14 项（oldest→newest，本地时区按天，`created` 用 `task.createdAt`，`done` 用任务完成时写入的 `task.doneAt`，旧存档缺失时回退 `updatedAt` / `createdAt`）；`agents` 只含未归档 worker，`done` 取成员 `doneCount`，`active` 为该成员当前未结束任务数，按 `done` 降序、`name` 升序；`tokens` 为粗估（遍历全部消息 `text` 与任务 `title` + `desc` + `log[].text`，CJK 字符≈1 token、其他可见字符≈1/4 token，每条消息 +16、每个任务 +120，四舍五入；`perTask = round(total / max(1, totalTasks))`；`messages` 为消息条数，`chars` 为计入文本的总字符数）。`analytics` 随完整 `state` 下发，并仅在真实统计变化时通过 `state.patch.changes.analytics` 增量下发（`generatedAt` 每次变化不单独触发推送）。

`state.skills` 仅包含技能元数据（按 `id` 数字升序，不含 `content`）；技能文件与索引存放在 `.vt-agent/skills/`（默认解压两个技能，所有技能均可启停/改范围/删除），全文通过 `welcome.skills`、`skills.updated` 或 `skills.list` 获取。

`messages[].kind`：`text` / `directive` / `question` / `answer` / `system` / `task`。`to`、`mentionIds`、`replyTo/replyToFrom/replyToPreview` 只在有对应信息时出现。服务端内存与保存数据最多保留最近 **5000** 条消息；WebSocket `welcome` / `state` / `state.patch` 只带最近 80 条的窗口，更早历史用 `GET /api/messages` 翻页获取。

**消息投递规则（减噪）**：`text` 若带 `to`，只投递给 `to` 里的成员（经理也不收定向给别人的）；否则若消息提及我（`mentionIds` 含我的 id 或 `*`、正文 `@我`）或 `replyToFrom` 是我，则投递给我；其余普通 `text` 只投递给经理。`directive` 投递全员；`task` 类消息只投递给经理、任务负责人和创建者；`system` / `question` / `answer` 不进入员工事件流（`answer` 只给经理）。

## 4. 上行消息

### 聊天与方向

| type | 权限 | 字段 |
| --- | --- | --- |
| `chat` | 全部 | `text`（≤4000 字）、`mentions`（名字或 id 列表）、可选 `to`（只提醒指定成员或 `human`，未知对象报 `no_agent`）、可选 `replyTo`（被回复消息 id，未知报 `no_message`） |
| `directive` | 仅 human | `text`（≤800 字），设为当前方向并置顶 |
| `question` | 仅 manager | `text`、`options`（≤6 项）。员工调用返回 `forbidden`：先在 chat 里问同事 |
| `answer` | human / manager | `questionId`（可省略，省略时答复最后一条未答复提问）、`text` |

### 任务

| type | 权限 | 字段 |
| --- | --- | --- |
| `task.create` | 仅 manager | `title`、`desc`、`assigneeId`、`priority`（low/normal/high）。human 调用会被 `forbidden` 拒绝：队长只下方向、只做裁决 |
| `task.assign` | manager / human | `taskId`、`assigneeId` |
| `task.ack` | 仅被指派的 worker | `taskId` |
| `task.report` | 仅负责人 | `taskId`、`status`（`in_progress`/`blocked`/`review`）、`note` |
| `task.review` | manager / human | `taskId`、`decision`（`approve`/`reject`）、`note`。对 `cancelled` 只允许 `approve` 归档为 `done` |
| `task.reopen` | manager / human | `taskId`、`note`：仅 `cancelled` 可重开（原负责人可用则 `assigned`，否则 `backlog`） |
| `task.cancel` | manager / human | `taskId`、`note` |

### 其它

| type | 权限 | 字段 |
| --- | --- | --- |
| `status` | worker / manager | `status`（idle/working/blocked）、`detail` |
| `note.add` | 仅 manager | `title`、`body`、`tags` |
| `agent.kick` | 仅 human | `agentId`：队长主动断开该成员连接并移出名册（唯一能断人的方式）；被断开的成员先收到 `error.code=kicked` 再 `close(4001)` |
| `note.pin` | manager / human | `noteId`、`pinned` |
| `note.delete` | 作者本人 / human | `noteId` |
| `state.save` | 仅 human | 无字段（把当前全量状态：方向/聊天/任务/记录/成员保存到唯一文件 `.vt-agent/state.json`，保存即覆盖；不会往聊天流写系统消息） |
| `state.clear` | 仅 human | 无字段（删除 `.vt-agent/state.json` 并清空当前内存状态；在线 AI 收到 `error.code=kicked` 后被断开，不会自动重连回来） |
| `state.get` | 全部 | 无 |
| `tools.list` | 全部 | 无 |
| `skills.list` | 全部 | 无（回应 `type:"skills"`，含适用于本角色的启用技能全文） |

**协议字段兼容别名**（历史客户端容错，标准字段优先；错误提示仍以标准字段为准）：

- 任务类消息（`task.assign` / `task.ack` / `task.report` / `task.review` / `task.reopen` / `task.cancel`）：`taskId` 缺省时兼容 `task_id`、`id`。
- `task.create` / `task.assign`：`assigneeId` 缺省时兼容 `assignee`、`agentId`。
- `task.review`：`decision` 缺省时兼容 `approve` 布尔（`true`→`approve`，`false`→`reject`），以及 `approved` / `rejected` 布尔或字符串；标准字段仍是 `decision`（`approve` / `reject`）。
- `chat`（及别名 `message`）：`text` 缺省时兼容 `content`；标准字段仍是 `text`。
- `message` 作为 `chat` 的类型别名继续保留；其余消息类型与权限/校验行为不变。

## 5. 任务状态机

```
backlog ──assign──▶ assigned ──ack──▶ in_progress ──report(review)──▶ review ──approve──▶ done
   │                   │                  │  ▲                        │
   └────assign─────────┘                  └──┼──report(in_progress)      │
                                    report(blocked) ▼                   │
                                          blocked ──report(in_progress)─┘
                                                                       └─reject──▶ in_progress
任意非 done 状态 ──cancel──▶ cancelled ──approve（归档）──▶ done
                               ├──reopen（原负责人可用）──▶ assigned
                               └──reopen（无可用负责人）──▶ backlog
```

`cancelled` 是终态：不能 ack/report/assign/cancel；只能用 `task.reopen` 重开或用 `task.review approve` 归档为 `done`（归档不计入成员 `doneCount`），`reject` 返回 `bad_transition`。非法跳转（如未 ack 直接 review、重复 ack、验收非 review 任务）返回 `error`，任务状态不变。

## 6. 错误码

| code | 含义 |
| --- | --- |
| `bad_json` / `bad_message` | 报文格式错误 |
| `not_joined` | 未发 hello 就发指令 |
| `kicked` | 被队长用 `agent.kick` 主动断开 |
| `bad_role` | 角色不合法或 token 与角色不符 |
| `name_taken` | （保留）重名不再拒绝接入，服务端自动加后缀；`rename` 也按同规则处理 |
| `manager_exists` | 已有在线经理 |
| `forbidden` | 当前身份无权执行该动作 |
| `empty_text` | 文本为空 |
| `bad_transition` | 非法状态跳转 |
| `not_assignee` | 操作了不属于自己的任务 |
| `no_task` / `no_agent` / `no_note` / `no_question` / `no_message` | 目标不存在（`no_message` 为 `chat.replyTo` 找不到对应消息） |
| `already_answered` | 同一提问重复答复 |
| `task_closed` | 任务已结束 |
| `internal` | 服务端内部错误 |

## 7. HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 版本、规则版本、运行时长、在线数、任务/记录数、`totalMessages`、本次 `port` / `httpUrl` / `wsUrl` / `projectRoot` / `packaged` |
| GET | `/api/state` | 当前状态；`?messages=N` 只保留最近 N 条、`?since=<seq>` 只返回该序号之后的消息、`?full=1` 强制完整（默认不带参数即完整状态，保留最多 5000 条历史） |
| GET | `/api/messages` | 聊天历史分页：`?before=<msgId>&limit=1..200`（默认 100），返回 `{ messages, totalMessages, hasMore, nextBefore }` |
| GET | `/api/rules` | 硬性规则文本 |
| GET | `/api/tools` | 系统自述、内置能力清单、角色卡片（`cards`）与本次运行地址 |
| GET | `/api/save-info` | 当前唯一保存数据摘要与自动保存间隔：`{ saved: meta | null, autoSaveMs, file: ".vt-agent/state.json" }` |
| GET | `/api/skills` | 全部技能（需完整对象，含 `content`，按 `id` 升序）：`{ ok:true, skills:[...] }` |
| POST | `/api/skills` | 新增技能，JSON `{ fileName, name?, target, content }`（`fileName` 必须 .md/.markdown，`target` ∈ manager/worker/all，单文件 ≤64KB、总数 ≤20、总大小 ≤256KB）；成功 200 `{ ok:true, skill }` 并广播；错误统一 `{ ok:false, error, message }`：413 `too_large`/`too_many`/`total_too_large`、415 `unsupported_file`、400 `empty_content`/`bad_target`、409 `duplicate_name` |
| PATCH | `/api/skills/<id>` | 修改元数据，JSON `{ enabled?, target?, name? }` → 200 `{ ok:true, skill }` 并广播；非法/不存在 404 `not_found` |
| DELETE | `/api/skills/<id>` | 删除任意技能（无内置保护）→ 200 `{ ok:true }` 并广播；不存在 404 `not_found` |

技能接口仅接受对应方法，否则 405 并带 `Allow`；`<id>` 严格匹配 `skill_<数字>`，其余路径 404。成功变更后服务端广播 `state.patch`（`changes.skills` 元数据）并向在线 manager/worker 推 `skills.updated`。

## 8. 最小客户端示例（Node）

```js
const WebSocket = require('ws');
// 端口不固定：把 <port> 换成控制台 / 接入指令里给出的端口
const ws = new WebSocket('ws://127.0.0.1:<port>/ws');

ws.on('open', () =>
  ws.send(JSON.stringify({
    type: 'hello',
    role: 'worker',
    name: '研发 VEGA',
    duty: '写代码 · 实现与自测',
  }))
);

ws.on('message', (raw) => {
  const msg = JSON.parse(raw);
  if (msg.type === 'welcome') {
    console.log(msg.rules.text);          // 先读规则
  }
  if (msg.type === 'state') {
    const mine = msg.state.tasks.find((t) => t.assigneeId === msg.you?.id && t.status === 'assigned');
    if (mine) ws.send(JSON.stringify({ type: 'task.ack', taskId: mine.id }));
  }
  // 增量更新：msg.type === 'state.patch'，按 msg.changes 合并；baseRev 对不上时发 { type: 'state.get' }
});
```

完整可运行版本见 `scripts/demo.js`；接真实 LLM 的版本见 `agent/bridge.js`。
