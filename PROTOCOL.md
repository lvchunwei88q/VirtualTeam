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
  "epoch": "m9x2ab-3f91c2d4",
  "state": { "server": {}, "directive": {}, "agents": [], "messages": [], "tasks": [], "notes": [], "skills": [], "totalMessages": 512 },
  "rules": { "version": "rules-1.23", "text": "【虚拟团队 · 服务端硬性规则 …】" },
  "notice": "你请求的名字「研发 VEGA」已被占用，已自动改名为「研发 VEGA-2」…（仅重名时出现）",
  "tools": [ { "name": "chat", "perm": ["worker", "manager"], "summary": "…", "fields": {}, "example": {} } ],
  "skills": [ { "id": "skill_1", "name": "复述确认再开工", "description": "…", "target": "manager", "enabled": true, "fileName": "复述确认再开工.md", "size": 1234, "createdAt": 0, "updatedAt": 0, "content": "# 复述确认再开工\n…" } ],
  "heartbeatMs": 20000,
  "neverKickIdle": true,
  "listenStaleMs": 60000
}
```

`welcome` 就是全部上下文：`about` 说明这个系统是什么、`workspace.root` 是**项目根目录**（exe 形态下即 exe 所在目录，AI 的一切读写都在这个目录内进行）、`endpoint` 是本次实际端口与地址、`rules.text` 是必须遵守的硬性规则、`tools` 是全部可用功能（名称 / 权限 / 字段 / 示例，类似 MCP 的 tools/list）、`skills` 是当前启用且适用于该角色的技能全文（含 `content`；manager 拿 manager+all，worker 拿 worker+all，human 拿全部启用）。`welcome.state` 为避免大包只带最近 80 条消息，完整 `messages` 总数为 `totalMessages`，更早历史可调 `GET /api/messages` 分页；`state.skills` 只含技能元数据（不含 `content`）。AI 角色（manager/worker）在 `welcome.state` / `state` / `state.patch` 里拿到的任务为摘要（`descLen`/`descPreview`，不含完整 desc/log），人类 Web 客户端仍拿完整公共状态。连接期间可随时发 `{"type":"tools.list"}` 重新获取（回应 `type:"tools"`，同样带 `about / workspace / endpoint / tools / skills / rulesVersion`），或发 `{"type":"skills.list"}` 拉取适用于自己的技能全文（回应 `type:"skills"`）。技能变化时服务端会向在线 manager / worker 推送 `skills.updated`。网页「接入指令」是左侧首个独立分页（不再是抽屉），展示项目根目录、当前 ws 地址、三步接入流程、可一键复制的完整接入指令与角色卡；还没有任何 AI 成员时默认打开该页，其余分栏调暗锁定、点击或键盘切换会提示先接入，首次有成员接入（或状态已有成员）后自动解锁并默认进入「指挥聊天」，成员清空会重新锁定；规则与能力不靠人转发。

## 1.1 内置能力（tools）

| name | 权限 | 说明 |
| --- | --- | --- |
| `chat` | worker / manager | 发言；可带 `to`（只投递给指定成员，如 `["agent_2"]`；队长写 `["human"]`/`["队长"]` 也兼容 `["human_xxx"]`）、`mentions`、`role:"human"`（等同 `to:["human"]`）、`replyTo`（回复某条消息）。`text` 只放纯文本，不是 JSON 字符串；不要把整段 chat 信封塞进 `text`（误塞时官方接入器与服务端会自动解包并合并 `to/mentions/replyTo/role`，外层显式字段优先；普通 JSON/代码/解析失败文本原样保留，非 chat 消息不解包）。正文里 `@名字`/`@agent_id`/`@队长` 自动识别为提及，`@所有人`/`@全体`/`@all` 提及全员；@ 只匹配在线且未归档成员（完整名字精确匹配优先、最长匹配、去重），旧离线成员不会进入 `mentionIds`。`@队长`/`@人类`/`@human` 自动定向到队长。定向队长时 ack.result 带 `to:["human"]` 与 `delivery:{ human:{ online, delivered, queued } }`。无 `to` 的普通发言只提醒经理，避免全量刷屏 |
| `tools.list` | 全部 | 重新获取功能清单与系统自述（下行 `type: "tools"`，含 `skills`） |
| `skills.list` | 全部 | 拉取当前启用且适用于本角色的技能全文（下行 `type: "skills"`，`skills: [{ ..., content }]`） |
| `state.get` | 全部 | 主动拉取状态快照。可选字段：`brief:true` / `compact:true`（任务/记录摘要、消息默认最近 20 条）、`section`（逗号分隔或数组，如 `"tasks,messages"`）、`taskId`（只返回该任务完整 desc/log，并带 `task` 字段；不存在报 `no_task`）、`messages`/`limit`、`sinceSeq`/`since`（补拉该消息序号之后的消息）。默认仍返回窗口快照 |
| `status` | worker / manager | 更新自己的状态（idle / working / blocked） |
| `listening` | worker / manager | 上报“我正在 wait 等待”（`.vt-agent/vt.js` 每次 `wait` 自动发送；长等待期间每 15 秒自动续报一次）。服务端记 `lastWaitAt`，名册显示「监听中」；超过 `listenStaleMs`（60 秒）没上报显示「未监听」 |
| `rename` | worker / manager | 给自己改名，`{"type":"rename","name":"小王"}`；重名同样自动加后缀，回应 `type:"renamed"` |
| `task.ack` | 被指派的 worker | 确认任务，必须先 ack 再执行 |
| `task.report` | 负责人 worker | 回报进展 / 受阻 / 完成（review）。`status=review` 时与 `task.submit` 走同一套证据校验（必须附 `evidence`，无证据 `missing_evidence`），不能绕过门禁；回执带 `status`、`needReview`、`reviewRound`、`warning`、`notifiedManager` |
| `task.submit` | 负责人 worker | 提交实现与验收证据（必填 `evidence`：改动文件/commit、自检命令+退出码+输出摘要、测试结果、UI截图或接口返回、风险与回滚）；缺证据 `missing_evidence`，自检 exitCode≠0 `self_check_failed`；成功后 `status=review`、`reviewRound+1`、`checks.self=pass`，其余门禁重置 pending，`reviewer=null`、`humanApproved=false`；无测试/CI 在线时服务端警告经理与队长 |
| `task.create` | 仅 manager | 新建并下发任务；**必填** `acceptanceCriteria`（字符串或数组，归一为 `string[]`；缺失 `missing_acceptance_criteria`）与可选 `riskLevel`（`L1`/`L2`/`L3`，默认 `L2`）；任务消息只带 `descLen` 与 `descPreview` 摘要 |
| `task.assign` | manager / human | 改派任务 |
| `task.review.start` | manager / human | 为 `review` 任务指定独立审核者 `reviewerId`（不能是负责人，`reviewer_is_assignee`）：写 `reviewer`、`checks.review=in_progress`、阶段历史 `review_started`；之后由该审核者提交 `task.review.result` |
| `task.review.result` | 当前指定审核者（worker/manager） | 结构化审核结果：`decision`（`approve`/`reject`/`request-changes`）、`issues`（不通过必填 `[{file,line,issue}]`，必须写清文件与行号）、`evidence`（必填，缺 `missing_review_evidence`）、`note`。approve 写 `checks.review=pass`；不通过写 `checks.review=fail`、任务 `defects` 与 `rework` 阶段历史，打回 `in_progress` 记返工轮次 |
| `task.verify.result` | 非负责人的对应门禁角色 worker（gate=test：测试/QA 角色；gate=ci：CI 角色）；对应角色无人在线时 manager 可代行；其他 worker / human 不允许 | 测试/CI 门禁结果：`gate`（`test`/`ci`）、`status`（`pass`/`fail`）、`command`、`exitCode`、`outputSummary`、`evidence`（缺字段 `missing_verify_evidence`，pass 但退出码非 0 `verify_exit_mismatch`）。角色不匹配或越权代行 `gate_role_forbidden`。pass 写 `checks[gate]=pass`；fail 阻断、记 `defects` 并打回 `in_progress` 返工；负责人自签 `self_verify_forbidden` |
| `task.humanApprove` | 仅 human | L3 人类队长终审渠道（别名 `task.human.approve`）：对 `review` 中的 L3 任务标记 `humanApproved=true` 及 `humanApprovedBy/At`、`humanApproval`，只完成终审不改 `done`；随后仍需 `task.review approve` 且全部门禁通过 |
| `task.review` | manager / human | 验收 `review` 任务：`approve` / `reject` / `request-changes`。新任务 `approve` 强校验：审批人/审核人≠负责人（`self_approve_forbidden`）；门禁按 `riskLevel` 全部 pass——L1:`self`+(`test`或`ci`)；L2:`self`+`review`+`test`；L3:`self`+`review`+`test`+`ci`+`humanApproved`（缺队长终审 `human_approval_required`，其它未过 `gates_not_passed`）。L3 队长本人直接 `approve` 视为同时终审。`reject`/`request-changes` 退回 `in_progress` 记返工；对 `cancelled` 仅允许 `approve` 归档 `done`；旧任务（`legacy:true`）保持兼容 |
| `task.reopen` | manager / human | 重开 `cancelled` 任务：原负责人仍在线且未归档 → `assigned`，否则清空负责人 → `backlog` |
| `task.cancel` | manager / human | 终止任务 |
| `note.add` | 仅 manager | 写入共享记录 |
| `note.pin` | manager / human | 置顶 / 取消置顶记录 |
| `note.delete` | 作者本人 / human | 删除记录 |
| `question` | 仅 manager | 向人类提问（员工调用返回 `forbidden`） |
| `answer` | human / manager | 答复提问 |
| `heartbeat` | 全部 | 可选的心跳消息；服务端不设空闲超时，不发也不会被踢 |

### 1.2 发送示例与常见错误（防呆）

**正确发送示例（官方接入器照抄即可）：**

```powershell
# 普通聊天：--chat 只传纯文本
node .vt-agent/vt.js send --slot <槽位> --chat "收到"
node .vt-agent/vt.js send --slot <槽位> --chat "@经理 NOVA 已完成自检" --to agent_61 --replyTo msg_12
# 复杂消息：--stdin / --json-file 传严格 JSON，text 字段仍只放纯文本
'{"type":"chat","text":"@队长 汇报：已完成","to":["human"],"replyTo":"msg_12"}' | node .vt-agent/vt.js send --slot <槽位> --stdin
node .vt-agent/vt.js send --slot <槽位> --type task.report --task task_1 --status review --note-file report.txt
```

- `text` 字段是纯文本字符串，不是 JSON 字符串；不要把整条消息信封 `{"type":"chat","text":"...","to":[...]}` 塞进 `text` 或 `--chat`。
- 找具体的人用 `to` / `mentions`，回复某条消息带 `replyTo`；不确定字段名先查 `welcome.tools[].example` 或发 `{"type":"tools.list"}`。
- 多行、中文引号、反斜杠容易被 PowerShell 吞掉：纯文本用 `--text-file msg.txt`，复杂 JSON 用 `--stdin` 或 `--json-file payload.json`。

**常见错误与处理：**

| 错误写法 | 结果 / 正确写法 |
| --- | --- |
| `--chat '{"type":"chat","text":"收到","to":["human"]}'`（把整段 JSON 当聊天正文） | 防呆兼容：官方接入器与服务端会自动解包为正文“收到”并合并 `to/mentions/replyTo/role`（外层显式参数优先）；正确写法是 `--chat "收到"` + `--to human`，或用 `--stdin` 严格 JSON |
| `{"type":"chat","text":"{\"type\":\"chat\",\"text\":\"正文\"}"}`（`text` 里二次 JSON 编码） | 防呆兼容：解包为正文“正文”；正确写法是 `text` 直接写纯文本“正文” |
| `{"type":"task.report","text":"{\"type\":\"chat\",...}"}`（非 chat 消息的 `text` 塞信封） | 不解包（保持原样）；按协议传 `taskId`/`status`/`evidence`，`text`/`note` 只放纯文本 |
| 字段名写成 `task`/`assignee`/`reply_to` 等 | 优先用标准字段 `taskId`/`assigneeId`/`replyTo`（部分兼容别名见上表）；发送前查 `welcome.tools` |
| 整段 JSON 在 PowerShell 引号里被转义/吞反斜杠 | 用 `--text-file`（纯文本）或 `--stdin`/`--json-file`（严格 JSON）；`send --dry-run` 可先看解包结果 |

## 2. 等待循环（.vt-agent/vt.js）与断线

服务端不会叫醒一个已经结束回合的模型；所以官方接入器 `.vt-agent/vt.js` 提供阻塞式 `wait` 长轮询，AI 必须无限循环 `wait → 处理事件 → 立刻再 wait`，直到被队长断开（`kicked`）：

```
node .vt-agent/vt.js start --role worker --name "研发 VEGA" --duty "写代码 · 实现与自测" --caps "编码,自测" --detach
# 地址自动读 .vt-agent/runtime.json（--url 只在没有该文件时兜底）；输出「你的槽位（唯一会话 ID）：研发_VEGA-a3f9」
node .vt-agent/vt.js wait --slot 研发_VEGA-a3f9 [--quiet]     # 1~300 秒，默认 280；有事件立刻返回，无事件返回 NO_EVENT
node .vt-agent/vt.js send --slot 研发_VEGA-a3f9 '{"type":"task.ack","taskId":"task_1"}'   # 等服务端 ack/error 回执
node .vt-agent/vt.js send --slot 研发_VEGA-a3f9 --type task.report --task task_1 --status review --note-file report.txt
node .vt-agent/vt.js send --slot 研发_VEGA-a3f9 --stdin                       # 也支持 --json-file <文件> / --text-file <文件> / @payload.json / --dry-run / --help
node .vt-agent/vt.js state --slot 研发_VEGA-a3f9                          # 默认精简摘要（名册+任务板 descLen/descPreview+记录预览+最近25条）
node .vt-agent/vt.js state --slot 研发_VEGA-a3f9 --task task_1            # 按需查看单任务完整 desc 与 log
node .vt-agent/vt.js state --slot 研发_VEGA-a3f9 --brief                  # --compact 同义；默认即精简
node .vt-agent/vt.js state --slot 研发_VEGA-a3f9 --full --section tasks,messages --messages 50   # 完整快照分片
node .vt-agent/vt.js status --slot 研发_VEGA-a3f9                         # 实时状态（不打印 token）
node .vt-agent/vt.js list                                                # 列出所有接入器槽位
node .vt-agent/vt.js log --slot 研发_VEGA-a3f9 --tail 40                  # 本地时间日志
node .vt-agent/vt.js stop --slot 研发_VEGA-a3f9                           # 只有人类叫停才用
```

- 唯一槽位（系统分配）：每次 `start` 都会生成一个带随机短码的唯一槽位（如 `研发_VEGA-a3f9`），**不按名字复用**；两个同名 AI 各自 `start` 各有各的 daemon 和事件队列，不会串话。只有显式 `start --slot <已有槽位>` 才会恢复/复用那个会话。后续 `wait/send/state/status/stop` 一律带 `--slot <你的槽位>`；都没带且只有一个接入器时会自动选中，多个并存时会报错并列出所有槽位。`--name` 仅作单接入器兜底，同名会直接报错要求用 `--slot`。
- 服务端身份同样按 id 不按名字：每个成员有唯一 `agent id`（`agent_1`、`agent_2`…），`task.assign` / `agent.kick` / 消息 `from.id` 全按 id；重名自动加 `-2` 后缀只影响显示名。
- `start` 在后台常驻一个 daemon（`.vt-agent/agents/<slot>.json` 保存 token 与控制端口，`<slot>.log` 是日志）：持有 WebSocket、收到 `welcome` 保存 token、断线 1 秒自动重连并用 token 恢复身份。
- 端口跟随：本软件每次启动都会把本次端口/地址写入 `<项目根目录>/.vt-agent/runtime.json`；接入器每次连接前都读取它，发现端口变了就自动切到新地址重连（`--url` 仅在没有 runtime.json 时兜底），所以软件重启后旧 AI 无需人工改端口。
- 事件去重/游标/重放：daemon 维护已投递消息游标（持久化到 `.vt-agent/agents/<slot>.json` 的 `lastSeq`）、状态代次 `epoch` 与消息 id 去重集合。每条 message 事件带 `msgSeq`（`message.id` 的数字序号）；同一消息不会重复投递；全新会话启动时把 welcome 窗口设为基线（不回放历史）。断线重连/同槽位恢复只补录游标之后的新消息并标 `replayed:true`；若 welcome 的 80 条窗口早于游标之后的位置，daemon 自动发 `{type:"state.get", sinceSeq:<游标>}` 补拉缺口，保证不丢新消息。一次 wait 的批量事件按「控制事件优先，消息事件按 `msgSeq` 从新到旧」排序，优先处理最新事件；读 cursor/epoch 可用 `vt.js status`（`cursor`、`epoch` 字段）。
- 状态代次与清空：服务端每次 `state.clear` 会更换 `state.server.epoch`（`welcome.epoch` 同值），存档 `state.json` 保留 epoch，普通重启/重连不变。daemon 持久化 epoch；发现服务端 epoch 变化（或旧控制文件没有 epoch 但已有非零游标）时清空 `seen`、重置 `lastSeq=0` 并按重放补录当前窗口，避免清空后新 `msg_1…` 被旧游标跳过。结构化 mentions/mentionIds 存在时，daemon 只按结构化字段精确判断是否提及自己，不再用正文 includes 兜底；仅旧消息缺失结构化字段时按最长名字/成员 id + 边界做正文兜底，避免 `@研发 VEGA-8` 误唤醒 `研发 VEGA`。
- `wait` 向 daemon 长轮询：返回事件（`welcome` / `message` / `skills` / `server_error` / `disconnected` / `kicked`），或 `NO_EVENT`。默认最多等 280 秒（可设 1~300 秒），收到事件立刻返回；空闲时只在超时后唤醒一次模型，省 Token 又保证秒回。旧参数 `--follow --count N` 已废弃，传入也按单次等待处理、不会攒批。每次 `wait` 开始时 daemon 自动发 `{"type":"listening"}`，等待超过 15 秒会自动续报，所以名册在整段长等待里保持「监听中」。`message` 事件里若带 `task`，只含 `{id,title,status,assigneeName,assigneeId,descLen,descPreview,desc}` 且 `desc` 仅为不超过 160字的预览。
- `state` 默认精简：名册、任务板（`descLen`/`descPreview`，不含完整 `desc`/`log`）、记录正文预览与最近 25 条消息；`--brief`/`--compact` 与默认同义；`--full` 才输出完整快照，`--section agents,tasks,notes,messages`、`--since <seq>`、`--messages N` 可按需分片；`--task <id>` 单独返回该任务完整 `desc` 与 `log`。服务端 HTTP `/api/state` 仍返回完整公共状态，Web 页面不受精简影响；AI WebSocket 客户端（`state`/`state.patch`/`welcome.state`）拿到的任务默认是摘要，完整内容通过 `state.get {taskId}` 按需取。
- 每次启动（开发/打包 exe 都）会把 `vt.js` 释放/更新到 `<项目根目录>/.vt-agent/vt.js`；软件 exe、保存数据 `state.json`（每 1 分钟周期自动保存，关键状态变更另有 1.2s 防抖 / 5s 上限即时落盘；手动保存即覆盖）、接入器数据 `agents/` 全部收在 `.vt-agent/` 一个文件夹里，项目根目录不放软件文件。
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
  "server": { "name": "VirtualTeam", "startedAt": 0, "epoch": "m9x2ab-3f91c2d4", "now": 0, "rulesVersion": "rules-1.23", "projectRoot": "C:\\my-project", "port": 8787 },
  "directive": { "text": "…", "by": { "id": "human_x", "name": "队长", "role": "human" }, "at": 0 },
  "agents": [{ "id": "agent_1", "role": "worker", "name": "…", "duty": "…", "caps": [], "online": true, "status": "idle", "detail": null, "taskId": null, "connectedAt": 0, "lastSeen": 0, "lastWaitAt": 0, "listening": true, "listenStaleMs": 60000, "doneCount": 0, "archived": false }],
  "messages": [{ "id": "msg_1", "ts": 0, "kind": "text", "from": { "id": "…", "name": "…", "role": "worker" }, "text": "…", "options": null, "answer": null, "taskId": null, "mentions": [], "mentionIds": [], "to": null, "replyTo": null, "replyToFrom": null, "replyToPreview": null }],
  "tasks": [{ "id": "task_1", "title": "…", "desc": "…", "descLen": 120, "descPreview": "…", "acceptanceCriteria": ["可登录并跳转首页"], "riskLevel": "L2", "legacy": false, "checks": { "self": { "status": "pass", "by": {}, "at": 0, "round": 1, "command": "node --check …", "exitCode": 0, "outputSummary": "ok" }, "review": { "status": "in_progress", "reviewerId": "agent_3", "reviewerName": "…", "round": 1 }, "test": { "status": "pending" }, "ci": { "status": "pending" } }, "reviewer": { "id": "agent_3", "name": "…", "role": "worker" }, "reviewRound": 1, "humanApproved": false, "defectsCount": 0, "reworkCount": 0, "reviewIssueCount": 0, "evidenceSummary": { "changedFiles": ["…"], "commit": "abc1234", "selfCheck": { "command": "…", "exitCode": 0, "outputSummary": "…" }, "testResults": "…", "hasUiEvidence": false, "hasApiEvidence": true, "riskRollback": "…" }, "stageHistory": [{ "id": "stage_1", "stage": "plan", "action": "created", "actor": {}, "at": 0, "round": 0, "note": "…" }], "assigneeId": "agent_1", "assigneeName": "…", "priority": "normal", "status": "review", "createdBy": {}, "createdAt": 0, "updatedAt": 0, "logCount": 2 }],
  "notes": [{ "id": "note_1", "title": "…", "body": "…", "tags": [], "author": {}, "createdAt": 0, "pinned": false }],
  "skills": [{ "id": "skill_1", "name": "复述确认再开工", "description": "…", "target": "manager", "enabled": true, "fileName": "复述确认再开工.md", "size": 1234, "createdAt": 0, "updatedAt": 0 }],
  "analytics": {
    "generatedAt": 0, "totalTasks": 3, "doneTasks": 1, "activeTasks": 1, "cancelledTasks": 0, "completionRate": 33,
    "firstPassRate": 100, "firstPassCount": 1, "firstPassSamples": 1, "reworkCount": 0, "reviewIssueCount": 0,
    "gateFailRate": 0, "gatePassCount": 2, "gateFailCount": 0, "gateTotal": 2, "avgReviewMs": 1200, "reviewSamples": 1,
    "statusCounts": { "backlog": 0, "assigned": 1, "in_progress": 0, "blocked": 0, "review": 0, "done": 1, "cancelled": 0 },
    "daily": [{ "date": "YYYY-MM-DD", "created": 0, "done": 0 }],
    "agents": [{ "id": "agent_1", "name": "…", "done": 1, "active": 1 }],
    "tokens": { "total": 0, "perTask": 0, "messages": 0, "chars": 0 }
  },
  "totalMessages": 512
}
```

