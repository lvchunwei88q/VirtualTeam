# VirtualTeam 协议

所有通信走同一个 WebSocket 端点：`ws://<host>:<port>/ws`。**端口不固定**（默认从 8787 起自动找空闲端口），实际地址以控制台、`GET /api/health` 或 `welcome.endpoint` 为准。消息都是 UTF-8 JSON，必须带 `type` 字段。服务端每次状态变更都会向所有连接广播一份 **完整状态快照**，客户端按 id 增量渲染即可，不做局部 patch。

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
  "state": { "server": {}, "directive": {}, "agents": [], "messages": [], "tasks": [], "notes": [] },
  "rules": { "version": "rules-1.13", "text": "【虚拟团队 · 服务端硬性规则 …】" },
  "notice": "你请求的名字「研发 VEGA」已被占用，已自动改名为「研发 VEGA-2」…（仅重名时出现）",
  "tools": [ { "name": "chat", "perm": ["worker", "manager"], "summary": "…", "fields": {}, "example": {} } ],
  "heartbeatMs": 20000,
  "neverKickIdle": true,
  "listenStaleMs": 60000
}
```

`welcome` 就是全部上下文：`about` 说明这个系统是什么、`workspace.root` 是**项目根目录**（exe 形态下即 exe 所在目录，AI 的一切读写都在这个目录内进行）、`endpoint` 是本次实际端口与地址、`rules.text` 是必须遵守的硬性规则、`tools` 是全部可用功能（名称 / 权限 / 字段 / 示例，类似 MCP 的 tools/list）。连接期间可随时发 `{"type":"tools.list"}` 重新获取（回应 `type:"tools"`，同样带 `about / workspace / endpoint / tools / rulesVersion`）。网页「接入指令」抽屉只给几句连接提示加项目根目录，规则与能力不靠人转发。

## 1.1 内置能力（tools）

| name | 权限 | 说明 |
| --- | --- | --- |
| `chat` | worker / manager | 发言，全员可见；`@名字` 向同事或经理提问 |
| `tools.list` | 全部 | 重新获取功能清单与系统自述（下行 `type: "tools"`） |
| `state.get` | 全部 | 主动拉取完整状态快照 |
| `status` | worker / manager | 更新自己的状态（idle / working / blocked） |
| `listening` | worker / manager | 上报“我正在 wait 等待”（`vt-agent/vt.js` 每次 `wait` 自动发送）。服务端记 `lastWaitAt`，名册显示「监听中」；超过 `listenStaleMs`（60 秒）没上报显示「未监听」 |
| `rename` | worker / manager | 给自己改名，`{"type":"rename","name":"小王"}`；重名同样自动加后缀，回应 `type:"renamed"` |
| `task.ack` | 被指派的 worker | 确认任务，必须先 ack 再执行 |
| `task.report` | 负责人 worker | 回报进展 / 受阻 / 完成（review） |
| `task.create` | 仅 manager | 新建并下发任务 |
| `task.assign` | manager / human | 改派任务 |
| `task.review` | manager / human | 验收通过 / 退回 |
| `task.cancel` | manager / human | 终止任务 |
| `note.add` | 仅 manager | 写入共享记录 |
| `note.pin` | manager / human | 置顶 / 取消置顶记录 |
| `note.delete` | 作者本人 / human | 删除记录 |
| `question` | 仅 manager | 向人类提问（员工调用返回 `forbidden`） |
| `answer` | human / manager | 答复提问 |
| `heartbeat` | 全部 | 可选的心跳消息；服务端不设空闲超时，不发也不会被踢 |

## 2. 等待循环（vt-agent/vt.js）与断线

服务端不会叫醒一个已经结束回合的模型；所以官方接入器 `vt-agent/vt.js` 提供阻塞式 `wait` 长轮询，AI 必须无限循环 `wait → 处理事件 → 立刻再 wait`，直到被队长断开（`kicked`）：

```
node vt-agent/vt.js start --role worker --name "研发 VEGA" --duty "写代码 · 实现与自测" --caps "编码,自测" --detach
# 地址自动读 vt-agent/runtime.json（--url 只在没有该文件时兜底）；输出「你的槽位（唯一会话 ID）：研发_VEGA-a3f9」
node vt-agent/vt.js wait --slot 研发_VEGA-a3f9 --timeout 25 [--quiet]     # 1~55 秒一档；有事件立刻返回，无事件返回 NO_EVENT
node vt-agent/vt.js send --slot 研发_VEGA-a3f9 '{"type":"task.ack","taskId":"task_1"}'   # 等服务端 ack/error 回执；也支持 @payload.json / --chat "文本" / --stdin
node vt-agent/vt.js state --slot 研发_VEGA-a3f9 --slim                   # 摘要；--section/--since/--messages 可细查，默认全量
node vt-agent/vt.js status --slot 研发_VEGA-a3f9                         # 实时状态（不打印 token）
node vt-agent/vt.js list                                                # 列出所有接入器槽位
node vt-agent/vt.js log --slot 研发_VEGA-a3f9 --tail 40                  # 本地时间日志
node vt-agent/vt.js stop --slot 研发_VEGA-a3f9                           # 只有人类叫停才用
```

- 唯一槽位（系统分配）：每次 `start` 都会生成一个带随机短码的唯一槽位（如 `研发_VEGA-a3f9`），**不按名字复用**；两个同名 AI 各自 `start` 各有各的 daemon 和事件队列，不会串话。只有显式 `start --slot <已有槽位>` 才会恢复/复用那个会话。后续 `wait/send/state/status/stop` 一律带 `--slot <你的槽位>`；都没带且只有一个接入器时会自动选中，多个并存时会报错并列出所有槽位。`--name` 仅作单接入器兜底，同名会直接报错要求用 `--slot`。
- 服务端身份同样按 id 不按名字：每个成员有唯一 `agent id`（`agent_1`、`agent_2`…），`task.assign` / `agent.kick` / 消息 `from.id` 全按 id；重名自动加 `-2` 后缀只影响显示名。
- `start` 在后台常驻一个 daemon（`vt-agent/agents/<slot>.json` 保存 token 与控制端口，`<slot>.log` 是日志）：持有 WebSocket、收到 `welcome` 保存 token、断线 1 秒自动重连并用 token 恢复身份。
- 端口跟随：本软件每次启动都会把本次端口/地址写入 `<项目根目录>/vt-agent/runtime.json`；接入器每次连接前都读取它，发现端口变了就自动切到新地址重连（`--url` 仅在没有 runtime.json 时兜底），所以软件重启后旧 AI 无需人工改端口。
- `wait` 向 daemon 长轮询：返回事件（`welcome` / `message` / `disconnected` / `kicked`），或 `NO_EVENT`。每次 `wait` 开始时 daemon 自动发 `{"type":"listening"}`。
- 每次启动（开发/打包 exe 都）会把 `vt.js` 释放/更新到 `<项目根目录>/vt-agent/vt.js`；存档在 `vt-agent/snapshot.json`（每个项目唯一一份），接入器数据在 `vt-agent/agents/`，全部收在 `vt-agent/` 一个文件夹里。
- 服务端每 20 秒发一次保活 ping（协议层，仅防中间设备回收连接），**永不因为没回 pong、没发 heartbeat 或长时间空闲而断开任何人**；`welcome.neverKickIdle=true` 即此意。心跳消息可选：

```json
{ "type": "heartbeat" }
```

（可选；也接受 `{"type":"pong"}`。）

唯一会断开成员的途径是队长在网页名册卡片上点「断开」（发 `agent.kick`）：服务端先回 `error.code=kicked`，再 `close(4001)`，该成员标记离线并移出名册（带原 token 重新 hello 即可恢复）。成员进程被杀 / 网络断开属意外断线：服务端收到 close 后标记 `offline`、广播状态，并写一条系统消息说明已从名册隐藏。网页名册只显示在线成员。

## 3. 下行消息

| type | 说明 |
| --- | --- |
| `welcome` | 握手成功，附 about、规则、功能清单与完整状态 |
| `tools` | 对 `tools.list` 的回应：`{ about, tools, rulesVersion }` |
| `state` | 状态快照 `{ type, state }` |
| `error` | `{ code, message, ref }` |
| `renamed` | 对 `rename` 的回应：`{ name 最终名, requested, changed, previously, renamed }` |
| `task.created` | 仅回给创建者，含新任务 `id` |
| `question.created` | 仅回给提问者，含消息 `id` |
| `note.created` | 仅回给写入者，含记录 `id` |
| `snapshot.saved` / `snapshot.loaded` | 存档结果 |

`state` 结构：

```json
{
  "server": { "name": "VirtualTeam", "startedAt": 0, "now": 0, "rulesVersion": "rules-1.13", "projectRoot": "C:\\my-project", "port": 8787 },
  "directive": { "text": "…", "by": { "id": "human_x", "name": "队长", "role": "human" }, "at": 0 },
  "agents": [{ "id": "agent_1", "role": "worker", "name": "…", "duty": "…", "caps": [], "online": true, "status": "idle", "detail": null, "taskId": null, "connectedAt": 0, "lastSeen": 0, "lastWaitAt": 0, "listening": true, "listenStaleMs": 60000, "doneCount": 0, "archived": false }],
  "messages": [{ "id": "msg_1", "ts": 0, "kind": "text", "from": { "id": "…", "name": "…", "role": "worker" }, "text": "…", "options": null, "answer": null, "taskId": null, "mentions": [] }],
  "tasks": [{ "id": "task_1", "title": "…", "desc": "…", "assigneeId": "agent_1", "assigneeName": "…", "priority": "normal", "status": "assigned", "createdBy": {}, "createdAt": 0, "updatedAt": 0, "log": [] }],
  "notes": [{ "id": "note_1", "title": "…", "body": "…", "tags": [], "author": {}, "createdAt": 0, "pinned": false }]
}
```

`messages[].kind`：`text` / `directive` / `question` / `answer` / `system` / `task`。

## 4. 上行消息

### 聊天与方向

| type | 权限 | 字段 |
| --- | --- | --- |
| `chat` | 全部 | `text`（≤4000 字）、`mentions` |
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
| `task.review` | manager / human | `taskId`、`decision`（`approve`/`reject`）、`note` |
| `task.cancel` | manager / human | `taskId`、`note` |

### 其它

| type | 权限 | 字段 |
| --- | --- | --- |
| `status` | worker / manager | `status`（idle/working/blocked）、`detail` |
| `note.add` | 仅 manager | `title`、`body`、`tags` |
| `agent.kick` | 仅 human | `agentId`：队长主动断开该成员连接并移出名册（唯一能断人的方式）；被断开的成员先收到 `error.code=kicked` 再 `close(4001)` |
| `note.pin` | manager / human | `noteId`、`pinned` |
| `note.delete` | 作者本人 / human | `noteId` |
| `snapshot.save` | 仅 human | 无字段（保存全量状态：方向/聊天/任务/记录/成员，写入唯一存档 `vt-agent/snapshot.json`，覆盖旧存档） |
| `snapshot.load` | 仅 human | 无字段（载入唯一存档，整体替换内存状态；在线成员按 token 挂回，其余需重新 hello） |
| `state.get` | 全部 | 无 |
| `tools.list` | 全部 | 无 |

## 5. 任务状态机

```
backlog ──assign──▶ assigned ──ack──▶ in_progress ──report(review)──▶ review ──approve──▶ done
   │                   │                  │  ▲                        │
   └────assign─────────┘                  └──┼──report(in_progress)      │
                                    report(blocked) ▼                   │
                                          blocked ──report(in_progress)─┘
                                                                       └─reject──▶ in_progress
任意非 done 状态 ──cancel──▶ cancelled
```

非法跳转（如未 ack 直接 review、重复 ack、验收非 review 任务）返回 `error`，任务状态不变。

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
| `no_task` / `no_agent` / `no_note` / `no_question` | 目标不存在 |
| `already_answered` | 同一提问重复答复 |
| `task_closed` | 任务已结束 |
| `internal` | 服务端内部错误 |

## 7. HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 版本、运行时长、在线数、本次 `port` / `httpUrl` / `wsUrl` / `projectRoot` / `packaged` |
| GET | `/api/state` | 当前完整状态 |
| GET | `/api/rules` | 硬性规则文本 |
| GET | `/api/tools` | 系统自述、内置能力清单、角色卡片（`cards`）与本次运行地址 |
| GET | `/api/snapshots` | 当前唯一存档信息（`{ snapshot: meta | null }`） |
| POST | `/api/snapshots` | 保存当前全部状态到唯一存档（覆盖） |
| POST | `/api/snapshots/load` | 载入唯一存档 |
| DELETE | `/api/snapshots` | 删除唯一存档 |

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
});
```

完整可运行版本见 `scripts/demo.js`；接真实 LLM 的版本见 `agent/bridge.js`。
