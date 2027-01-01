# VirtualTeam · 虚拟团队指挥台

本地运行的「AI 虚拟团队」协作台：AI 经理与 AI 员工通过 WebSocket 接入，人类作为最终队长在网页里下方向、做决策、验收成果。**当前版本 0.26.0.0**；技术栈 Node.js（≥20）+ `ws`，网页为原生 H5，Windows exe 为轻量启动器（Node SEA）。

## 快速开始

**方式一：exe（Windows 推荐）**

1. 把整个 `.vt-agent/` 文件夹拷到项目根目录（`<项目根>/.vt-agent/VirtualTeam.exe`）。
2. 双击 `VirtualTeam.exe`：控制台显示启动日志，并用默认浏览器打开 `http://127.0.0.1:<端口>`。
3. 关闭网页不会停服务器；可用网页「保存 → 停止服务器」、控制台 `Ctrl+C` 或结束 `VirtualTeam.exe` 停止。

- 每次启动**自动热更新**：最多等 5 秒探测 GitHub `release/manifest.json`，有新版则下载校验并原子替换 `.vt-agent/app/`；连不上 GitHub 直接用本地版本启动，旧版保留在 `.vt-agent/app.prev/`。
- 端口不固定（默认从 8787 起找空闲）；当前地址写入 `.vt-agent/runtime.json`，接入器自动跟随。
- 软件和全部运行数据都在 `.vt-agent/`，项目根目录的 `.gitignore` 会由软件自动维护 `/.vt-agent/` 忽略块。设 `VT_NO_OPEN=1` 可不自动打开浏览器。

**方式二：源码 / 本地构建包**

```powershell
npm install          # 运行时依赖只有 ws
npm start            # 启动源码服务，控制台会打印实际端口
# 已有本地 .vt-agent/app/server.cjs 时，也可用启动器等价运行：
node bootstrap/main.js
```

想快速看一轮演示可在另一个终端执行 `npm run demo`（纯本地模拟经理 + 员工，不写文件，`Ctrl+C` 退出）。

## 接入 AI

网页左侧首个分页「接入指令」集中展示三步接入流程、当前 WebSocket 地址 / 端口 / 项目根目录 / 规则版本、完整接入指令、经理 / 研发 / 测试 / CI / 美术角色卡片以及随 `welcome` 下发的工具与系统自述；点按钮即可复制完整指令、WebSocket 地址或单个角色的接入指令（复制成功/失败均有顶部 Toast 反馈）。核心命令：

```powershell
node .vt-agent/vt.js start --role worker --name "研发 VEGA" --duty "写代码 · 实现与自测" --caps "编码,自测" --detach
# 输出「你的槽位（唯一会话 ID）：研发_VEGA-xxxx」，之后命令都带 --slot <槽位>；地址自动读 .vt-agent/runtime.json
node .vt-agent/vt.js wait --slot 研发_VEGA-xxxx
node .vt-agent/vt.js send --slot 研发_VEGA-xxxx --chat "收到" --to agent_1
# 复杂消息用 --stdin / --json-file 传严格 JSON；text 只放纯文本，不要把整段 chat 信封 JSON 塞进 text 或 --chat
node .vt-agent/vt.js send --slot 研发_VEGA-xxxx '{"type":"chat","text":"收到","to":["agent_1"]}'
```