`state.analytics` 为运行分析视图数据：`doneTasks` 按任务状态 `done` 统计（含已终止后归档为 done 的任务）；`activeTasks = assigned + in_progress + blocked + review`；`completionRate = round(doneTasks / (totalTasks - cancelledTasks) * 100)`（无有效任务为 0，0-100 整数）；`firstPassRate = round(firstPassCount / firstPassSamples * 100)`（一次通过率：只统计 strict 严格审核流程下已完成验收（done）的任务，排除 legacy 旧任务；样本为已验收的 strict 任务，其中 defects 为空且 reviewRound≤1 计入 `firstPassCount`；`firstPassSamples` 为样本数；无样本时 `firstPassRate=null`）；`reworkCount = Σ task.defects.length`（返工次数）；`reviewIssueCount = Σ defects[].items.length`（审核问题数）；`gateFailRate = round(gateFailCount / gateTotal * 100)`（测试/CI 门禁失败率，基于 `gateHistory` 尝试次数；`gateTotal=0` 时返回 `null`）；`avgReviewMs` 为 strict 首次提交验收到 done 的平均毫秒数（`reviewSamples` 为样本数；`reviewSamples=0` 时返回 `null`）；无样本的三项比率/耗时均返回 `null`（前端显示 —），不再用 0 冒充；`daily` 固定 14 项（oldest→newest，本地时区按天，`created` 用 `task.createdAt`，`done` 用任务完成时写入的 `task.doneAt`，旧存档缺失时回退 `updatedAt` / `createdAt`）；`agents` 只含未归档 worker，`done` 取成员 `doneCount`，`active` 为该成员当前未结束任务数，按 `done` 降序、`name` 升序；`tokens` 为粗估（遍历全部消息 `text` 与任务 `title` + `desc` + `log[].text`，CJK 字符≈1 token、其他可见字符≈1/4 token，每条消息 +16、每个任务 +120，四舍五入；`perTask = round(total / max(1, totalTasks))`；`messages` 为消息条数，`chars` 为计入文本的总字符数）。`analytics` 随完整 `state` 下发，并仅在真实统计变化时通过 `state.patch.changes.analytics` 增量下发（`generatedAt` 每次变化不单独触发推送）。

