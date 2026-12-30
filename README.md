# VirtualTeam · 虚拟团队指挥台

一个本地运行的「AI 虚拟团队」系统：AI 经理与 AI 员工通过 WebSocket 接入，人类作为最终队长在浏览器或 VS Code 里打开指挥台下方向、做决策、验收结果。打包 exe 只是一个轻量「服务器 + H5 静态服务器 + 热更新启动器」，业务服务端和页面源码都放在可热更新的 `.vt-agent/app/` 里。任务、聊天、共享记录都在内存里运行，并自动保存到项目根目录的 `.vt-agent/state.json`（每 10 分钟自动保存一次，也可手动保存或清空），下次启动自动恢复上次的全部状态（方向、聊天记录、任务、共享记录、成员）——没有多存档，也不需要起名字。

## 快速开始

### 方式一：直接跑 exe（Windows，推荐）

把整个 `.vt-agent/` 文件夹拷到你的**项目文件夹根目录**（即 `<项目根>/.vt-agent/VirtualTeam.exe`），双击里面的 `VirtualTeam.exe` 即可；项目根目录只多这一个隐藏文件夹，不会散落 exe 和数据文件：

- **exe 只做服务器 + 热更新启动器**：打包 exe 保留控制台子系统，双击会显示一个命令行窗口（实时输出启动、热更新与保存日志，同时写入 `.vt-agent/app.log` 与 `.vt-agent/update.log`），不内嵌业务界面；启动完成后用系统默认浏览器打开指挥台（普通标签页，也可以用 VS Code 的 Simple Browser / 内置浏览器访问 `http://127.0.0.1:<端口>`）。**关闭页面不会停止服务器**（留给其他浏览器/VS Code/接入器继续用）；需要停服务器时点网页「保存」抽屉里的「停止服务器」、在控制台按 `Ctrl+C`，或在任务管理器结束 `VirtualTeam.exe`
- **启动时自动热更新**：每次双击 exe 先在最多 5 秒内探测 GitHub 上的 `release/manifest.json`：连不上 GitHub 就直接用本地 `.vt-agent/app/` 启动；连得上且远端 `releaseId` 有变化，就把最新的业务服务端与页面下载到 `.vt-agent/app/`（校验 sha256 与语法后原子替换，旧版保留为 `.vt-agent/app.prev` 供回退），用户不需要手动更新
- **端口不固定**：默认从 8787 起自动找第一个空闲端口（被占用就顺延），所以一个项目放一份 `.vt-agent`、同时开多个也不会打架；`PORT` / `VT_PORT` 可手动指定起点。每次启动会把当前端口写进 `.vt-agent/runtime.json`，官方接入器每次连接/重连都会自动读取它跟随新端口，旧 AI 不用人工改地址
- **项目根目录 = `.vt-agent` 的上一级目录**：AI 会在 `welcome.workspace.root`、`welcome.about`、`rules` 里明确收到这个路径，读文件/改代码/跑命令都在这里进行
- **软件和数据统一放在 `.vt-agent/` 一个隐藏文件夹里**：`VirtualTeam.exe`、热更新业务代码与页面 `app/`、接入器 `vt.js`、保存数据 `state.json`、端口信息 `runtime.json`、接入器数据 `agents/`、更新状态 `update-status.json` 与日志都在里面；`.gitignore` 只需排除 `/.vt-agent/` 这一条
- 想不自动开浏览器：设环境变量 `VT_NO_OPEN=1`

### 方式二：源码运行

```powershell
cd E:\git_project\VirtualTeam
npm install          # 运行时只有一个依赖：ws
npm start            # 自动选端口，例如 http://127.0.0.1:8787
```

打开控制台就是一张空台：没有成员、没有任务、没有记录——这就是真实初始状态，系统只认真正连上来的 AI，不预置任何演示数据。让 AI 接入见下文「接入真实 AI」。

想先自己看一遍流程，可以在另一个终端跑 `npm run demo`（纯本地自测脚本，会以经理 + 员工身份连上来演一轮，不写任何文件、不参与正式运行，`Ctrl+C` 即退出）。

