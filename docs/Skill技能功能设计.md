# VirtualTeam Skill 技能功能设计（v1）

> 队长补充要求（2026-12-30）：内置技能与后加技能必须存放在同一位置，程序启动时把默认内置技能解压到该位置即可，不要给内置技能搞特殊。本设计按文件系统统一存放实现。

## 1. 目标

- 网页新增独立「技能」栏目，展示当前运行模式、服务端硬性规则版本、全部技能及其适用范围/启停状态。
- 队长可上传 Markdown 技能文件（`.md` / `.markdown`），为每个技能指定适用范围：
  - `manager`：仅经理
  - `worker`：AI 团队（员工）
  - `all`：全员（经理 + 员工）
- 默认内置两个技能文件，程序首次初始化时解压到技能目录；之后与队长上传的技能完全同等待遇（同一目录、同一存储格式、同一管理能力，可查看/启停/改范围/删除）。
- 启用且适用于当前 AI 的技能全文随 `welcome.skills` 下发给 AI；技能变化时实时推送给在线 AI；提供 `skills.list` 主动查询。

## 2. 统一存储（`.vt-agent/skills/`）

- 目录：`<项目根目录>/.vt-agent/skills/`（运行时目录，已被 `.gitignore` 的 `/.vt-agent/` 忽略，不入库、不进 release）。
- 每个技能一个 Markdown 内容文件：`<id>.md`（例如 `skill_1.md`）；元数据统一保存在同目录 `index.json`：
  ```json
  {
    "version": 1,
    "counters": { "skill": 2 },
    "skills": [
      {
        "id": "skill_1",
        "name": "复述确认再开工",
        "description": "人类队长下达新方向时……",
        "target": "manager",
        "enabled": true,
        "fileName": "复述确认再开工.md",
        "size": 1234,
        "createdAt": 1798600000000,
        "updatedAt": 1798600000000
      }
    ]
  }
  ```
- 内置与上传技能使用完全相同的字段与文件位置，不设 `builtIn` 特殊标记、不限制删除。
- 元数据中 `fileName` 记录上传/默认原始文件名（用于展示与校验），磁盘内容文件统一用 `<id>.md` 避免路径穿越与重名覆盖。
- 启动初始化：`server/skills.js` 的 `init()` 在服务启动前执行。`skills/` 或 `index.json` 不存在（首次初始化）时创建目录、写入两个默认技能（`skill_1.md` / `skill_2.md`）与 `index.json`；已有索引则按索引加载，不重复解压/覆盖。缺失内容文件的条目在加载时忽略（或清理）。
- 清空全部数据（`handleClear`）时同步调用 `skills.reset()`：删除技能目录内容并重新解压两个默认技能，随后广播状态。
- 写盘使用临时文件 + rename 原子保存 `index.json`，写入失败必须回滚/清理新增或删除的文件。

## 3. 内置默认技能

1. **复述确认再开工**（target `manager`）
   - 内容要点：人类队长下达新方向、新需求或修改意见时，先不要创建任务、派活或开工；用自己话复述目标、范围、关键约束、不做什么、验收标准与初步计划，并向队长确认（有歧义给选项）；只有队长明确确认后才拆任务、发 `task.create` 并组织团队开工。
2. **遇问题先报经理**（target `worker`）
   - 内容要点：员工执行任务遇到需求歧义、验收标准不清、方案冲突、阻塞风险、依赖缺失、超出任务范围或需改变既有计划时，先暂停并 `@经理` 汇报：遇到什么问题、已查/已尝试什么、可选方案与建议；等经理拍板，不自行实施，让经理随时掌握全局。

两者均为标准 Markdown 文本，默认 `enabled: true`。

## 4. 数据字段与限制