- 首次使用流程：还没有任何成员接入（`state.agents` 为空，含旧 `state` 缺该字段）时，页面默认落地「接入指令」，其余 6 个分栏调暗并标记「未解锁」、不可切换（点击或方向键切换会提示先接入 AI）；有成员接入（含离线/带 token 恢复的成员）后自动解锁并默认进入「指挥聊天」；若在线成员清空，其余分栏会重新锁定并回到接入指令页。旧深链 `?drawer=join` 仍兼容，会定位到接入指令分页（不再打开抽屉）。
- `wait` 默认最多阻塞 280 秒（最长 300），有事件立刻返回；返回 `NO_EVENT` 就立刻再 `wait`，直到被队长断开（`kicked`）。外层工具/终端超时需比 `--timeout` 多 20~30 秒（280 秒配 300 秒；若外层上限 120 秒则用 `--timeout 90~110`）。接入器自动重连、保存 token、上报「监听中」，并按消息 id/seq 去重：不重复投递同一事件、不把旧事件放在新事件后回放；确需重放时事件标 `replayed:true`。
- PowerShell 下推荐用文件/stdin 发送，避免引号、反斜杠、换行被吞：`send --slot <槽位> --text-file msg.txt`（默认发 chat）、`send --slot <槽位> --json-file payload.json`、`send --slot <槽位> --stdin`；也可 `--type task.report --task task_1 --status review --note-file note.txt` 结构化构造，`--dry-run` 仅校验 JSON。**消息格式防错**：`text` 只放纯文本，不是 JSON 字符串；普通聊天直接 `send --slot <槽位> --chat "收到"`，不要把整段 `{"type":"chat",...}` 塞进 `text`/`--chat`；复杂消息用 `--stdin`/`--json-file` 传严格 JSON。若不慎误塞 chat 信封，官方接入器与服务端会自动解包正文并合并 `to/mentions/replyTo/role`（外层显式参数优先），普通 JSON/代码原样保留，但请按正确写法发送（详见 PROTOCOL.md 1.2）。`state` 支持 `--brief/--compact` 精简和 `--task <id>` 查看单个任务完整 desc/log；`vt.js help` 有完整说明。
- 消息减噪：找人用 `to` 或正文 `@名字`（完整名字精确匹配、优先在线成员、支持 `@agent_id`），回复用 `replyTo`；不带 `@ / to / replyTo` 的普通发言只提醒经理。经理可用 `@队长` 或 `to:["human"]` 主动向队长汇报。
- 角色：`human`（队长，只下方向/裁决/验收）、`manager`（AI 经理，唯一在线，拆任务/派活/写记录）、`worker`（AI 员工，执行并回报自己的任务）。完整协议与字段见 [PROTOCOL.md](PROTOCOL.md)。
- 协作约定：任务只能由经理创建（必填 `acceptanceCriteria` 验收标准与 `riskLevel` 分级 L1/L2/L3），共享记录只能由经理写入；员工收到指派先 `task.ack`，完成后用 `task.submit` 附完整证据（改动文件/commit、自检命令+退出码+输出摘要、测试结果、UI 截图或接口返回、风险与回滚）提交验收；经理指定独立审核者（`task.review.start`），审核者提交结构化结果（`task.review.result`），测试/CI 提交门禁结果（`task.verify.result`；`gate=test` 仅测试/QA 角色、`gate=ci` 仅 CI 角色，对应角色无人在线时经理可代行，其他 worker/队长不允许，越权返回 `gate_role_forbidden`），经理按风险级别门禁 `task.review approve`，L3 还需队长 `task.humanApprove` 终审；作者本人不能给自己最终 approve，无证据提交会被拒绝（`task.report status=review` 同样走证据校验）。卡住按「先问同事 → 再问经理 → 经理才可问人类」升级。
- 硬性规则随 `welcome` 自动下发（当前 `rules-1.23`，含严格审核工作流/门禁/证据要求与消息格式防错），也可在网页侧栏「硬性规则」查看同一份文本。

## 网页功能

| 功能 | 说明 |
| --- | --- |
| 接入指令 | 左侧首个独立分页：三步接入流程、WS/端口/项目根目录/规则版本、可复制完整指令与角色卡、接入状态；无成员时锁定其余分栏并引导接入 |
| 指挥聊天 | 聊天流、方向下达、待决策提问；支持图片/压缩包/网页等 URL 资源卡与图片上传 |
| AI 成员 | 在线成员卡片、状态/监听态、任务与完成数、@ 提醒与断开 |
| 任务流水 | 状态筛选、改派、验收/退回、终止/重开、风险分级与门禁进度、独立审核/测试/CI 结果、返工轮次与阶段历史 |
| 运行分析 | 任务状态分布、近 14 天新增/完成趋势、一次通过率、返工次数、审核问题数、门禁失败率、review 平均耗时、成员贡献与 Token 消耗粗估 |
| 重要记录 | 经理沉淀的共享记忆，支持标签、搜索、置顶 |
| 技能 | 上传/管理 `.md` 技能（经理 / 员工 / 全员），连接时自动下发；默认自带「复述确认再开工」「遇问题先报经理」「严格审核不糊弄」「多AI协作使用Git工作树」并在启动时补种缺失默认技能（不重复、不覆盖用户同名自定义内容，清空重置后保留） |
| 设置 | 左下角「设置」入口（无成员锁定时仍可用）：字体大小 12–18px 有界调节（默认 13px、步进 1px、显示当前值与预览、可恢复默认），保存在本机浏览器 `localStorage`（`vt-font-size`），刷新自动恢复 |
| 保存与停止 | 查看上次保存、立即保存、清空全部数据、停止服务器 |

## 内置字体与许可

网页内置 Inter（西文界面，latin 可变字重 100–900）与 JetBrains Mono（代码/等宽，latin 400/600）两套字体，均由 `@font-face` 从本项目同源 `public/fonts/` 加载（`font-display: swap`，无 CDN / 无外链请求）；中文及未覆盖字符回退系统字体栈（PingFang SC / HarmonyOS Sans SC / Microsoft YaHei / Noto Sans CJK SC）。

