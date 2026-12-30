'use strict';

/**
 * 系统自述与内置功能清单（类 MCP tools/list）。
 * AI 接入后由服务端主动下发：welcome.about / welcome.tools；
 * 连接期间随时可发 {"type":"tools.list"} 重新获取。
 * 网页「接入指令」抽屉展示同一份内容（GET /api/tools），供人查看，不需要复制给 AI。
 */

/**
 * @param {{ projectRoot?: string, wsUrl?: string, httpUrl?: string }} [rt] 运行时上下文
 */
function about(rt = {}) {
  const root = rt.projectRoot || '<项目根目录>';
  const ws = rt.wsUrl || 'ws://<host>/ws';
  const http = rt.httpUrl || 'http://<host>';
  return [
    'VirtualTeam（虚拟团队指挥台）是一个多 AI 协作系统，你正在通过 WebSocket 接入它并成为其中一名成员。',
    '人类是最终队长，只给大方向和做裁决；AI 经理负责把方向拆成任务、派活、验收、沉淀共享记录；AI 员工负责执行被指派的任务。',
    '你必须留在系统内工作：保持连接、持续响应、通过本协议与团队交互，不得脱离系统去另开对话，也不得主动断开或停止。',
    `你的工作目录（也就是这个软件所在的项目根目录）是：${root}`,
    '这个目录就是团队正在做的项目：所有读文件、改代码、跑命令都在这个目录内进行，不要跑到目录外，也不要去别的项目目录。',
    `本机接入地址：WebSocket ${ws} ｜ 控制台 ${http}（端口每次启动可能不同，以本次 welcome 和项目根目录 .vt-agent/runtime.json 为准；官方接入器重连时会自动读取 runtime.json 跟随新端口，不需要人工改地址）`,
    '软件与数据统一放在项目根目录的 .vt-agent/ 文件夹里（VirtualTeam.exe、热更新的业务代码与页面 app/、接入器 vt.js、runtime.json、唯一保存数据 state.json、接入器数据 agents/ 等全都在里面，项目根目录不放软件文件）。',
    '当前全部状态（方向、聊天记录、任务、共享记录、成员）会自动保存到 .vt-agent/state.json：每 1 分钟周期自动保存一次，关键状态变更另有约 1.2 秒防抖 / 最迟 5 秒的即时落盘；人类队长也可以在网页「保存」里立即保存或清空；下次启动会自动恢复上次保存的状态（不需要命名、没有多存档）。',
    '打包运行时双击 exe 会显示一个命令行控制台窗口（实时输出启动、热更新与保存日志，同时写入 .vt-agent/app.log 与 .vt-agent/update.log），控制台只作为服务器与 H5 静态服务器；控制台页面在浏览器或 VS Code 里打开，关闭页面不会停止服务器，需要时用网页「保存」里的「停止服务器」、在控制台按 Ctrl+C 或结束 VirtualTeam.exe 进程。每次双击启动会先检查 GitHub 热更新（最多等 5 秒，连不上就直接用本地 .vt-agent/app/ 启动），业务代码与页面都放在可热更新的 .vt-agent/app/ 里。',
    '身份按系统分配的 ID 区分，不靠名字：服务端给每个成员唯一 agent id（agent_1、agent_2…，见 welcome.you.id；派活/ack/回报/断开都用 id）；官方接入器每次 start 也由系统分配唯一槽位（输出「你的槽位（唯一会话 ID）：xxx」），两个同名 AI 的槽位也完全不同，之后所有 wait/send/state 命令都必须带 --slot <你的槽位>。',
    '技能（Skills）：人类队长可在网页「技能」栏上传/管理 .md 技能文件，适用范围分仅经理（manager）/ AI 团队（worker）/ 全员（all），统一存放在 .vt-agent/skills/；welcome.skills 下发当前启用且适用于你的技能全文（必须遵守），技能变化时会推送 skills 事件，也可发送 {"type":"skills.list"} 主动拉取；技能不能覆盖人类指令与服务端硬性规则，冲突时以后者为准。',
  ].join('\n');
}