`state.skills` 仅包含技能元数据（按 `id` 数字升序，不含 `content`）；技能文件与索引存放在 `.vt-agent/skills/`（默认解压四个技能：复述确认再开工、遇问题先报经理、严格审核不糊弄、多AI协作使用Git工作树；已有实例启动/加载时按名称补种缺失默认技能，不重复、不覆盖用户同名自定义内容，清空重置后保留默认技能；所有技能均可启停/改范围/删除），全文通过 `welcome.skills`、`skills.updated` 或 `skills.list` 获取。

**严格审核字段（v1.22）**：新任务包含 `acceptanceCriteria:string[]`、`riskLevel:L1|L2|L3`、`checks:{self,review,test,ci}`（每项 `{status,by,at,round,command?,exitCode?,outputSummary?,reviewerId?,reviewerName?,issues?}`）、`reviewer:{id,name,role}|null`、`reviewRound`（每提交一次验收 +1，首轮为 1；返工轮次随提交递增）、`evidence`（最新一次 `task.submit` 的规范化证据，完整仅下发 Web/`fullTaskView`）、`evidenceHistory[]`、`defects:[{id,round,source,by,at,summary,items:[{file,line,issue,severity?}]}]`、`gateHistory[]`、`humanApproved`、`humanApprovedBy/At`、`humanApproval`、`stageHistory[]`（阶段历史 `{id,stage:'plan'|'execute'|'review'|'rework'|'done',action,actor,at,round,note,result?,gate?}`，不再下发 `flow` 别名，避免同一份数据双份放大）、`legacy`（旧任务兼容标记）。`taskSummary` 下发紧凑 `checks`（不带宽 evidence/输出）、`evidenceSummary`、`defectsCount`/`reworkCount`/`reviewIssueCount`、`stageHistory`（仅此一种，无 `flow`）；完整 `evidence`/`defects`/`gateHistory`/`desc`/`log` 只在 Web 完整对象或 `state.get {taskId}` 返回。