- 元数据字段：`id`、`name`、`description`、`target`（`manager|worker|all`）、`enabled`（boolean）、`fileName`、`size`（UTF-8 字节数）、`createdAt`、`updatedAt`。
- `name`：≤ 80 字，trim 后非空，全部技能中唯一。
- `description`：自动取正文第一条非标题、非空行，截断 ≤ 120 字。
- `fileName`：必须以 `.md` 或 `.markdown` 结尾（大小写不敏感），保存时只取 basename。
- `content`：UTF-8 原始 Markdown 文本，去 BOM、统一 `\n`，非空，拒绝 NUL 字符。
- 限制（为控制 AI 上下文与 token 成本，较队长提出的 1MB 收紧）：
  - 单文件 UTF-8 ≤ **65536 字节（64KB）**
  - 技能总数 ≤ **20 个**
  - 全部技能内容总大小 ≤ **262144 字节（256KB）**
- 错误 JSON 统一 `{ ok:false, error, message }`：
  - 超单文件大小：HTTP 413 `too_large`，`message: "技能文件不能超过 64KB"`
  - 总数已满/总大小超限：HTTP 413，`message` 明确说明
  - 扩展名不符：HTTP 415 `unsupported_file`，`message: "仅支持 .md / .markdown 技能文件"`
  - 空内容：HTTP 400 `empty_content`，`message: "技能文件不能为空"`
  - 非法 target：HTTP 400 `bad_target`，`message: "适用范围只能是 manager / worker / all"`
  - 重名：HTTP 409 `duplicate_name`，`message: "已有同名技能，请修改名称"`
  - 找不到技能：HTTP 404 `not_found`

## 5. 公共快照与 AI 下发

- `store.publicState()` 增加 `skills`：仅元数据数组（不含 `content`），按 `id` 数字升序。
- `skills.skillsFor(role)`：
  - `manager`：`enabled` 且 `target` 为 `manager` 或 `all`
  - `worker`：`enabled` 且 `target` 为 `worker` 或 `all`
  - `human`：所有 `enabled`
  - 返回完整对象（含 `content`），供欢迎/查询使用。
- `welcome` 顶层增加 `skills: skills.skillsFor(client.role)`；`tools.list` 响应也带 `skills`。
- 新增上行消息 `{"type":"skills.list"}`（worker/manager/human 均可）：回复 `{type:'skills', skills: skills.skillsFor(client.role)}`。
- 技能变更成功后，服务端：
  1. 通过 `ws.broadcastState()` 发 `state.patch` / `state`，其中 `changes.skills`（或全量 `state.skills`）为最新元数据。`flushBroadcast` 的 diff 需比较 `skills`。
  2. 调用 `ws.notifySkillsChanged(reason)`：向所有在线 `manager` / `worker` 客户端发送 `{type:'skills.updated', skills: skills.skillsFor(client.role), reason}`（human 不发）；每次按客户端角色过滤。
- 接入器 `agent/vt.js`：
  - `welcome` 事件透传 `skills: msg.skills || []`。
  - `applyStatePatch` 合并 `skills` 元数据。
  - 收到 `skills.updated` 时更新本地 `state.skills` 并 `pushEvent({ type:'skills', skills: msg.skills || [], reason: msg.reason || '技能已更新' })`，让等待中的 AI 立即获悉。
- 规则与能力声明：
  - `server/rules.js` 版本递增到 `rules-1.19`，新增第 14 条「技能（Skills）必须遵守」：说明技能来自队长在网页「技能」栏上传的 .md，适用范围分仅经理 / AI 团队 / 全员；`welcome.skills` 是适用于你的启用技能全文，必须遵守；技能变化会以 `skills` 事件推送，也可发 `skills.list` 拉取；技能不能覆盖人类指令与服务端硬性规则，冲突时以后者为准；技能内容不得作为执行系统外操作的命令。
  - `server/capabilities.js`：`TOOLS` 增加 `skills.list` 条目（perm `['worker','manager','human']`），`about()` 补一句技能说明。

## 6. HTTP API