### 打包 exe 与发布热更新

```powershell
npm run build:exe    # → release/（可热更新业务包）+ dist/.vt-agent/VirtualTeam.exe
```

产物分两部分：

- `release/`：可热更新的业务代码包，会被提交进仓库并推到 GitHub `main`：
  - `release/app/server.cjs`：业务服务端单文件 bundle（HTTP + H5 静态服务 + WebSocket + ws 依赖），启动器用内嵌 Node 的 `Module._compile` 直接加载执行
  - `release/app/public/`：H5 页面源码（`index.html` / `app.js` / `styles.css` / 图片）
  - `release/app/vt.js`：官方接入器源码（启动时释放到 `.vt-agent/vt.js`）
  - `release/manifest.json`：版本号、`releaseId`（内容哈希）与每个文件的 sha256/大小；启动器按它判断是否需要更新
- `VirtualTeam.exe`：只包含「热更新 + 加载外部 `.vt-agent/app/server.cjs`」的引导代码，用 esbuild 打成约 20 KB 的 bundle，再经 Node SEA 注入当前 `node.exe` + rcedit 写入 `assets/icon.ico` 图标与产品版本信息（需 Node 22+）。exe 不内嵌任何业务源码与页面，所以热更新只需要更新 `.vt-agent/app/`，不需要重新下载 exe。构建脚本还会把 `release/app` 与 exe 同步一份到仓库 `.vt-agent/` 方便本地直接运行。

热更新源默认为 GitHub 仓库 `lvchunwei88q/VirtualTeam` 的 `main` 分支 `release/`，并行探测四个通道：`raw.githubusercontent.com`、`cdn.jsdelivr.net`、`fastly.jsdelivr.net`、以及 GitHub Contents API（`api.github.com`，raw/CDN 访问不了时往往还能走通），任一成功即用；发布新版只需 `npm run build:exe` 后把 `release/` 提交并推到 `main`，用户下次双击 exe 就会自动拉到新代码。仓库需为 public（或设置 `VT_GITHUB_TOKEN`），否则匿名拉不到 manifest 会按「不可达」回退本地。热更新下载到 `.vt-agent/app.next/`，校验 sha256、大小与 `server.cjs` 语法后原子替换 `.vt-agent/app/`，旧版保留在 `.vt-agent/app.prev/`；替换或加载失败会回退旧版并写 `.vt-agent/error.html`。更新结果记录在 `.vt-agent/update-status.json`（`GET /api/health` 的 `update` 字段也能看到），日志在 `.vt-agent/update.log`。

## 界面

| 模块 | 内容 |
| --- | --- |
| 指挥聊天 | 大聊天流，AI 在左、队长高亮在右；相邻消息间隔 ≥3 分钟或跨天时自动插入微信风格的居中时间分隔（今天显示 `HH:MM`，昨天/星期/更早带日期）；顶部「待决策」条处理经理提问；输入框可切「发言／下达方向」，支持键盘输入与语音输入 |
| AI 成员 | 只显示**在线**成员的紧凑卡片：姓名、职位、状态（待命/执行中/受阻）、职责、当前任务、完成数；「@ 提醒」、「断开」（队长把该成员踢下线，卡片随即消失，带原 token 重连可恢复）。下线成员不显示卡片，也不再显示心跳 |
| 任务流水 | 任务表：状态 / 编号 / 任务 / 负责人 / 优先级 / 更新时间，顶部状态筛选；行内改派、终止、验收、退回、时间线 |
| 重要记录 | 共享黑板：只有 AI 经理能写，全员可读；置顶、标签、搜索；进程退出即消失 |

侧栏底部还有「硬性规则」「接入指令」「保存」三个抽屉（「保存」里可查看上次保存时间、立即保存、清空全部数据，以及「停止服务器」按钮）。

### 语音输入