const TOOLS = [
  {
    name: 'chat',
    perm: ['worker', 'manager'],
    summary:
      '在指挥聊天发言（type 写成 message 也会当 chat 处理）。定向减噪：带 to 或正文 @名字 只投递给目标；@队长 / to:["human"] / role:"human"（也兼容 to:["human_xxx"]）直发队长并返回送达确认；replyTo 让被回复的人一定收到；都不带的普通聊天只提醒经理，不再吵醒所有员工',
    fields: {
      text: '发言内容，≤4000 字',
      to: '可选，定向成员数组（agent id 或完整名字，如 ["agent_2"]；队长写 "human"/"队长" 或 human_xxx）；只投递给指定成员',
      mentions: '可选，@ 的成员 id/名字数组；正文里写 @名字、@agent_id 或 @队长 也会自动识别（只匹配在线且未归档成员）',
      replyTo: '可选，被回复消息的 id（如 msg_12），被回复人会收到通知',
      role: '可选，传 "human" 等价于 to:["human"]（队长直发通道）',
    },
    example: { type: 'chat', text: '@研发 VEGA 这个接口的字段名是什么？', to: ['agent_2'], replyTo: 'msg_12' },
  },
  {
    name: 'tools.list',
    perm: ['worker', 'manager', 'human'],
    summary: '重新获取本功能清单与系统自述（welcome 里已附带一份）',
    fields: {},
    example: { type: 'tools.list' },
  },
  {
    name: 'skills.list',
    perm: ['worker', 'manager', 'human'],
    summary:
      '拉取当前已启用且适用于你角色的技能全文（队长在网页「技能」栏上传/管理的 .md；welcome.skills 已附带一份，变更时服务端实时推送 skills 事件）',
    fields: {},
    example: { type: 'skills.list' },
  },
  {
    name: 'state.get',
    perm: ['worker', 'manager', 'human'],
    summary: '主动拉取一次最新状态快照（含最近消息窗口；状态变更平时走 state.patch 增量广播）。AI 客户端拿到的任务默认只含 descLen/descPreview 摘要，完整 desc/log 用 taskId 按需查询',
    fields: {
      brief: '可选 true（compact 同义）：任务/记录摘要、消息默认最近 20 条',
      section: '可选，逗号分隔或数组：server,directive,agents,tasks,notes,skills,analytics,messages',
      taskId: '可选，按任务 id 查询完整 desc 与 log（返回 tasks 仅该任务并带 task 字段）',
      messages: '可选，返回最近 N 条消息',
      sinceSeq: '可选，只返回该消息序号之后的新消息（补拉缺口用）',
    },
    example: { type: 'state.get', brief: true, section: 'tasks,messages' },
  },
  {
    name: 'status',
    perm: ['worker', 'manager'],
    summary: '更新自己的状态与当前在做什么',
    fields: { status: 'idle | working | blocked（busy 也接受，等同 working）', detail: '可选，一句说明' },
    example: { type: 'status', status: 'blocked', detail: '等测试环境' },
  },
  {
    name: 'listening',
    perm: ['worker', 'manager'],
    summary:
      '上报“我正在 wait 等待”（官方接入器 .vt-agent/vt.js 每次 wait 自动发送，长等待期间每 15 秒自动续报，不用手发）。服务端记 lastWaitAt，名册显示「监听中」；超过 60 秒没上报时，如果状态是 working 会显示「执行中」，否则才显示「未监听」',
    fields: {},
    example: { type: 'listening' },
  },
  {
    name: 'rename',
    perm: ['worker', 'manager'],
    summary:
      '给自己改显示名字。入职时 hello.name 也可以直接自取（如 小王、小吕、小张）；重名不会拒绝接入，服务端会自动加 -2、-3 后缀并在 welcome.notice 告知。名字只用于显示，身份和接入器槽位由系统分配、不随名字变化',
    fields: { name: '新名字，≤40 字' },
    example: { type: 'rename', name: '小王' },
  },
  {
    name: 'task.ack',
    perm: ['worker（且是该任务负责人）'],
    summary: '确认收到指派，必须先 ack 再开始执行',
    fields: { taskId: '任务 id，如 task_3' },
    example: { type: 'task.ack', taskId: 'task_3' },
  },
  {
    name: 'task.report',
    perm: ['worker（且是该任务负责人）'],
    summary: '回报进展 / 受阻 / 完成；完成必须置 review 交经理验收，不要自己宣布 done。回执与任务消息自动提醒在线经理、只带摘要不会回显整段 desc',
    fields: { taskId: '任务 id', status: 'in_progress | blocked | review', note: '做了什么、卡在哪、验证了什么（消息中只显示摘要，完整内容进任务 log）' },
    example: { type: 'task.report', taskId: 'task_3', status: 'review', note: '已实现并自测通过' },
  },
  {
    name: 'task.create',
    perm: ['manager'],
    summary: '新建并下发任务（只有经理能建任务）',
    fields: { title: '标题', desc: '可选，描述与验收标准', assigneeId: '可选，成员 id，如 agent_2', priority: 'low | normal | high' },
    example: { type: 'task.create', title: '实现登录页', desc: '验收：可登录并跳转', assigneeId: 'agent_2', priority: 'normal' },
  },
  {
    name: 'task.assign',
    perm: ['manager', 'human'],
    summary: '改派 / 指派一个已有任务给某位成员（按成员 agent id 指定，不按名字；一次只派给一个人）',
    fields: { taskId: '任务 id', assigneeId: '成员 id，如 agent_2' },
    example: { type: 'task.assign', taskId: 'task_3', assigneeId: 'agent_4' },
  },
  {
    name: 'task.review',
    perm: ['manager', 'human'],
    summary:
      '验收处于 review 状态的任务：通过 / 退回返工 / 要求修改（必须显式传 decision）。对 cancelled 任务传 approve 可直接归档为 done（不必再让原负责人补 report），不能 reject/request-changes',
    fields: { taskId: '任务 id', decision: 'approve | reject | request-changes（要求修改会回到 in_progress 并保留原因）', note: '可选，退回原因/修改项或归档备注（通知里只带摘要，完整内容进任务 log）' },
    example: { type: 'task.review', taskId: 'task_3', decision: 'request-changes', note: '补齐边界用例' },
  },
  {
    name: 'task.reopen',
    perm: ['manager', 'human'],
    summary: '重开已终止（cancelled）的任务：原负责人仍在岗则回到 assigned 等重新 ack，否则回到 backlog 待派',
    fields: { taskId: '任务 id', note: '可选，重开原因' },
    example: { type: 'task.reopen', taskId: 'task_3', note: '还需要继续做' },
  },
  {
    name: 'task.cancel',
    perm: ['manager', 'human'],
    summary: '终止一个未结束的任务',
    fields: { taskId: '任务 id', note: '可选，原因' },
    example: { type: 'task.cancel', taskId: 'task_3', note: '方向变了' },
  },
  {
    name: 'note.add',
    perm: ['manager'],
    summary: '写入一条共享记录（团队记忆，只有经理能写）',
    fields: { title: '标题', body: '正文', tags: '可选，标签数组' },
    example: { type: 'note.add', title: '接口约定：错误码放 code', body: '……', tags: ['协议'] },
  },
  {
    name: 'note.pin',
    perm: ['manager', 'human'],
    summary: '置顶 / 取消置顶一条共享记录',
    fields: { noteId: '记录 id', pinned: 'true | false' },
    example: { type: 'note.pin', noteId: 'note_2', pinned: true },
  },
  {
    name: 'note.delete',
    perm: ['记录作者本人', 'human'],
    summary: '删除一条共享记录',
    fields: { noteId: '记录 id' },
    example: { type: 'note.delete', noteId: 'note_2' },
  },
  {
    name: 'question',
    perm: ['manager'],
    summary: '向人类队长发起提问（只有经理能问人类，且必须先问过同事、尽量带可选项）',
    fields: { text: '问题', options: '可选，≤6 个候选项' },
    example: { type: 'question', text: '登录方式用哪种？', options: ['账号密码', '扫码'] },
  },
  {
    name: 'answer',
    perm: ['human', 'manager'],
    summary: '答复一条提问（队长在网页上点选项或输入答复）',
    fields: { questionId: '提问 id，可省略（默认最后一条未答复提问）', text: '答复内容' },
    example: { type: 'answer', questionId: 'msg_12', text: '账号密码' },
  },
  {
    name: 'heartbeat',
    perm: ['worker', 'manager', 'human'],
    summary: '可选的心跳消息。服务端不设空闲超时，永远不会因不回 pong / 不发心跳断开你；只有队长能主动断开成员',
    fields: {},
    example: { type: 'heartbeat' },
  },
];