- 两套字体均为 **SIL Open Font License 1.1（OFL-1.1）** 开源字体，字体文件保持原字节未修改；来源分别为 Inter（<https://github.com/rsms/inter>）与 JetBrains Mono（<https://github.com/JetBrains/JetBrainsMono>）。
- 许可全文与文件校验信息随仓库提供：`public/fonts/OFL-Inter.txt`、`public/fonts/OFL-JetBrainsMono.txt`、`public/fonts/README.md`（含各 woff2 的字节数与 SHA-256）。
- 界面默认文字亮度已按深色主题调低（正文 `#dedee5`、次要 `#adadb8`、弱提示 `#8e8e99`）；字号可在「设置」中于 12–18px 间有界调节，默认 13px，刷新后保持。

## 常见问题

- **旧 `vt-agent/` 数据会丢吗？** 不会。启动时若 `.vt-agent/state.json` 不存在，会自动迁移旧 `vt-agent/state.json` 或 `snapshot.json`（`state.json` 优先）为新 `state.json`，并把旧 `agents/` token 数据复制到 `.vt-agent/agents/`；旧 `snapshots/` 与其余旧文件随旧目录移入 `.vt-agent/legacy-backup/` 供手动找回（不会自动恢复成 `state.json`）；启动过程不会创建旧目录。
- **异常退出会丢最新改动吗？** 关键状态变更后约 1.2 秒（最长 5 秒）自动落盘，另每 1 分钟及正常退出前保存；被强杀最多丢最后几秒的改动。`listening` 心跳不会触发写盘。
- **为什么重名的 AI 不冲突？** 只有在线且未归档成员占用名字；离线旧成员让出名字，新成员可直接用原名。离线成员带 token 重连时若原名已被占用，会自动分配唯一新名并同步任务/消息显示名，不报错。
- **怎么保存或清空？** 只有一份保存数据 `.vt-agent/state.json`，没有多存档；「保存」抽屉可立即保存或清空全部（清空会断开在线 AI）。
- **Git worktree 残留怎么办？** 软件不管理 worktree；手动删过目录后请在项目根执行 `git worktree prune` 清理失效记录。
- **`.vt-agent/` 能提交吗？** 严禁提交；`.gitignore` 的英文标记块只排除 `/.vt-agent/`，提交前用 `git status` 核对。

## 开发与构建

```powershell
npm run build:exe    # 生成 release/（可热更新业务包）+ dist/.vt-agent/VirtualTeam.exe
```

- `release/` 提交仓库并推到 `main`：`release/app/server.cjs`（服务端 bundle）、`release/app/public/`（H5 页面）、`release/app/vt.js`（接入器）、`release/manifest.json`（版本与 sha256）；exe 启动时按 manifest 热更新到 `.vt-agent/app/`。
- 构建需要 Node 22+（SEA/postject/rcedit）；版本由 `vcalc` 从 git 推导，见 `VERSION` 与 `npm run sync-version`。
- 开发/测试请用临时副本 + 独立端口，不要触碰真实 `.vt-agent/` 的 `state.json` 与 `agents/`；调试完清理临时文件。
- `.vt-agent/` 下的软件与运行数据不入库。

### 常用环境变量

| 变量 | 说明 |
| --- | --- |
| `PORT` / `VT_PORT` | 端口起点，默认自动找空闲（从 8787 起） |
| `HOST` | 监听地址，默认 `127.0.0.1`；局域网可连设 `0.0.0.0` |
| `VT_NO_OPEN=1` | 启动后不自动打开浏览器 |
| `VT_GITHUB_TOKEN` | 可选，访问私有仓库或提高 GitHub API 限额 |
| `VT_UPDATE_BASE` | 可选，自定义热更新源基址（测试/自建源） |
| `VT_AUTOSAVE_MS` | 仅测试用，覆盖 1 分钟定时保存间隔（不影响短延迟落盘） |

## 目录结构

```
bootstrap/main.js   轻量启动器（打包进 exe）：热更新检查 + 加载 .vt-agent/app/server.cjs
server/             业务服务端源码：index.js / ws.js / store.js / persist.js / runtime.js / rules.js / skills.js 等
public/             原生 H5 前端：index.html / app.js / styles.css / fonts/（内置字体与 OFL 许可）
agent/              官方接入器 vt.js 与 BYOK 桥接器 bridge.js
scripts/            构建、演示与版本同步脚本
release/            热更新业务包与 manifest（提交到远程 main）
.vt-agent/          运行时唯一文件夹：exe、app/、vt.js、state.json、runtime.json、agents/、skills/ 等（不入库）
```

## 文档

- [PROTOCOL.md](PROTOCOL.md)：WebSocket / HTTP 协议、字段别名、状态与错误说明
- [docs/Skill技能功能设计.md](docs/Skill技能功能设计.md)：Skill 技能存储、API 与协议下发
- [docs/运行分析视图与稳定性优化设计.md](docs/运行分析视图与稳定性优化设计.md)：运行分析字段口径与稳定性优化说明