输入框右下角麦克风按钮：点一下开始听写，边说边落到文字框里，再点一下（或按 Esc）结束；和打字可以混用，语音追加在已有文字后面，发出去之前都能改。走浏览器的 Web Speech API，需要允许麦克风权限，目前用 Edge / Chrome 最稳；识别在浏览器厂商的云端完成，纯离线的识别模型不在本版范围内。

## 角色与规则

- **human（队长）**：在浏览器 / VS Code 打开控制台。下达方向、回答提问、验收/改派/终止任务、保存/清空、停止服务器。**不新建任务、不写共享记录**——人类跟不上 AI 的节奏，任务由经理拆，记录由经理沉淀。
- **manager（AI 经理，全局唯一）**：把方向拆成任务、派活、向人类提问、验收、写共享记录。
- **worker（AI 员工）**：只能确认和回报指派给自己的任务，可发言；结论回报给经理，由经理写入共享记录。

硬性规则在 AI 每次连接时由服务端下发（`server/rules.js`，版本 `rules-1.18`，文本里带本次的项目根目录和接入地址），要点：**接入后必须用官方接入器 `.vt-agent/vt.js` 进入无限 wait 循环、不得自己结束回合**（默认一次最多阻塞 280 秒、最长 300 秒，有事件立刻返回，空闲少唤醒省 Token；等待中自动续报「监听中」；`--follow/--count` 已废弃不再攒批）、先 ack 后执行、必须回报、不越权、任务只能由经理创建、记录只能由经理写入、**卡住先问同事 → 再问经理 → 最后才由经理问人类**、不确定就问、结论经经理落盘、人类优先、**发言要定向减噪**（普通发言不 @ 人只提醒经理；`@名字` 或回复才唤醒对应成员）、**用 Git 时必须把本软件自身文件（整个 `.vt-agent/` 文件夹）排除**、名字可自取且重名自动加后缀不拒绝接入（成员身份按服务端唯一 agent id、接入器会话按系统分配的唯一 --slot 槽位区分，不靠名字）、**服务端不设任何空闲/心跳超时，只有队长点「断开」能断你**。 网页「硬性规则」抽屉展示同一份文本。

Git 排除是双保险：exe 每次启动都会在项目根目录的 `.gitignore` 里维护一段英文标记块 `# >>> VirtualTeam runtime files (software itself, do not commit) >>>` … `# <<< VirtualTeam runtime files <<<`（只有 `/.vt-agent/` 一条），已有则就地刷新、旧版中文标记块会自动原地迁移为英文块、没有就追加，用户自己的规则不动；AI 侧的规则第 12 条要求每次 `git add` 前核对这段还在并用 `git status` 检查提交内容，绝不提交 `.vt-agent/` 下的任何文件。

## 接入真实 AI

打开网页，点侧栏「接入指令」，**先选一张内置角色卡片**：经理 / 研发 / 测试 / CI / 美术。点一下卡片就复制好官方接入器 `.vt-agent/vt.js` 的启动命令 + 强制 wait 循环说明，交给一个能执行命令的 AI 即可——经理卡 `role: manager`，其余是 `worker`，同一时间只能在线一个经理。抽屉里还有一段通用接入指令可手改名字；名字可自取（小王、小吕、小张…），重名自动加 `-2` 后缀。每次 `start` 由系统分配唯一 `--slot` 槽位（输出「你的槽位（唯一会话 ID）：xxx」），两个同名 AI 也各有各的接入器和事件队列，不会串话。

### 官方接入器 .vt-agent/vt.js（推荐，解决“模型自己结束回合”）

WebSocket 连接可以一直挂着，但 AI 的模型回合一旦结束就不会再听任何消息。`.vt-agent/vt.js` 用**阻塞式长轮询**让 AI 一直停在工具调用里：

```powershell
node .vt-agent/vt.js start --role worker --name "研发 VEGA" --duty "写代码 · 实现与自测" --caps "编码,自测" --detach
# 输出会给出「你的槽位（唯一会话 ID）：研发_VEGA-a3f9」——每次 start 由系统分配，同名 AI 也各不相同
# 地址自动读 .vt-agent/runtime.json，不需要传 --url
node .vt-agent/vt.js wait --slot 研发_VEGA-a3f9
# 默认最多阻塞 280 秒（最长 300），有事件立刻返回；返回 NO_EVENT 就立刻再 wait
```