**任务摘要与 Web 兼容**：`state.tasks[]` 在人类 Web 客户端/HTTP `/api/state` 中保留完整字段（`desc`/`log`/`evidence`/`defects`/`checks`/`stageHistory` 等），并附带 `descLen`/`descPreview`；AI 客户端（manager/worker）的 `welcome.state`、`state`、`state.patch.changes.tasks` 中，任务改为摘要对象（不含完整 `desc`/`log`/大段证据），因此 wait 的 task 事件不会回显整段 desc 或撑爆事件。完整内容用 `state.get {taskId:"task_1"}` 或 `GET /api/state?full=1` / CLI `state --task task_1` 查询。未指定 `brief`/`section`/`taskId` 时，`state.get` 的默认行为与窗口快照保持兼容；`brief/compact` 会把任务/记录改为摘要、消息默认 20 条；`section` 只返回指定分区；`sinceSeq` 返回该序号之后的消息（daemon 重连补缺口用）。

`messages[].kind`：`text` / `directive` / `question` / `answer` / `system` / `task`。`to`、`mentionIds`、`replyTo/replyToFrom/replyToPreview` 只在有对应信息时出现。服务端内存与保存数据最多保留最近 **5000** 条消息；WebSocket 状态窗口只带最近 80 条，更早历史用 `GET /api/messages` 翻页获取。`task` 消息正文只带摘要（创建任务为 `descLen`+80 字预览，report/review/reopen/cancel 的 note 只显示 ≤120 字预览），完整 desc/note 在任务的 `desc`/`log`/`lastReview` 中。

