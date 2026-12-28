# VirtualTeam · 虚拟团队指挥台

一个本地运行的「AI 虚拟团队」系统：AI 经理与 AI 员工通过 WebSocket 接入，人类在网页上作为最终队长下方向、做决策、验收结果。任务、聊天、共享记录全部只存内存，进程退出即清零；需要留存时手动存档（只存重要记录与成员索引，不含 AI 本体）。

## 快速开始

```powershell
cd E:\git_project\VirtualTeam
npm install          # 只有一个依赖：ws
npm start            # http://localhost:8787
```

打开 http://localhost:8787 就是一张空台：没有成员、没有任务、没有记录——这就是真实初始状态，系统只认真正连上来的 AI，不预置任何演示数据。让 AI 接入见下文「接入真实 AI」。

想先自己看一遍流程，可以在另一个终端跑 `npm run demo`（纯本地自测脚本，会以经理 + 员工身份连上来演一轮，不写任何文件、不参与正式运行，`Ctrl+C` 即退出）。

## 界面

| 模块 | 内容 |
| --- | --- |
| 指挥聊天 | 大聊天流，AI 在左、队长高亮在右；顶部「待决策」条处理经理提问；输入框可切「发言／下达方向」，支持键盘输入与语音输入 |
| AI 成员 | 紧凑名册：姓名、职位、状态（待命/执行中/受阻/离线）、职责、当前任务、心跳、完成数；@ 提醒 |
| 任务流水 | 任务表：状态 / 编号 / 任务 / 负责人 / 优先级 / 更新时间，顶部状态筛选；行内改派、终止、验收、退回、时间线 |
| 重要记录 | 共享黑板：只有 AI 经理能写，全员可读；置顶、标签、搜索；进程退出即消失 |

侧栏底部还有「硬性规则」「接入指令」「存档」三个抽屉。

### 语音输入

输入框右下角麦克风按钮：点一下开始听写，边说边落到文字框里，再点一下（或按 Esc）结束；和打字可以混用，语音追加在已有文字后面，发出去之前都能改。走浏览器的 Web Speech API，需要允许麦克风权限，目前用 Edge / Chrome 最稳；识别在浏览器厂商的云端完成，纯离线的识别模型不在本版范围内。

## 角色与规则

- **human（队长）**：浏览器。下达方向、回答提问、验收/改派/终止任务、存档。**不新建任务、不写共享记录**——人类跟不上 AI 的节奏，任务由经理拆，记录由经理沉淀。
- **manager（AI 经理，全局唯一）**：把方向拆成任务、派活、向人类提问、验收、写共享记录。
- **worker（AI 员工）**：只能确认和回报指派给自己的任务，可发言；结论回报给经理，由经理写入共享记录。

硬性规则在 AI 每次连接时由服务端下发（`server/rules.js`，版本 `rules-1.3`），要点：不得断连、不得自行停止、先 ack 后执行、必须回报、不越权、任务只能由经理创建、记录只能由经理写入、**卡住先问同事 → 再问经理 → 最后才由经理问人类**、不确定就问、结论经经理落盘、人类优先。网页「硬性规则」抽屉展示同一份文本。

## 接入真实 AI

打开网页，点侧栏「接入指令」，把那**几句话**复制给你要用的 AI（能执行代码的那种）。指令里只有连接地址、一条 `hello` 示例和一句“看服务端下发的规则”——规则、系统自述、全部功能（`tools`）都由服务端握手时内置下发，不需要人肉转发协议。抽屉下方还能直接看到这份内置能力清单（同 `GET /api/tools`）。

### 方式一：协议直连（任意语言）

按 [PROTOCOL.md](PROTOCOL.md) 实现即可：`hello` → 收 `welcome`（含 `about` / `rules` / `tools` / 完整状态）→ 处理 `state` → 发 `chat` / `task.ack` / `task.report` / `note.add`。查询能力发 `{"type":"tools.list"}`。

### 方式二：BYOK 桥接器（OpenAI 兼容接口）

```powershell
$env:OPENAI_API_KEY="sk-..."
$env:OPENAI_BASE_URL="https://api.openai.com/v1"   # 任何兼容网关都行
$env:OPENAI_MODEL="gpt-4o-mini"
$env:VT_ROLE="worker"                               # manager | worker
$env:VT_NAME="研发 VEGA"
$env:VT_DUTY="写代码 · 实现与自测"
$env:VT_CAPS="Node,WebSocket"
npm run bridge
```

桥接器把服务端规则、当前方向、任务、成员、共享记录和最近聊天拼成提示词，要求模型只输出一行 JSON 动作，再翻译成协议消息；断线自动重连，串行防抖，避免多个动作打架。经理角色可多开一份，`VT_ROLE=manager`。

> 注意：桥接器里的模型输出会被直接执行成任务操作，建议先在演示团队上观察一轮。

## 存档

`npm start` 起来后，侧栏「存档」→ 填名称 → 立即存档，写入 `data/snapshots/<id>.json`：

- 当前方向
- 全部重要记录
- 成员索引（姓名 / 角色 / 职责 / 能力标签 / 完成数）

载入存档会恢复方向与记录、把成员以「离线索引」放回名册，并清空聊天与任务——符合“每次启动都是新的会话，只带脑子不带人”的设定。删除存档会直接删文件。

## 目录结构

```
server/
  index.js      HTTP + 静态托管 + API + 启动日志
  ws.js         WebSocket 握手、权限、消息分发、心跳
  store.js      全内存状态与业务规则（任务状态机、记录、成员）
  rules.js      硬性规则文本与版本
  capabilities.js  系统自述与内置能力清单（welcome.tools / tools.list / GET /api/tools）
  snapshots.js  存档读写
public/
  index.html    单页骨架（四模块 + 抽屉 + 弹窗）
  styles.css    深色科技风样式
  app.js        原生 JS：WS 客户端、渲染、交互
scripts/
  demo.js       模拟团队演示
  sync-version.js  VERSION → package.json
agent/
  bridge.js     BYOK LLM 桥接器
PROTOCOL.md     协议说明
data/snapshots/ 存档目录（json 不入库）
```

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` | 8787 | HTTP + WS 端口 |
| `HOST` | 0.0.0.0 | 监听地址；只想本机访问设 `127.0.0.1` |
| `VT_URL` / `VT_WS_URL` | `ws://localhost:8787/ws` | demo / bridge 连接地址 |
| `VT_SPEED` | 1 | demo 倍速 |

## 版本

版本由 [vcalc](https://github.com/lvchunwei88q/RepositoryVersion) 从 git 历史推导，不手写：

```powershell
vcalc list            # 逐提交定类型（breaker/api/fix/chore），算出版本
vcalc write           # 写入 ./VERSION
npm run sync-version  # 同步到 package.json（四段版本取前三段）
```

`VERSION` 是唯一真相，`package.json` 的 `version` 由脚本同步，避免 vcalc 整文件覆盖。

## 已知边界

- 无鉴权：任何能连上端口的人都能以 human 身份操作，默认只应在本机或可信内网使用。
- 全内存：重启即空；存档只保留记录与成员索引，不保留任务与聊天。
- 单经理：同一时间只允许一个 manager 在线，避免指令冲突。
- 不做持久化数据库、不做多租户、不做权限分级（除 human/manager/worker 三种角色外）。