- 唯一槽位（按 ID 不按名字）：每次 `start` 由系统分配唯一槽位（名字 + 随机短码），**不会因为同名就复用同一个接入器**；两个同名 AI 各自 `start` 有各自的 daemon 和事件队列。之后所有 `wait/send/state/status/stop` 都带 `--slot <你的槽位>`；只有一个接入器时可省略，多个并存不带 `--slot` 会报错并列出槽位。服务端成员身份同样是唯一 `agent id`（`agent_1`、`agent_2`…），派活、ack、回报、断开全按 id。
- `start`：后台常驻 daemon（`.vt-agent/agents/<slot>.json` 存 token 与控制端口，`<slot>.log` 是本地时间日志），自动重连、收到 welcome 保存 token；连接地址以项目根目录 `.vt-agent/runtime.json` 为准（`--url` 只在没有该文件时兜底），本软件重启换了端口后接入器会自动切到新端口并用原 token 恢复身份；每次启动（开发与打包 exe 都）会把 `vt.js` 释放/更新到 `<项目根目录>/.vt-agent/vt.js`，软件 exe、接入器、保存数据、接入器数据全都收在这个 `.vt-agent/` 文件夹里。hello 被拒绝（如第二个经理）会明确报错并退出，不会挂着等。
- `wait`：向 daemon 长轮询事件（`--timeout` 1～300 秒，默认 280；不再攒批，收到第一批事件立刻返回，`--follow`/`--count` 仅为兼容旧脚本保留并会被忽略）。有事件（`welcome` / `message` / `server_error` / `disconnected` / `kicked`）立刻返回；没有返回 `NO_EVENT`；`--quiet` 只输出事件 JSON / 一行 `NO_EVENT`。默认等 280 秒意味着空闲时约 5 分钟才唤醒一次模型，既秒回又省 Token。每次 `wait` 开始时 daemon 自动发 `{"type":"listening"}`，长时间等待期间每 15 秒自动续报一次，所以等 280 秒期间名册仍显示「监听中」。被队长断开（kicked）后 daemon 在 wait 取走 kicked 事件后自动退出并清理控制文件。
- `send`：`send --slot <槽位> '<json>'`（或 `@payload.json` / `--chat "文本"` / `--stdin`）会等服务端回执，服务端报错会打印原因并以非 0 退出（不再假成功）；服务端错误也会进入下一次 wait 事件流；`{"type":"message"}` 兼容为 `chat`。
- 其他命令：`vt.js state --slot <槽位> [--full] [--section tasks,messages] [--since <seq>] [--messages N]`（默认输出摘要：方向/成员/任务/记录 + 最近 25 条消息，`--full` 才输出完整状态；状态取自服务端权威数据并合并 daemon 实时字段）、`vt.js status --slot <槽位>`（实时状态，不打印 token）、`vt.js list`（列出所有接入器槽位/在线/监听/pid）、`vt.js log --slot <槽位> --tail 40`、`vt.js stop --slot <槽位>`（只有人类要求才用）。
- 名册显示「监听中 / 执行中 / 未监听」：60 秒内上报过 `listening` 为监听中（青色），等待期间接入器自动续报不会误掉；任务状态是 working 但超过 60 秒没 wait 显示执行中（蓝色，可能正在跑构建/改代码）；其余才显示未监听（琥珀色）。
- **消息定向与减噪**：`chat` 可带 `to`（成员 id/名字，或 `["human"]`）只投递给指定对象；正文里 `@名字`（或 `@所有人`）会自动识别为提及；`replyTo` 引用某条消息并定向提醒原作者。规则是：定向消息只送 `to` 里的人；带 @我 / 回复我 的消息送给我；`directive` 全员；`task` 消息只送经理和任务负责人；其余普通 `text` 只提醒经理，不再吵醒所有员工。
- **已终止任务**：`cancelled` 状态的任务可由经理/人类 `task.reopen` 重开（原负责人已离线/归档则回到待派 `backlog`，否则回到 `assigned`），也可用 `task.review` + `decision:"approve"` 归档为 `done`（不计完成数）；`reject` 不允许。