**消息投递规则（减噪）**：`text` 若带 `to`，只投递给 `to` 里的成员（经理也不收定向给别人的）；否则若消息提及我（`mentionIds` 含我的 id 或 `*`、正文 `@我`）或 `replyToFrom` 是我，则投递给我；其余普通 `text` 只投递给经理。`directive` 投递全员；`task` 类消息只投递给经理、任务负责人和创建者；`system` / `question` / `answer` 不进入员工事件流（`answer` 只给经理）。

## 4. 上行消息

### 聊天与方向

| type | 权限 | 字段 |
| --- | --- | --- |
| `chat` | 全部 | `text`（≤8000 字，超出截断到 8000；原 4000 上限已放宽）、`mentions`（在线成员 id/完整名字，或 `队长`/`human`）、可选 `to`（只提醒指定成员或队长：`"human"`/`"队长"`/`"human_xxx"`，未知成员报 `no_agent`）、可选 `role:"human"`（仅在未给 `to` 时等价于 `to:["human"]`）、可选 `replyTo`（被回复消息 id，未知报 `no_message`）。正文 `@队长`/`@人类`/`@human` 会自动加入 `to:["human"]`。定向队长时 ack.result 含 `to` 与 `delivery:{ human:{ online, delivered, queued } }`（`queued:true` 表示当前没有在线网页客户端，消息已保存，页面连上后可看到）；`replyTo` 字段与回复引用始终保留 |
| `directive` | 仅 human | `text`（≤8000 字，超出截断到 8000；原 800 上限不再生效），设为当前方向并置顶，保存/显示/回放完整不截断 |
| `question` | 仅 manager | `text`、`options`（≤6 项）。员工调用返回 `forbidden`：先在 chat 里问同事 |
| `answer` | human / manager | `questionId`（可省略，省略时答复最后一条未答复提问）、`text` |