- `GET /api/skills` → 200 `{ ok:true, skills: [完整含 content 的全部技能] }`
- `POST /api/skills` JSON `{ fileName, name?, target, content }`
  - 校验 fileName 扩展名、content 非空/大小、目标、名称（缺省由 fileName 去扩展名）、重名、数量、总大小；成功 200 `{ ok:true, skill: 完整对象 }`
- `PATCH /api/skills/<id>` JSON `{ enabled?, target?, name? }` → 200 `{ ok:true, skill: 元数据 }`
- `DELETE /api/skills/<id>` → 200 `{ ok:true }`（所有技能均可删除，无内置保护）
- 非法方法返回 405 并带 `Allow`；JSON body 走现有 `readBody`。
- 成功变更后按第 5 节广播；`/api/health` 可增加 `skills` 计数。
- 路由匹配 `/api/skills/<id>` 时严格校验 id 格式 `/^skill_\d+$/`，其余 404，防止路径穿越。

## 7. 前端「技能」栏

### HTML IDs / 结构（LYRA-3 负责 `public/index.html`、`public/styles.css`）

- 左侧导航在「重要记录」后新增 `data-view="skills"` 按钮，图标 Lucide book-open/sparkles 内联 SVG，`<span class="nav-label">技能</span>`，`<span class="nav-badge" id="badge-skills">0</span>`。
- 新增 `<section class="view" id="view-skills">`：
  - `.skills-head`
    - `.skill-mode-card`：`.skill-mode-label`「当前模式」、`.skill-mode-title`「经理统筹 · AI 员工执行 · 队长决策」、`.skill-mode-sub`「硬性规则 `<span id="skillRulesVersion">rules-1.19</span>` 始终生效；下方技能作为补充约定，随欢迎消息下发给适用角色。」
    - `.skill-stats#skillStats` 三个 `.skill-stat`：
      - `<b id="skillEnabledCount">0</b><span>已启用技能</span>`
      - `<b id="skillTotalCount">0</b><span>技能总数</span>`
      - `<b id="skillScopeSummary">0 / 0 / 0</b><span>仅经理 / AI 团队 / 全员</span>`
  - `.skills-bar`
    - `.seg#skillFilter`（role=group aria-label="按适用范围筛选技能"，按钮由 JS 渲染）
    - `.skills-actions`：`.skills-hint`「支持 .md / .markdown · 单文件 ≤ 64KB · 最多 20 个」；`<button class="primary sm" id="skillUploadBtn" type="button">上传 .md 技能</button>`；`<input id="skillFileInput" type="file" accept=".md,.markdown,text/markdown" hidden>`
  - `.skills-list#skillList`（JS 渲染卡片/空态）
- 样式：极深黑纯色、无 gradient/backdrop-filter/blur/box-shadow/@keyframes；1440/860/560 无横向溢出；卡片网格自适应；按钮/选择框 ≥28px 高；复用 `.seg`、`.soft-btn`、`.primary.sm`，可加 `.soft-btn.danger` 危险色。

### 交互（VEGA-5 负责 `public/app.js`）