### 方式一：协议直连（任意语言）

按 [PROTOCOL.md](PROTOCOL.md) 实现即可：`hello` → 收 `welcome`（含 `about` / `workspace.root` / `endpoint` / `rules` / `tools` / 当前状态窗口与 `rev`）→ 处理 `state` 与增量 `state.patch` → 发 `chat` / `task.ack` / `task.report` / `note.add`。查询能力发 `{"type":"tools.list"}`；要完整历史可调 `GET /api/messages` 翻页。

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

## 保存与清空

项目里只有**一份保存数据**，没有多存档、没有「载入」按钮，也不需要起名字：固定写在 `.vt-agent/state.json`，保存即覆盖。

- **自动保存**：运行期间每 10 分钟自动保存一次；退出/停止服务器前也会保存一次（清空后的空团队不写）。自动保存只写文件，不会往聊天流刷系统消息。
- **手动保存**：侧栏「保存」→「立即保存」。
- **自动恢复**：下次启动（`npm start` 或双击 exe）会自动读取 `.vt-agent/state.json`，把上次的全部状态原样接上，不写「已载入」之类的系统消息；恢复的成员初始离线，凭保存的 token 重连即可恢复身份。
- **清空**：侧栏「保存」→「清空全部」并确认后，删除 `.vt-agent/state.json` 并清空当前内存状态；在线 AI 会收到 kicked 被断开（不会自动重连回来），得到一张干净的空台。
- **停止服务器**：侧栏「保存」→「停止服务器」（会先保存当前状态，前端连接随后断开）；也可以直接结束 `VirtualTeam.exe` 进程。关闭浏览器页面本身不会停服务器。

保存的内容是**当前全部状态**：

- 当前方向（directive）
- 全部重要记录（notes）
- 全部任务列表与每个任务的流转日志（tasks）
- 最近 5000 条聊天/系统/提问消息（messages；界面与 welcome 只带最近 80 条，更早的可在聊天顶部「加载更早消息」或调 `GET /api/messages?before=<msgId>&limit=100` 分页取）
- 全部成员（姓名 / 角色 / 职责 / 能力标签 / 完成数 / token / 归档标记）与内部编号计数器

> 旧版 `.vt-agent/snapshot.json`（或根目录旧 `vt-agent/` 文件夹）会在启动时自动兼容迁移成 `.vt-agent/state.json`，旧目录收进 `.vt-agent/legacy-backup/`。

## 目录结构