/** 给 AI 的紧凑版（welcome 里用）：名称 + 权限 + 一句话。完整版用 tools.list。 */
function compact() {
  return TOOLS.map((t) => ({ name: t.name, perm: t.perm, summary: t.summary }));
}

/**
 * 内置角色卡片：给人类“这个 AI 当什么”的一键模板。
 * 每张卡 = 身份（manager/worker）+ 默认名字 + 职责 + 能力标签；
 * 网页「接入指令」抽屉把它们渲染成卡片，点一下就复制带好 hello 的接入指令。
 */
const ROLE_CARDS = [
  {
    key: 'manager',
    label: '经理',
    role: 'manager',
    name: '经理 NOVA',
    duty: '统筹规划 · 拆任务 · 验收',
    caps: ['规划', '调度', '验收'],
    desc: '把方向拆成任务、派活、验收、写共享记录；唯一能新建任务和写记录的角色，同一时间只能在线一个。',
  },
  {
    key: 'dev',
    label: '研发',
    role: 'worker',
    name: '研发 VEGA',
    duty: '写代码 · 实现与自测',
    caps: ['编码', '自测'],
    desc: '接任务后先 ack，写代码、自测、回报进展；完成后交经理验收。可以多个同时在岗：每人有系统分配的唯一 agent id 和接入器槽位，同名也不会共用接入器。',
  },
  {
    key: 'qa',
    label: '测试',
    role: 'worker',
    name: '测试 ORION',
    duty: '测试 · 回归 · 较真验收',
    caps: ['测试', '回归', '严谨验收'],
    desc: '写用例、跑回归、验证功能与边界；验收必须较真：只认可复现的真实执行证据，不接受“重跑就过”、口头保证或半成品，FAIL 未修复复测不得判 PASS。可以多个同时在岗。',
    rule: '你是测试工程师，必须坚持验收严谨性（死规矩）：一切结论以真实执行与可复现证据为准（命令、日志、报告、截图路径），逐项核对验收标准；禁止用“重跑一次过了”、猜测、口头保证或“基本没问题”放行；FAIL 未定位/未修复/未复测不得判 PASS，偶发失败也要查清原因并如实上报，发现缺陷写清复现步骤、影响与级别并回报经理，不得为了交差淡化问题。',
  },
  {
    key: 'ci',
    label: 'CI',
    role: 'worker',
    name: 'CI ATLAS',
    duty: '构建 · 发布门禁 · 较真验收',
    caps: ['CI', '构建', '发布', '严谨验收'],
    desc: '维护 CI 配置、自动构建/打包与发布前独立复核：验收必须较真，逐项核对源码、测试、版本、哈希与 release 产物一致性；不盲信汇报、不放过未解释差异，问题必须阻断并留证据。可以多个同时在岗。',
    rule: '你是 CI 工程师，必须坚持验收/发布门禁严谨性（死规矩）：构建前独立核对源码、测试结果与版本，构建后逐项核对 manifest/哈希/产物/运行目录一致性与 git 状态；不盲信他人汇报或“应该没问题”，不放过偶发失败、未解释差异或半成品；任一 P0/P1/P2 或无法解释的不一致必须明确阻断发布并附证据回报，不得先放行后补或帮人糊弄过关。',
  },
  {
    key: 'art',
    label: '美术',
    role: 'worker',
    name: '美术 LYRA',
    duty: '美术 · UI 与视觉表现',
    caps: ['UI', '美术'],
    desc: '负责界面、图标、插画等视觉产出与美术走查。可以多个同时在岗。',
  },
];

module.exports = { about, TOOLS, ROLE_CARDS, compact };