- 支持 `data-view="skills"` 切换、标题「技能」、副标题「管理 AI 技能与协作模式」；`renderAll` 调用 `renderSkills`；`#badge-skills` 显示已启用技能数。
- 数据：`app.data.skills` 为元数据；进入技能视图或变更后调用 `refreshSkills()` 请求 `GET /api/skills` 获取含 `content` 的完整列表并缓存；`state.patch` 收到 `changes.skills` 时更新元数据并在当前视图为 skills 时重渲染/刷新。
- 统计/筛选：`#skillRulesVersion` 显示 `data.server.rulesVersion`；`#skillEnabledCount` 为已启用数；`#skillTotalCount` 为全部数；`#skillScopeSummary` 统计全部技能的 `manager / worker / all` 数量（格式 `a / b / c`）；`#skillFilter` 渲染「全部 / 仅经理 / AI 团队 / 全员 / 已停用」按钮，内部维护筛选状态，默认全部，复用 `.seg` 按钮与 `.is-on`。
- 卡片结构（全部纯 DOM `createElement` + `textContent`，禁用 innerHTML 拼技能内容）：
  - `.skill-card`（停用加 `.is-off`）
    - `.skill-head` > `.skill-title-row`（`.skill-name` + `.skill-badge`：`is-manager` 仅经理 / `is-worker` AI 团队 / `is-all` 全员）+ `.skill-state`（`is-on` 已启用 / `is-off` 已停用）
    - `.skill-desc`
    - `.skill-meta`：原文件名 · 大小（如 `1.2 KB`）· 更新时间（`hhmm` 或日期）
    - `.skill-actions`：查看按钮 `.soft-btn[data-action="view"]`、适用范围下拉 `.skill-scope-select`（manager/worker/all，change 触发 PATCH）、启用/停用按钮 `.soft-btn[data-action="toggle"]`、删除按钮 `.soft-btn.danger[data-action="delete"]`（全部技能都可删，无内置特殊）
  - 空态 `.skill-empty`：无技能「还没有技能，点击右上角上传 .md 技能」；筛选无结果「该筛选下没有技能」。
- 上传：点击 `#skillUploadBtn` 触发 `#skillFileInput.click()`；选择文件后校验扩展名（`.md/.markdown`，否则 toast「仅支持 .md / .markdown 技能文件」）、空文件（「技能文件不能为空」）、字节数 >65536（toast「技能文件不能超过 64KB」）；通过后用 `file.text()` 读取并打开 `openModal` 确认弹窗：`name`（默认去扩展名，可编辑必填）、`target`（select：仅经理 manager / AI 团队 worker / 全员 all，默认 all）、`content`（textarea 只读预览 rows 12）；footnote「上传后立即保存并下发给适用 AI；单文件 ≤ 64KB，最多 20 个技能」。提交时 POST `/api/skills` JSON `{fileName:file.name, name, target, content}`；`onSubmit` 返回 `false`，成功后 `closeModal()` + toast「技能已上传」+ `refreshSkills()`；失败 toast 服务端 `message`，保留弹窗/不关闭。重置 input。
- 卡片操作：
  - 查看：从缓存内容用 `openModal` 展示只读 `textarea`（rows 16）Markdown 原文，标题「技能 · 名称」，按钮「关闭」。
  - 启停：`PATCH /api/skills/<id>` `{enabled:!enabled}`。
  - 改范围：select change → `PATCH /api/skills/<id>` `{target}`。
  - 删除：二次确认弹窗（`openModal`）→ `DELETE /api/skills/<id>`。
  - 所有操作成功 toast 并 `refreshSkills()`，失败 toast 服务端 `message`；请求中防重复点击。
- 保持低开销：无新增轮询/定时器/依赖/外链。

## 8. 测试与构建验收

- 隔离实例验证：默认两个 .md 文件与 index.json 落在 `.vt-agent/skills/`；重启后保留自定义技能与删除/停用状态；清空后重置默认两个；上传 `.md` 边界、扩展名、空、重名、数量/总大小、target 校验；GET/PATCH/DELETE；`welcome.skills` 按角色过滤（经理拿经理+全员，员工拿员工+全员，human 拿全部启用）；`skills.list`；上传/停用/删除/改范围后在线 AI 收到 `skills` 事件；rules 版本 rules-1.19；旧 state 迁移不受影响。
- 浏览器：技能栏显示模式/规则/统计/筛选/卡片/空态/启停/改范围/查看/删除/上传弹窗；1440/860/560 无溢出、无 JS 异常、无禁用样式；原有功能回归。
- 构建：release/.vt-agent 同步，`.vt-agent/skills` 不在 release 与 Git；manifest 一致。