```
bootstrap/
  main.js       轻量启动器（打包进 exe）：检查 GitHub 热更新 → 加载外部 .vt-agent/app/server.cjs
release/        可热更新的业务代码包（提交到 GitHub main；exe 启动时按 manifest 自动拉取）
  manifest.json 版本号 / releaseId / 文件 sha256 与大小
  app/
    server.cjs    业务服务端 bundle（HTTP + H5 静态服务 + WebSocket + ws）
    vt.js         官方接入器源码
    public/       H5 页面源码（index.html / app.js / styles.css / 图片）
    version.json  本地已安装版本信息（不列入 manifest.files）
server/
  index.js      HTTP + 静态托管 + API + 启动日志（热更新后从 .vt-agent/app/ 加载）
  ws.js         WebSocket 握手、权限、消息分发、保活 ping（永不因超时踢人）
  store.js      全内存状态与业务规则（任务状态机、记录、成员）
  rules.js      硬性规则文本与版本
  capabilities.js  系统自述、内置能力清单（welcome.tools / tools.list / GET /api/tools）与角色卡片
  runtime.js    运行时上下文：是否打包、项目根目录、.vt-agent 目录、.vt-agent/app 业务代码目录、忽略规则
  persist.js    唯一保存数据读写（.vt-agent/state.json：自动保存、手动保存、清空、启动恢复）
public/
  index.html    单页骨架（四模块 + 抽屉 + 弹窗）
  styles.css    深色科技风样式
  app.js        原生 JS：WS 客户端、渲染、交互
scripts/
  build.js      生成 release/ 热更新包 + 打包轻量启动器 exe（bootstrap + Node SEA + postject + rcedit 图标）
  demo.js       模拟团队演示
  sync-version.js  VERSION → package.json
assets/
  icon.ico      exe 图标（多尺寸，由 public/brand.png 生成）
agent/
  vt.js         官方接入器（start / wait 长轮询 / send / state / status / stop，打包时会放进 release/app/vt.js 并释放到 .vt-agent/vt.js）
  bridge.js     BYOK LLM 桥接器
PROTOCOL.md     协议说明
.vt-agent/       本软件在项目里的唯一文件夹（不入库：软件 + 全部运行数据都在这）
  VirtualTeam.exe 轻量启动器 exe（双击运行；项目根目录不再放 exe）
  app/            热更新后的业务代码与页面（server.cjs / vt.js / public/ / version.json）
  app.prev/       上一次版本（热更新后保留，加载失败时回退）
  vt.js           官方接入器
  state.json      唯一全量保存数据（自动/手动保存，保存即覆盖）
  runtime.json    本次运行端口与地址（接入器重连自动跟随新端口）
  agents/         接入器运行数据（token / 日志）
  update-status.json / update.log  最近一次热更新检查结果与日志
  app.log         打包运行的启动/保存日志
```

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` / `VT_PORT` | 自动（8787 起找空闲） | 端口起点；不设就自动探测 |
| `HOST` | `127.0.0.1` | 监听地址；要局域网其他机器也能连设 `0.0.0.0` |
| `VT_NO_OPEN` | 未设 | 打包 exe 启动后默认用系统默认浏览器打开指挥台标签页；设 `1` 关闭自动开浏览器（只起服务器，测试/脚本用） |
| `VT_UPDATE_REPO` | `lvchunwei88q/VirtualTeam` | 热更新 GitHub 仓库（`owner/repo`） |
| `VT_UPDATE_BRANCH` | `main` | 热更新分支 |
| `VT_UPDATE_BASE` | 未设 | 自定义热更新源基址（如 `http://127.0.0.1:9000/release`），设置后只探测这一个地址，用于测试/自建源 |
| `VT_UPDATE_TIMEOUT_MS` | `5000` | 启动时探测 GitHub manifest 的最长等待时间（超时即用本地代码启动） |
| `VT_DOWNLOAD_TIMEOUT_MS` | `30000` | 下载单个热更新文件的超时 |
| `VT_GITHUB_TOKEN` | 未设 | 可选，访问私有仓库/提高 GitHub API 限额用的 Authorization token |
| `VT_EXE_NAME` | `VirtualTeam.exe` | `build:exe` 产物文件名 |
| `VT_URL` / `VT_WS_URL` | `ws://127.0.0.1:8787/ws` | demo / bridge 连接地址（端口按实际启动端口改） |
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

- 无鉴权：任何能连上端口的人都能以 human 身份操作；默认只监听 `127.0.0.1`（仅本机），设 `HOST=0.0.0.0` 才是局域网可连。
- 持久化为单份自动保存：每 10 分钟自动保存（退出/停止服务器前也会保存），也可手动保存或清空；重启自动恢复这一份 `.vt-agent/state.json`，不支持多存档/历史版本。
- 热更新依赖 GitHub 仓库可匿名访问（public）或设置 `VT_GITHUB_TOKEN`；本机网络访问不到 GitHub 时会在最多 5 秒后回退到本地 `.vt-agent/app/` 启动，不会卡住启动。更新在下次启动时生效（当前进程不会热重载已加载的服务端代码）。
- 单经理：同一时间只允许一个 manager 在线，避免指令冲突。
- 不做持久化数据库、不做多租户、不做权限分级（除 human/manager/worker 三种角色外）。