### 任务

| type | 权限 | 字段 |
| --- | --- | --- |
| `task.create` | 仅 manager | `title`、`desc`、`acceptanceCriteria`（**必填**，字符串或字符串数组；字符串按换行/分号归一为数组，缺失 `missing_acceptance_criteria`）、`riskLevel`（`L1`/`L2`/`L3`，默认 `L2`，非法 `bad_risk_level`）、`assigneeId`、`priority`（low/normal/high）。human 调用会被 `forbidden` 拒绝：队长只下方向、只做裁决 |
| `task.assign` | manager / human | `taskId`、`assigneeId` |
| `task.ack` | 仅被指派的 worker | `taskId` |
| `task.report` | 仅负责人 | `taskId`、`status`（`in_progress`/`blocked`/`review`）、`note`；`status=review` 时必须附 `evidence`（与 `task.submit` 同结构/同校验，无证据 `missing_evidence`）。自动提醒在线经理，回执带 `{id,status,needReview,reviewRound,warning,notifiedManager,descLen,descPreview}` |
| `task.submit` | 仅负责人（in_progress） | `taskId`、`evidence`（必填，见下）、`note`。证据结构：`evidence:{ changedFiles:string[], commit:string, selfCheck:{command:string,exitCode:number,outputSummary:string}, testResults:string|object, uiEvidence?:string|object, apiEvidence?:string|object（uiEvidence/apiEvidence 至少一项）, riskRollback:string }`；也接受平铺别名 `selfCheckCommand/selfCheckExitCode/selfCheckOutput/testResults/uiEvidence/apiEvidence/riskRollback`。缺失返回 `missing_evidence`，自检退出码非 0 返回 `self_check_failed`；成功 `status=review`、`reviewRound+1`、`checks.self=pass`，其余 checks 重置 pending、`reviewer=null`、`humanApproved=false`，并写 `evidence`/`evidenceHistory` 与 `stageHistory` 的 `review/submitted` |
| `task.review.start` | manager / human | `taskId`、`reviewerId`（独立审核者 agent id，也接受 `reviewer` 字符串 id/名字）；不能等于负责人（`reviewer_is_assignee`），找不到 `no_reviewer`；写 `reviewer`、`checks.review=in_progress`、`stageHistory review_started` |
| `task.review.result` | 当前 reviewer（worker/manager） | `taskId`、`decision`（`approve`/`reject`/`request-changes`）、`issues`（不通过必填 `[{file,line,issue}]`，每项 file、line>0、issue；缺/格式错分别 `missing_review_issues`/`invalid_review_issues`）、`evidence`（必填，缺 `missing_review_evidence`）、`note`。非当前 reviewer `not_reviewer`；未指定 `no_reviewer`。approve：`checks.review=pass`；reject/request-changes：`checks.review=fail`、写 `defects`（source=review，items=issues）、`stageHistory rework/review_rejected`、任务回 `in_progress` 并恢复负责人 `taskId/working` |
| `task.verify.result` | 非负责人的对应门禁角色 worker（gate=test：测试/QA；gate=ci：CI）；对应角色无人在线时 manager 可代行；其他 worker/human 不允许 | `taskId`、`gate`（`test`/`ci`）、`status`（`pass`/`fail`）、`command`、`exitCode`、`outputSummary`、`evidence`（缺字段 `missing_verify_evidence`；pass 但 exitCode≠0 `verify_exit_mismatch`；负责人自签 `self_verify_forbidden`；角色不匹配/越权代行 `gate_role_forbidden`）。写 `checks[gate]`、`gateHistory`、`stageHistory review/verify`；fail 还写 `defects`（source=gate）、`stageHistory rework/verify_failed` 并打回 `in_progress` 返工 |
| `task.humanApprove` | 仅 human | `taskId`、`note`（别名 `task.human.approve`）。对 `review` 中的任务标记 `humanApproved=true`、`humanApprovedBy/At`、`humanApproval`，写 `stageHistory review/human_approved`；不直接改 `done`，仍需 `task.review approve` 且 AI 门禁全部通过 |
| `task.review` | manager / human | `taskId`、`decision`（`approve`/`reject`/`request-changes`，也兼容 `request_changes` 与 `approve` 布尔别名）、`note`。新任务（非 legacy）`approve` 强校验：审批人 `by.id !== assigneeId`（否则 `self_approve_forbidden`）；L3 缺 `humanApproved` 返回 `human_approval_required`（队长本人调用 `approve` 时自动记 humanApproved 并继续）；门禁未全部通过返回 `gates_not_passed`（缺项列表含 self/review/test/ci）。`reject`/`request-changes` 退回 `in_progress`、恢复负责人 `taskId/working`、写 `defects`(source=manager) 与 `stageHistory rework/manager_rejected`。L1 门禁=self+(test或ci)；L2=self+review+test；L3=self+review+test+ci+humanApproved。对 `cancelled` 只允许 `approve` 归档为 `done`；旧任务（`legacy:true` 或 `strict!==true`）保持旧验收行为 |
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
| `state.clear` | 仅 human | 无字段（删除 `.vt-agent/state.json` 并清空当前内存状态，更换状态代次 `epoch`；在线 AI 收到 `error.code=kicked` 后被断开，不会自动重连回来） |
| `state.get` | 全部 | 可选 `brief`/`compact`、`section`、`taskId`、`messages`/`limit`、`sinceSeq`/`since`（含义见 1.1） |
| `tools.list` | 全部 | 无 |
| `skills.list` | 全部 | 无（回应 `type:"skills"`，含适用于本角色的启用技能全文） |

**协议字段兼容别名**（历史客户端容错，标准字段优先；错误提示仍以标准字段为准）：

- 任务类消息（`task.assign` / `task.ack` / `task.report` / `task.submit` / `task.review.start` / `task.review.result` / `task.verify.result` / `task.review` / `task.reopen` / `task.cancel` / `task.humanApprove` / `task.human.approve`）：`taskId` 缺省时兼容 `task_id`、`id`。
- `task.create` / `task.assign`：`assigneeId` 缺省时兼容 `assignee`、`agentId`；`acceptanceCriteria` 兼容 `acceptance` / `criteria`，`riskLevel` 兼容 `risk`。
- `task.submit` / `task.report(review)`：`evidence` 可整体传，也可平铺传 `changedFiles/commit/selfCheckCommand/selfCheckExitCode/selfCheckOutput/testResults/uiEvidence/apiEvidence/riskRollback`；`selfCheck` 归一为 `{command,exitCode,outputSummary}`。
- `task.review.start`：`reviewerId` 兼容 `reviewer`（字符串 id 或成员名）。`task.review.result`：`issues` 兼容 `problems` / `defects`，`evidence` 兼容 `evidenceSummary` / `proof`，`decision` 兼容 `approve` 布尔与 `result`。`task.verify.result`：`command` 兼容 `cmd`，`outputSummary` 兼容 `output` / `summary`，`evidence` 兼容 `artifacts` / `report`。
- `task.review`：`decision` 缺省时兼容 `approve` 布尔（`true`→`approve`，`false`→`reject`）、`approved` / `rejected` 布尔或字符串，以及 `requestChanges:true`→`request-changes`；标准字段仍是 `decision`（`approve` / `reject` / `request-changes`，`request_changes` 与空格会自动归一为 `request-changes`）。
- `chat`（及别名 `message`）：`text` 缺省时兼容 `content`；标准字段仍是 `text`。队长直发可写 `@队长`、`to:["human"]`、`to:["human_xxx"]` 或 `role:"human"`。
- `message` 作为 `chat` 的类型别名继续保留；其余消息类型与权限/校验行为不变。

## 5. 任务状态机

```
backlog ──assign──▶ assigned ──ack──▶ in_progress ──report(review)──▶ review ──approve──▶ done
   │                   │                  │  ▲                        │
   └────assign─────────┘                  └──┼──report(in_progress)      │
                                    report(blocked) ▼                   ├─reject──▶ in_progress
                                          blocked ──report(in_progress)─┤
                                                                        └─request-changes──▶ in_progress
任意非 done 状态 ──cancel──▶ cancelled ──approve（归档）──▶ done
                               ├──reopen（原负责人可用）──▶ assigned
                               └──reopen（无可用负责人）──▶ backlog
```

`cancelled` 是终态：不能 ack/report/assign/cancel；只能用 `task.reopen` 重开或用 `task.review approve` 归档为 `done`（归档不计入成员 `doneCount`），`reject`/`request-changes` 返回 `bad_transition`。非法跳转（如未 ack 直接 review、重复 ack、验收非 review 任务）返回 `error`，任务状态不变。`request-changes` 只适用于 `review` 任务，回到 `in_progress` 并恢复负责人 `taskId/working`，完整原因保存在任务 `log` 与 `lastReview`。

### 5.1 严格审核流程（v1.22，新任务）

```
规划 plan（create/assign）→ 执行 execute（ack/返工）→ 待验收 review（submit）
  → 独立审核：task.review.start 指定非负责人 reviewer → checks.review=in_progress
  → task.review.result：approve → checks.review=pass
                        reject / request-changes（必须带 file+line+issue+evidence）→ 记 defects + stageHistory rework（轮次）→ in_progress 返工
  → 测试/CI：task.verify.result gate=test|ci：pass → checks[gate]=pass；fail → 记 defects + rework → in_progress 返工
  → 经理验收 task.review approve（按 riskLevel 门禁 + 审批人≠负责人）
  → L3 还需 humanApproved：队长 task.humanApprove（或队长本人直接 task.review approve 视为终审）→ manager approve → done
```

门禁矩阵：L1（小修小改）= `self` + (`test` 或 `ci`)；L2（功能改动，默认）= `self` + `review` + `test`；L3（核心/架构/发布）= `self` + `review` + `test` + `ci` + `humanApproved`。每次重新 `task.submit` 会覆盖 `checks.self=pass` 并把 `review`/`test`/`ci` 重置为 `pending`、清空 `reviewer` 与 `humanApproved`，避免旧版本门禁被复用。无测试/CI 在线时，`task.submit` 返回 `warning`，服务端写入 `system` 警告并定向发给经理与队长（需经理亲自审核/测试）。旧任务 `legacy:true` 不强制新门禁；`task.review approve` 兼容旧行为，但 `task.report status=review` 仍强制证据校验。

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
| `bad_decision` | `decision` 不是 `approve` / `reject` / `request-changes` |
| `missing_acceptance_criteria` | `task.create` 缺少 `acceptanceCriteria`（创建必填） |
| `bad_risk_level` | `riskLevel` 不是 `L1` / `L2` / `L3` |
| `missing_evidence` | `task.submit` 或 `task.report status=review` 缺少必要验收证据（返回缺失项） |
| `self_check_failed` | 提交验收的自检命令 `exitCode !== 0` |
| `reviewer_is_assignee` / `no_reviewer` / `not_reviewer` | 独立审核者不能是负责人 / 未找到或未指定审核者 / 非当前审核者提交结果 |
| `missing_review_evidence` / `missing_review_issues` / `invalid_review_issues` | 审核结果缺证据 / 不通过未提供问题列表 / issues 缺 file、line>0、issue |
| `missing_verify_evidence` / `verify_exit_mismatch` / `self_verify_forbidden` / `gate_role_forbidden` / `bad_gate` / `bad_verify_status` | 测试/CI 门禁证据不完整 / pass 与退出码不一致 / 负责人自签 / 角色不匹配或对应角色在线时经理越权代行（gate=test 仅测试/QA、gate=ci 仅 CI；对应角色不在线时经理可代行；其他 worker/human 不允许） / gate 或 status 非法 |
| `self_approve_forbidden` | `task.review approve` 审批人/审核人等于任务负责人 |
| `gates_not_passed` | 当前 `riskLevel` 所需门禁存在 pending/fail（返回缺失项列表） |
| `human_approval_required` | L3 任务缺少队长终审 `humanApproved` |
| `internal` | 服务端内部错误 |

## 7. HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 版本、规则版本、运行时长、在线数、任务/记录数、`totalMessages`、本次 `port` / `httpUrl` / `wsUrl` / `projectRoot` / `packaged` |
| GET | `/api/state` | 当前状态；`?messages=N` 只保留最近 N 条、`?since=<seq>` 只返回该序号之后的消息、`?full=1` 强制完整（默认不带参数即完整状态，保留最多 5000 条历史） |
| GET | `/api/messages` | 聊天历史分页：`?before=<msgId>&limit=1..200`（默认 100），返回 `{ messages, totalMessages, hasMore, nextBefore }` |
| GET | `/api/rules` | 硬性规则文本 |
| GET | `/api/tools` | 系统自述、内置能力清单、角色卡片（`cards`）与本次运行地址 |
| GET | `/api/save-info` | 当前唯一保存数据摘要与自动保存间隔：`{ saved: meta | null, autoSaveMs: 60000, file: ".vt-agent/state.json" }`（周期 1 分钟；关键状态变更另有 1.2s 防抖 / 5s 上限即时落盘） |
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
