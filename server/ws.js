'use strict';

const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const store = require('./store');
const skillsStore = require('./skills');
const persist = require('./persist');
const RULES = require('./rules');
const CAPS = require('./capabilities');
const runtime = require('./runtime');

const HEARTBEAT_MS = 20000;

const clients = new Set();

let broadcastRev = 0;
let lastSnapshot = null; // 上一次广播的 publicState（仅用于算增量，不发给客户端）
let lastBroadcastMsgSeq = 0;
let broadcastTimer = null;
let forceFullNext = false;
let forceResetNext = false;
let lastDurableJson = null;

function send(client, payload) {
  if (client.ws.readyState === client.ws.OPEN) client.ws.send(JSON.stringify(payload));
}

function broadcast(payload) {
  const raw = JSON.stringify(payload);
  for (const client of clients) {
    if (client.ws.readyState === client.ws.OPEN) client.ws.send(raw);
  }
}

function latestMsgSeq() {
  const msgs = store.state.messages;
  if (!msgs.length) return 0;
  return store.msgSeqOf(msgs[msgs.length - 1].id);
}

function humanOnlineCount() {
  let n = 0;
  for (const c of clients) {
    if (c.role === 'human' && !c.kicked && c.ws.readyState === c.ws.OPEN) n += 1;
  }
  return n;
}

function onlineManager() {
  return store.state.agents.find((a) => a.role === 'manager' && a.online && !a.archived) || null;
}

/** 给 AI 成员的事件/状态瘦身：任务只给摘要（descLen/descPreview，不回显完整 desc/log）；Web 人类客户端仍拿完整公共状态 */
function agentStateView(pub) {
  if (!pub || !Array.isArray(pub.tasks)) return pub;
  return {
    ...pub,
    tasks: pub.tasks.map((t) => {
      // publicState({brief:true}) 已返回摘要任务：保留原 descLen/descPreview，避免二次截断
      if (t && !Array.isArray(t.log) && t.logCount !== undefined && t.descLen !== undefined && t.descPreview !== undefined) return t;
      return store.taskSummary(t);
    }),
  };
}

function stateViewForClient(client, pub) {
  return client && client.role === 'human' ? pub : agentStateView(pub);
}

function sendFullState(client, extra, opts = {}) {
  client.rev = broadcastRev;
  const stateOpts = {};
  const isTaskQuery = opts.taskId !== undefined && opts.taskId !== null && String(opts.taskId).trim() !== '';
  if (opts.brief || opts.compact) stateOpts.brief = true;
  if (opts.section !== undefined) stateOpts.section = opts.section;
  if (isTaskQuery) stateOpts.taskId = String(opts.taskId).trim();
  if (opts.messages !== undefined || opts.messageLimit !== undefined) {
    const raw = opts.messages !== undefined ? opts.messages : opts.messageLimit;
    const n = Number(raw);
    if (Number.isFinite(n)) stateOpts.messageLimit = Math.max(0, Math.trunc(n));
  }
  if (opts.since !== undefined || opts.sinceSeq !== undefined) {
    const raw = opts.since !== undefined ? opts.since : opts.sinceSeq;
    const n = Number(raw);
    if (Number.isFinite(n)) stateOpts.sinceSeq = Math.max(0, Math.trunc(n));
  }
  const hasMessageRange = stateOpts.messageLimit !== undefined || stateOpts.sinceSeq !== undefined;
  if (!hasMessageRange && !stateOpts.brief && !isTaskQuery) stateOpts.messageLimit = store.MESSAGE_WINDOW;
  let pub = store.publicState(stateOpts);
  // 按任务查询时即使是 AI 也给完整 desc/log；普通快照按角色裁剪任务摘要
  if (!isTaskQuery) pub = stateViewForClient(client, pub);
  send(client, { type: 'state', rev: broadcastRev, state: pub, ...(extra || {}) });
}

/** 分析数据比较时忽略每次都会变化的 generatedAt，只有真实统计变化才触发 state.patch */
function analyticsFingerprint(analytics) {
  if (!analytics) return '';
  const { generatedAt, ...rest } = analytics;
  return JSON.stringify(rest);
}

/** 上一次广播的可比较序列化快照（防止状态对象被原地修改导致比较失效） */
function snapshotForDiff(pub) {
  return {
    directiveJson: JSON.stringify(pub.directive),
    agentsJson: JSON.stringify(pub.agents),
    tasksJson: JSON.stringify(pub.tasks),
    notesJson: JSON.stringify(pub.notes),
    skillsJson: JSON.stringify(pub.skills),
    settingsJson: JSON.stringify(pub.settings || null),
    analyticsJson: analyticsFingerprint(pub.analytics),
    totalMessages: pub.totalMessages,
    hasEverConnectedAgent: pub.hasEverConnectedAgent === true,
  };
}

/**
 * 需要落盘的真实状态指纹：忽略 listening/lastWaitAt/lastSeen 等瞬时保活字段，
 * 避免 listening 心跳每 25 秒触发一次写盘。
 */
function durableFingerprint(pub) {
  const agents = (pub.agents || []).map((a) => ({
    id: a.id,
    role: a.role,
    name: a.name,
    duty: a.duty,
    caps: a.caps,
    online: a.online,
    status: a.status,
    detail: a.detail,
    taskId: a.taskId,
    connectedAt: a.connectedAt,
    doneCount: a.doneCount,
    archived: a.archived,
  }));
  const msgs = pub.messages || [];
  return JSON.stringify({
    directive: pub.directive,
    agents,
    tasks: pub.tasks,
    notes: pub.notes,
    skills: pub.skills,
    settings: pub.settings || null,
    totalMessages: pub.totalMessages,
    hasEverConnectedAgent: pub.hasEverConnectedAgent === true,
    lastMessageId: msgs.length ? msgs[msgs.length - 1].id : null,
  });
}

/** 只有真实状态变化且有内容时才安排短延迟自动保存 */
function maybeScheduleSave(pub) {
  const durable = durableFingerprint(pub);
  if (durable === lastDurableJson) return;
  lastDurableJson = durable;
  if (store.hasContent()) persist.scheduleSave();
}

/** 合并 40ms 内的多次变更；只广播差异：新消息逐条增量，任务/记录/名册变化才带对应列表 */
function flushBroadcast() {
  broadcastTimer = null;
  if (!clients.size) {
    lastSnapshot = null;
    if (store.hasContent()) maybeScheduleSave(store.publicState({ messageLimit: 0 }));
    return;
  }
  const pub = store.publicState({ messageLimit: store.MESSAGE_WINDOW });
  const curMsgSeq = latestMsgSeq();
  const diff = snapshotForDiff(pub);
  if (forceFullNext || !lastSnapshot) {
    const reset = forceResetNext;
    forceFullNext = false;
    forceResetNext = false;
    broadcastRev += 1;
    lastSnapshot = diff;
    lastBroadcastMsgSeq = curMsgSeq;
    const payload = { type: 'state', rev: broadcastRev };
    if (reset) payload.reset = true;
    for (const c of clients) {
      send(c, { ...payload, state: stateViewForClient(c, pub) });
      c.rev = broadcastRev;
    }
    maybeScheduleSave(pub);
    return;
  }
  const changes = {};
  if (diff.hasEverConnectedAgent !== lastSnapshot.hasEverConnectedAgent) changes.hasEverConnectedAgent = pub.hasEverConnectedAgent === true;
  if (diff.directiveJson !== lastSnapshot.directiveJson) changes.directive = pub.directive;
  if (diff.agentsJson !== lastSnapshot.agentsJson) changes.agents = pub.agents;
  if (diff.tasksJson !== lastSnapshot.tasksJson) changes.tasks = pub.tasks;
  if (diff.notesJson !== lastSnapshot.notesJson) changes.notes = pub.notes;
  if (diff.skillsJson !== lastSnapshot.skillsJson) changes.skills = pub.skills;
  if (diff.settingsJson !== lastSnapshot.settingsJson) changes.settings = pub.settings;
  if (diff.analyticsJson !== lastSnapshot.analyticsJson) changes.analytics = pub.analytics;
  const newMessages = store.state.messages.filter((m) => store.msgSeqOf(m.id) > lastBroadcastMsgSeq);
  if (newMessages.length) changes.messages = newMessages;
  const totalChanged = diff.totalMessages !== lastSnapshot.totalMessages;
  if (!Object.keys(changes).length && !totalChanged) {
    lastSnapshot = diff;
    return;
  }
  const prevRev = broadcastRev;
  broadcastRev += 1;
  lastSnapshot = diff;
  lastBroadcastMsgSeq = curMsgSeq;
  const basePayload = {
    type: 'state.patch',
    rev: broadcastRev,
    baseRev: prevRev,
    changes,
    server: pub.server,
    totalMessages: pub.totalMessages,
  };
  for (const client of clients) {
    if (client.ws.readyState !== client.ws.OPEN) continue;
    if (client.rev === prevRev) {
      // AI 成员拿任务摘要（防 wait 事件回显整段 desc/log）；Web 人类拿完整公共状态
      const payload = client.role === 'human' || !basePayload.changes.tasks
        ? basePayload
        : {
            ...basePayload,
            changes: { ...basePayload.changes, tasks: basePayload.changes.tasks.map((t) => store.taskSummary(t)) },
          };
      send(client, payload);
      client.rev = broadcastRev;
    } else {
      // 该客户端没有上一版快照（刚好重连/漏版本）：发全量兜底
      sendFullState(client);
    }
  }
  maybeScheduleSave(pub);
}

function broadcastState(forceFull = false, reset = false) {
  if (forceFull) {
    forceFullNext = true;
    if (reset) forceResetNext = true;
  }
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(flushBroadcast, 40);
}

/** 设置变更的专用通知（与 state.patch.changes.settings 同步发给所有已连接页面/接入器） */
function notifySettingsChanged(settings) {
  const payload = settings || store.settingsSnapshot();
  broadcast({ type: 'settings.updated', settings: payload });
  broadcastState();
}

function error(client, code, message, ref, extra) {
  const payload = { type: 'error', code, message, ref: ref || null };
  const seq = extra && extra.clientSeq !== undefined ? extra.clientSeq : client._curSeq;
  if (seq !== undefined) payload.clientSeq = seq;
  if (extra && extra.allowed) payload.allowed = extra.allowed;
  send(client, payload);
}

const isManager = (c) => c.role === 'manager' || c.role === 'human';
const actor = (client) => ({ id: client.id, name: client.name, role: client.role });

function requireRole(client, roles, action) {
  if (!roles.includes(client.role)) {
    error(client, 'forbidden', `当前身份（${client.role || '未登录'}）不能执行 ${action}`);
    return false;
  }
  return true;
}

/* ------------------------------------------------------------------ 会话 */

function onHello(client, msg) {
  if (client.role) return error(client, 'already_joined', '已经加入过了');
  const role = String(msg.role || '');

  if (role === 'human') {
    client.role = 'human';
    client.id = 'human_' + crypto.randomBytes(3).toString('hex');
    client.name = String(msg.name || '队长').slice(0, 40).trim() || '队长';
    client.rev = broadcastRev;
    send(client, welcomeFor(client));
    // 队长接入不写聊天流：连接态由网页顶栏指示，空台应保持干净
    broadcastState();
    return;
  }

  if (role !== 'manager' && role !== 'worker') {
    error(client, 'bad_role', 'role 只能是 human / manager / worker');
    return client.ws.close(4003, 'bad role');
  }

  try {
    let agent = store.findAgentByToken(msg.token);
    if (agent && agent.role !== role) {
      error(client, 'bad_role', `该 token 属于 ${agent.role}，不能以 ${role} 身份接入`);
      return client.ws.close(4003, 'bad role');
    }
    if (agent) {
      if (!agent.name) agent.name = String(msg.name || '').trim() || (agent.role === 'manager' ? '经理' : '员工');
      const revived = store.reviveAgent(agent);
      if (revived && revived.changed) store.system(`成员改名：「${revived.from}」→「${revived.name}」`);
      store.system(`${agent.name}（${agent.role === 'manager' ? '经理' : '员工'}）重新接入`);
    } else {
      agent = store.addAgent({ role, name: msg.name, duty: msg.duty, caps: msg.caps });
      const renamedNote = agent.renamedFrom
        ? `（请求的名字「${agent.renamedFrom}」已被占用，自动改名为「${agent.name}」）`
        : '';
      store.system(
        `${agent.name} 已上线 · ${agent.role === 'manager' ? 'AI 经理' : 'AI 员工'} · ${agent.duty}${renamedNote}`
      );
    }
    client.agent = agent;
    client.id = agent.id;
    client.name = agent.name;
    client.role = agent.role;
    client.rev = broadcastRev;
    send(client, welcomeFor(client));
    broadcastState();
  } catch (err) {
    if (err instanceof store.RuleError) {
      error(client, err.code, err.message);
      // hello 失败必须关连接，避免接入器既没 welcome 又一直挂着等
      try {
        client.ws.close(4003, 'hello rejected');
      } catch {
        /* ignore */
      }
      return;
    }
    throw err;
  }
}

/** 本次运行的上下文（项目根目录 / 端口）——AI 需要的运行时信息都在这里 */
function runtimeInfo() {
  const rt = { projectRoot: runtime.projectRoot, wsUrl: runtime.wsUrl(), httpUrl: runtime.httpUrl() };
  return {
    rt,
    workspace: { root: runtime.projectRoot },
    endpoint: { ws: rt.wsUrl, http: rt.httpUrl, port: runtime.ctx.port },
  };
}

function welcomeFor(client) {
  const info = runtimeInfo();
  const payload = {
    type: 'welcome',
    you: { id: client.id, role: client.role, name: client.name },
    about: CAPS.about(info.rt),
    workspace: info.workspace,
    endpoint: info.endpoint,
    rev: broadcastRev,
    epoch: store.state.epoch,
    state: stateViewForClient(client, store.publicState({ messageLimit: store.MESSAGE_WINDOW })),
    rules: { version: RULES.VERSION, text: RULES.text(info.rt) },
    tools: CAPS.TOOLS,
    // 适用于该角色的已启用技能全文（manager/worker 按 target 过滤；human 拿全部已启用）
    skills: skillsStore.skillsFor(client.role),
    // 服务端只做保活 ping，不对空闲/心跳做任何超时断开；只有队长能主动断开成员
    heartbeatMs: HEARTBEAT_MS,
    neverKickIdle: true,
    listenStaleMs: store.LISTEN_STALE_MS,
  };
  if (client.agent) {
    payload.you.token = client.agent.token;
    if (client.agent.renamedFrom) {
      payload.notice = `你请求的名字「${client.agent.renamedFrom}」已被占用，已自动改名为「${client.agent.name}」。以后用这个名字；想换可以发 {"type":"rename","name":"新名字"}。`;
    }
  }
  return payload;
}

function handleToolsList(client) {
  const info = runtimeInfo();
  send(client, {
    type: 'tools',
    about: CAPS.about(info.rt),
    workspace: info.workspace,
    endpoint: info.endpoint,
    tools: CAPS.TOOLS,
    skills: skillsStore.skillsFor(client.role),
    rulesVersion: RULES.VERSION,
  });
}

/** 主动查询当前已启用且适用于本角色的技能全文 */
function handleSkillsList(client) {
  send(client, { type: 'skills', skills: skillsStore.skillsFor(client.role) });
}

/** 技能变更后实时推送：仅在线 manager / worker（按角色过滤内容），human 不发 */
function notifySkillsChanged(reason) {
  const text = String(reason || '技能已更新');
  for (const client of clients) {
    if (client.ws.readyState !== client.ws.OPEN) continue;
    if (client.role !== 'manager' && client.role !== 'worker') continue;
    send(client, { type: 'skills.updated', skills: skillsStore.skillsFor(client.role), reason: text });
  }
}

/* ------------------------------------------------------------------ 协议字段兼容别名 */

/** 兼容历史客户端常用字段别名；标准字段优先，不改标准字段行为 */
function normalizeAliases(msg) {
  const pick = (field, aliases) => {
    if (msg[field] !== undefined && msg[field] !== null && msg[field] !== '') return;
    for (const alias of aliases) {
      if (msg[alias] !== undefined && msg[alias] !== null && msg[alias] !== '') {
        msg[field] = msg[alias];
        return;
      }
    }
  };
  pick('taskId', ['task_id', 'id']);
  pick('assigneeId', ['assignee', 'agentId']);
  if (msg.type === 'chat' || msg.type === 'message') pick('text', ['content']);
  if (msg.type === 'task.review') {
    const hasDecision = msg.decision !== undefined && msg.decision !== null && String(msg.decision).trim() !== '';
    if (!hasDecision) {
      if (typeof msg.approve === 'boolean') msg.decision = msg.approve ? 'approve' : 'reject';
      else if (typeof msg.approved === 'boolean') msg.decision = msg.approved ? 'approve' : 'reject';
      else if (typeof msg.rejected === 'boolean') msg.decision = msg.rejected ? 'reject' : 'approve';
      else if (typeof msg.requestChanges === 'boolean' && msg.requestChanges) msg.decision = 'request-changes';
      else if (typeof msg.approved === 'string') msg.decision = msg.approved;
      else if (typeof msg.rejected === 'string') msg.decision = msg.rejected;
    }
    if (msg.decision !== undefined && msg.decision !== null) {
      msg.decision = String(msg.decision).trim().toLowerCase().replace(/[\s_]+/g, '-');
    }
  }
  return msg;
}

/* ------------------------------------------------------------------ 指令 */

/**
 * 聊天消息格式防呆：外部 AI 可能把整段 chat JSON 信封误塞进 text（--chat 或二次编码），
 * 这里与 agent/vt.js 做同样的轻量归一化：
 * - 仅当外层 type 为 chat/message、text 是严格 JSON 对象字符串且匹配 {type:'chat'|'message', text:string} 时解包；
 * - 嵌套的 to/mentions/replyTo/role 只在外层缺失时合并（外层已有优先）；
 * - 普通文本、非信封 JSON（如 {"a":1}）、代码块、解析失败内容原样保留；
 * - 归一化发生在原有权限/长度/目标/回复校验之前，不绕过任何校验。
 */
function parseChatEnvelopeText(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s || s[0] !== '{') return null;
  let obj;
  try {
    obj = JSON.parse(s);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const type = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';
  if (type !== 'chat' && type !== 'message') return null;
  if (typeof obj.text !== 'string') return null;
  return obj;
}

function chatFieldPresent(v) {
  if (v === undefined || v === null) return false;
  if (typeof v === 'string') return v.trim() !== '';
  return true;
}

function chatFieldUsable(v) {
  if (!chatFieldPresent(v)) return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

function normalizeChatEnvelope(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') return msg;
  const type = msg.type.trim().toLowerCase();
  if (type !== 'chat' && type !== 'message') return msg;
  let env = parseChatEnvelopeText(msg.text);
  let depth = 0;
  while (env && depth < 4) {
    msg.text = env.text;
    for (const key of ['to', 'mentions', 'replyTo', 'role']) {
      if (!chatFieldPresent(msg[key]) && chatFieldUsable(env[key])) msg[key] = env[key];
    }
    depth += 1;
    env = parseChatEnvelopeText(msg.text);
  }
  return msg;
}

function handleChat(client, msg) {
  const text = store.cleanText(msg.text, 8000);
  let to = msg.to;
  const hasTo = Array.isArray(to) ? to.length > 0 : to !== undefined && to !== null && String(to).trim() !== '';
  // 队长直发：支持 @队长 / to:["human"] / to:["human_xxx"] / role:"human"
  if (!hasTo && String(msg.role || '').trim().toLowerCase() === 'human') to = ['human'];
  const m = store.pushMessage({
    from: actor(client),
    kind: 'text',
    text,
    mentions: msg.mentions,
    to,
    replyTo: msg.replyTo,
  });
  const n = store.msgSeqOf(m.id);
  const out = { id: m.id, seq: n, at: m.ts };
  if (m.mentions && m.mentions.length) out.mentions = m.mentions;
  if (m.mentionIds && m.mentionIds.length) out.mentionIds = m.mentionIds;
  if (m.to && m.to.length) out.to = m.to;
  if (m.replyTo) out.replyTo = m.replyTo;
  if (m.to && m.to.includes('human')) {
    const online = humanOnlineCount();
    out.delivery = { human: { online, delivered: online > 0, queued: online === 0 } };
  }
  return out;
}

function handleDirective(client, msg) {
  if (!requireRole(client, ['human'], '下达方向')) return;
  store.setDirective(msg.text, actor(client));
  store.system('方向已更新，经理据此重新拆解任务');
}

function handleQuestion(client, msg) {
  if (client.role !== 'manager') {
    error(
      client,
      'forbidden',
      '只有 AI 经理能向人类提问。先在 chat 里 @同事 或 @经理 把问题在团队内解决；员工不得直接找队长'
    );
    return;
  }
  const q = store.askQuestion(actor(client), msg.text, msg.options);
  send(client, { type: 'question.created', id: q.id });
}

function handleAnswer(client, msg) {
  if (!requireRole(client, ['human', 'manager'], '回答提问')) return;
  const question = store.answerQuestion(msg.questionId, actor(client), msg.text ?? msg.choice);
  const target = question.from && question.from.id && store.state.agents.find((a) => a.id === question.from.id);
  if (target) {
    store.system(`答复已回传给 ${target.name}`);
  }
}

function handleTaskCreate(client, msg) {
  if (client.role !== 'manager') {
    error(client, 'forbidden', '只有 AI 经理能新建任务；队长请用方向（directive）驱动经理，或对已有任务改派/终止');
    return;
  }
  const task = store.createTask({
    title: msg.title,
    desc: msg.desc,
    assigneeId: msg.assigneeId,
    priority: msg.priority,
    creator: actor(client),
    acceptanceCriteria: msg.acceptanceCriteria !== undefined ? msg.acceptanceCriteria : msg.acceptance !== undefined ? msg.acceptance : msg.criteria,
    riskLevel: msg.riskLevel !== undefined ? msg.riskLevel : msg.risk,
    rigor: msg.rigor !== undefined ? msg.rigor : msg.taskRigor,
  });
  const desc = String(task.desc || '');
  const descLen = desc.length;
  const descPreview = store.previewText(desc, 80);
  const descNote = desc ? `（描述 ${descLen} 字${descPreview ? '：' + descPreview : ''}）` : '';
  const rigorNote = `（严谨程度：${task.rigorLabel} ${task.rigor}）`;
  const mention = task.assigneeId ? { to: [task.assigneeId], mentions: [task.assigneeId] } : {};
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: task.assigneeName
      ? `下发任务「${task.title}」${rigorNote} → @${task.assigneeName}${descNote}`
      : `登记任务「${task.title}」${rigorNote}（待指派）${descNote}`,
    taskId: task.id,
    ...mention,
  });
  send(client, {
    type: 'task.created',
    id: task.id,
    title: task.title,
    status: task.status,
    descLen,
    descPreview,
    riskLevel: task.riskLevel,
    rigor: task.rigor,
    rigorLabel: task.rigorLabel,
    acceptanceCriteriaCount: task.acceptanceCriteria.length,
    assigneeId: task.assigneeId || null,
    assigneeName: task.assigneeName || null,
  });
  const assignee = task.assigneeId && store.state.agents.find((a) => a.id === task.assigneeId);
  if (assignee) store.setStatus(assignee, 'working', task.title);
}

/** 任务类消息必填 taskId 校验：缺失/空串保留 no_task 错误码并明确列出标准字段与兼容别名 */
function requireTaskId(client, msg) {
  const tid = msg.taskId;
  if (tid === undefined || tid === null || String(tid).trim() === '') {
    error(
      client,
      'no_task',
      '找不到该任务：缺少必填字段 taskId（标准字段：taskId；兼容别名：task_id、id）',
      msg.type,
      { clientSeq: msg.clientSeq }
    );
    return false;
  }
  return true;
}

function handleTaskAssign(client, msg) {
  if (!requireRole(client, ['manager', 'human'], '指派任务')) return;
  if (!requireTaskId(client, msg)) return;
  const task = store.assignTask(msg.taskId, msg.assigneeId, actor(client));
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: `任务「${task.title}」改派给 @${task.assigneeName}`,
    taskId: task.id,
    to: [task.assigneeId],
    mentions: [task.assigneeId],
  });
  return { id: task.id, status: task.status, assigneeId: task.assigneeId, assigneeName: task.assigneeName };
}

function handleTaskAck(client, msg) {
  if (!requireRole(client, ['worker'], '确认任务')) return;
  if (!requireTaskId(client, msg)) return;
  const task = store.ackTask(msg.taskId, client.agent);
  const mgr = onlineManager();
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: `已确认任务「${task.title}」，开始执行`,
    taskId: task.id,
    ...(mgr ? { to: [mgr.id], mentions: [mgr.id] } : {}),
  });
  return { id: task.id, status: task.status };
}

function handleTaskReport(client, msg) {
  if (!requireRole(client, ['worker'], '回报任务')) return;
  if (!requireTaskId(client, msg)) return;
  const task = store.reportTask(msg.taskId, client.agent, { status: msg.status, note: msg.note, evidence: msg.evidence, payload: msg });
  const notePreview = store.previewText(msg.note, 120);
  const text =
    task.status === 'review'
      ? `任务「${task.title}」完成，已提交验收${notePreview ? '：' + notePreview : ''}`
      : task.status === 'blocked'
        ? `任务「${task.title}」受阻：${notePreview || '需要支援'}`
        : `任务「${task.title}」进展：${notePreview || '进行中'}`;
  const mgr = onlineManager();
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text,
    taskId: task.id,
    ...(mgr ? { to: [mgr.id], mentions: [mgr.id] } : {}),
  });
  return {
    id: task.id,
    status: task.status,
    needReview: task.status === 'review',
    reviewRound: task.reviewRound || 0,
    riskLevel: task.riskLevel,
    rigor: task.rigor || null,
    rigorLabel: task.rigorLabel || store.taskRigorLabel(task.rigor),
    evidenceTier: task.evidenceTier || null,
    warning: task.lastVerifierWarning || null,
    descLen: String(task.desc || '').length,
    descPreview: store.previewText(task.desc, 80),
    notifiedManager: mgr ? mgr.id : null,
  };
}

/** 执行者提交验收（必须附结构化证据；task.report status=review 走同一校验） */
function handleTaskSubmit(client, msg) {
  if (!requireRole(client, ['worker'], '提交验收')) return;
  if (!requireTaskId(client, msg)) return;
  const task = store.submitTask(msg.taskId, client.agent, msg);
  const mgr = onlineManager();
  const ev = task.evidence || {};
  const tierLabel = task.evidenceTier === 'full' || !task.evidenceTier ? '证据齐全' : task.evidenceTier === 'lightweight' ? '轻量证据' : '简要说明';
  const text = `任务「${task.title}」提交验收（第 ${task.reviewRound} 轮，${tierLabel}）：${
    task.evidenceTier && task.evidenceTier !== 'full'
      ? (ev.note ? store.previewText(ev.note, 100) : '已提交简要说明')
      : `自检 ${store.previewText(ev.selfCheck?.command || '', 60)}（退出码 ${ev.selfCheck?.exitCode}），风险/回滚 ${store.previewText(ev.riskRollback || '', 60)}`
  }`;
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text,
    taskId: task.id,
    ...(mgr ? { to: [mgr.id], mentions: [mgr.id] } : {}),
  });
  return {
    id: task.id,
    status: task.status,
    needReview: task.status === 'review',
    reviewRound: task.reviewRound,
    riskLevel: task.riskLevel,
    rigor: task.rigor || null,
    rigorLabel: task.rigorLabel || store.taskRigorLabel(task.rigor),
    evidenceTier: task.evidenceTier || 'full',
    checks: task.checks,
    warning: task.lastVerifierWarning || null,
    notifiedManager: mgr ? mgr.id : null,
  };
}

/** 经理/人类指定独立审核者 */
function handleTaskReviewStart(client, msg) {
  if (!requireRole(client, ['manager', 'human'], '指定独立审核者')) return;
  if (!requireTaskId(client, msg)) return;
  const ref = msg.reviewerId !== undefined ? msg.reviewerId : typeof msg.reviewer === 'string' ? msg.reviewer : msg.reviewer && msg.reviewer.id;
  const task = store.startReview(msg.taskId, actor(client), ref);
  const reviewer = task.reviewer;
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: `任务「${task.title}」已指定独立审核者 @${reviewer.name}（第 ${store.getTask(task.id).reviewRound} 轮），请审核并提交结构化结果`,
    taskId: task.id,
    to: [reviewer.id],
    mentions: [reviewer.id],
  });
  return {
    id: task.id,
    status: task.status,
    riskLevel: task.riskLevel,
    rigor: task.rigor || null,
    rigorLabel: task.rigorLabel || store.taskRigorLabel(task.rigor),
    reviewer,
    reviewRound: task.reviewRound,
    checks: task.checks,
  };
}

/** 独立审核者提交结构化审核结果 */
function handleTaskReviewResult(client, msg) {
  if (!requireRole(client, ['worker', 'manager'], '提交独立审核结果')) return;
  if (!requireTaskId(client, msg)) return;
  const task = store.reviewResult(msg.taskId, actor(client), msg);
  const mgr = onlineManager();
  const assignee = task.assigneeId ? [task.assigneeId] : [];
  const to = [];
  const mentions = [];
  if (mgr && mgr.id !== client.id) { to.push(mgr.id); mentions.push(mgr.id); }
  for (const id of assignee) if (!to.includes(id)) { to.push(id); mentions.push(id); }
  const decision = store.normalizeReviewDecision(msg.decision ?? msg.approve ?? msg.result);
  const rawIssues = Array.isArray(msg.issues) ? msg.issues : Array.isArray(msg.problems) ? msg.problems : Array.isArray(msg.defects) ? msg.defects : [];
  const text =
    decision === 'approve'
      ? `独立审核通过「${task.title}」（第 ${task.reviewRound} 轮）${msg.note ? '：' + store.previewText(msg.note, 80) : ''}`
      : `${decision === 'request-changes' ? '审核要求修改' : '审核不通过'}「${task.title}」（第 ${task.reviewRound} 轮，${rawIssues.length} 个问题），已打回返工`;
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text,
    taskId: task.id,
    ...(to.length ? { to, mentions } : {}),
  });
  return {
    id: task.id,
    status: task.status,
    decision,
    reviewRound: task.reviewRound,
    rigor: task.rigor || null,
    rigorLabel: task.rigorLabel || store.taskRigorLabel(task.rigor),
    checks: task.checks,
  };
}

/** 测试/CI 提交门禁校验结果 */
function handleTaskVerifyResult(client, msg) {
  if (!requireRole(client, ['worker', 'manager', 'human'], '提交测试/CI 校验结果')) return;
  if (!requireTaskId(client, msg)) return;
  const task = store.verifyResult(msg.taskId, actor(client), msg);
  const gate = String(msg.gate || '').trim().toLowerCase();
  const status = String(msg.status || '').trim().toLowerCase();
  const outputSummary = msg.outputSummary ?? msg.output ?? msg.summary ?? '';
  const mgr = onlineManager();
  const assignee = task.assigneeId ? [task.assigneeId] : [];
  const to = [];
  const mentions = [];
  if (mgr && mgr.id !== client.id) { to.push(mgr.id); mentions.push(mgr.id); }
  for (const id of assignee) if (!to.includes(id)) { to.push(id); mentions.push(id); }
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text:
      status === 'pass'
        ? `${gate.toUpperCase()} 校验通过「${task.title}」（第 ${task.reviewRound} 轮）：${store.previewText(outputSummary, 100)}`
        : `${gate.toUpperCase()} 校验失败「${task.title}」（第 ${task.reviewRound} 轮）：${store.previewText(outputSummary, 100)}，已打回返工`,
    taskId: task.id,
    ...(to.length ? { to, mentions } : {}),
  });
  return {
    id: task.id,
    status: task.status,
    gate,
    gateStatus: status,
    reviewRound: task.reviewRound,
    rigor: task.rigor || null,
    rigorLabel: task.rigorLabel || store.taskRigorLabel(task.rigor),
    checks: task.checks,
  };
}

/** 人类队长 L3 终审 */
function handleTaskHumanApprove(client, msg) {
  if (!requireRole(client, ['human'], 'L3 终审')) return;
  if (!requireTaskId(client, msg)) return;
  const task = store.humanApproveTask(msg.taskId, actor(client), msg.note);
  const mgr = onlineManager();
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: `${task.rigor === 'extreme' ? '队长终审通过（极致档）' : '队长 L3 终审通过'}「${task.title}」${msg.note ? '：' + store.previewText(msg.note, 100) : ''}`,
    taskId: task.id,
    ...(mgr ? { to: [mgr.id], mentions: [mgr.id] } : {}),
  });
  return {
    id: task.id,
    status: task.status,
    humanApproved: task.humanApproved,
    reviewRound: task.reviewRound,
    rigor: task.rigor || null,
    rigorLabel: task.rigorLabel || store.taskRigorLabel(task.rigor),
  };
}

function handleTaskReview(client, msg) {
  if (!requireRole(client, ['manager', 'human'], '验收任务')) return;
  if (!requireTaskId(client, msg)) return;
  const decision = String(msg.decision || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (!['approve', 'reject', 'request-changes'].includes(decision)) {
    return error(client, 'bad_decision', 'decision 只能是 approve、reject 或 request-changes', msg.type, { clientSeq: msg.clientSeq });
  }
  const approve = decision === 'approve';
  const wasCancelled = (store.getTask(msg.taskId) || {}).status === 'cancelled';
  const task = store.reviewTask(msg.taskId, actor(client), decision, msg.note);
  const notePreview = store.previewText(msg.note, 120);
  const text =
    wasCancelled && task.status === 'done'
      ? `归档已终止任务「${task.title}」${notePreview ? '：' + notePreview : ''}`
      : decision === 'approve'
        ? `验收通过「${task.title}」${notePreview ? '：' + notePreview : ''}`
        : decision === 'request-changes'
          ? `要求修改「${task.title}」${notePreview ? '：' + notePreview : ''}`
          : `退回返工「${task.title}」${notePreview ? '：' + notePreview : ''}`;
  const assignee = task.assigneeId ? [task.assigneeId] : [];
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text,
    taskId: task.id,
    ...(assignee.length ? { to: assignee, mentions: assignee } : {}),
  });
  return {
    id: task.id,
    status: task.status,
    decision,
    rigor: task.rigor || null,
    rigorLabel: task.rigorLabel || store.taskRigorLabel(task.rigor),
    assigneeId: task.assigneeId || null,
    assigneeName: task.assigneeName || null,
  };
}

function handleTaskReopen(client, msg) {
  if (!requireRole(client, ['manager', 'human'], '重开任务')) return;
  if (!requireTaskId(client, msg)) return;
  const task = store.reopenTask(msg.taskId, actor(client), msg.note);
  const notePreview = store.previewText(msg.note, 120);
  const assignee = task.assigneeId ? [task.assigneeId] : [];
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: `重开任务「${task.title}」${task.assigneeName ? `→ @${task.assigneeName}` : '（待重新指派）'}${notePreview ? '：' + notePreview : ''}`,
    taskId: task.id,
    ...(assignee.length ? { to: assignee, mentions: assignee } : {}),
  });
  return { id: task.id, status: task.status, assigneeName: task.assigneeName || null, assigneeId: task.assigneeId || null };
}

function handleTaskCancel(client, msg) {
  if (!requireRole(client, ['manager', 'human'], '终止任务')) return;
  if (!requireTaskId(client, msg)) return;
  const task = store.cancelTask(msg.taskId, actor(client), msg.note);
  const notePreview = store.previewText(msg.note, 120);
  const assignee = task.assigneeId ? [task.assigneeId] : [];
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: `终止任务「${task.title}」${notePreview ? '：' + notePreview : ''}`,
    taskId: task.id,
    ...(assignee.length ? { to: assignee, mentions: assignee } : {}),
  });
  return { id: task.id, status: task.status };
}

function handleStatus(client, msg) {
  if (!requireRole(client, ['worker', 'manager'], '更新状态')) return;
  store.setStatus(client.agent, msg.status, msg.detail);
}

function handleRename(client, msg) {
  if (!requireRole(client, ['worker', 'manager'], '改名')) return;
  const res = store.renameAgent(client.agent, msg.name);
  client.name = client.agent.name;
  send(client, {
    type: 'renamed',
    name: res.name,
    requested: res.requested,
    changed: res.changed,
    previously: res.from,
    renamed: res.name !== res.requested,
  });
  if (res.changed) store.system(`成员改名：「${res.from}」→「${res.name}」`);
}

function handleNoteAdd(client, msg) {
  if (client.role !== 'manager') {
    error(
      client,
      'forbidden',
      '只有 AI 经理能写共享记录；队长只读，用方向（directive）或提问驱动经理写入',
      msg.type,
      { clientSeq: msg.clientSeq }
    );
    return;
  }
  const note = store.addNote({ title: msg.title, body: msg.body, tags: msg.tags, author: actor(client) });
  send(client, { type: 'note.created', id: note.id });
}

function handleNotePin(client, msg) {
  if (!requireRole(client, ['human', 'manager'], '置顶记录')) return;
  store.pinNote(msg.noteId, msg.pinned !== false);
}

function handleNoteDelete(client, msg) {
  store.deleteNote(msg.noteId, actor(client));
}

function handleStateSave(client) {
  if (!requireRole(client, ['human'], '立即保存')) return;
  const meta = persist.save({ by: actor(client), reason: 'manual' });
  send(client, { type: 'state.saved', saved: meta });
  return { savedAt: meta.savedAt };
}

/** 清空：删除已保存数据 + 清空内存状态 + 断开所有在线 AI（他们收到 kicked，不会自动重连回来） */
function handleStateClear(client) {
  if (!requireRole(client, ['human'], '清空数据')) return;
  persist.remove();
  store.clearState();
  skillsStore.reset(); // 清空全部数据时技能目录也重置为两个默认技能（随后广播新元数据）
  for (const c of clients) {
    if (!c.agent) continue;
    c.agent = null;
    c.kicked = true;
    try {
      if (c.ws.readyState === c.ws.OPEN) {
        send(c, { type: 'error', code: 'kicked', message: '队长清空了当前团队数据，你的这次接入已失效。需要重新加入请再 start 一次。' });
        c.ws.close(4001, 'state cleared');
      }
    } catch {
      /* ignore */
    }
  }
  send(client, { type: 'state.cleared' });
  broadcastState(true, true);
  return { cleared: true };
}

function handleAgentKick(client, msg) {
  if (!requireRole(client, ['human'], '断开成员')) return;
  const agent = store.state.agents.find((a) => a.id === msg.agentId);
  if (!agent) return error(client, 'no_agent', '找不到该成员');
  let closed = 0;
  for (const c of clients) {
    if (c.agent === agent && c.ws.readyState === c.ws.OPEN) {
      c.kicked = true;
      try {
        send(c, { type: 'error', code: 'kicked', message: '队长断开了你的连接。保持/恢复连接请用原 token 重新 hello。' });
        c.ws.close(4001, 'kicked by human');
      } catch {
        /* ignore */
      }
      closed++;
    }
  }
  store.markOffline(agent);
  agent.archived = true; // 移出名册并让出名字；带 token 重连可恢复身份
  store.system(`队长断开了 ${agent.name} 的连接${closed ? '' : '（当时已不在线）'}`);
}

const handlers = {
  chat: handleChat,
  message: handleChat, // 兼容常见误写：message 等同 chat
  directive: handleDirective,
  question: handleQuestion,
  answer: handleAnswer,
  'task.create': handleTaskCreate,
  'task.assign': handleTaskAssign,
  'task.ack': handleTaskAck,
  'task.report': handleTaskReport,
  'task.submit': handleTaskSubmit,
  'task.review.start': handleTaskReviewStart,
  'task.review.result': handleTaskReviewResult,
  'task.verify.result': handleTaskVerifyResult,
  'task.humanApprove': handleTaskHumanApprove,
  'task.human.approve': handleTaskHumanApprove,
  'task.review': handleTaskReview,
  'task.reopen': handleTaskReopen,
  'task.cancel': handleTaskCancel,
  status: handleStatus,
  rename: handleRename,
  'note.add': handleNoteAdd,
  'note.pin': handleNotePin,
  'note.delete': handleNoteDelete,
  'agent.kick': handleAgentKick,
  'state.save': handleStateSave,
  'state.clear': handleStateClear,
  'tools.list': handleToolsList,
  'skills.list': handleSkillsList,
};
const ALLOWED_TYPES = [...Object.keys(handlers), 'hello', 'heartbeat', 'listening', 'state.get'];

/* ------------------------------------------------------------------ 入口 */

function attach(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  // ws 库会把 http server 的 error（例如端口被占用）转发到 wss 上；这里吃掉，交给 index.js 的端口探测逻辑处理
  wss.on('error', () => {});

  wss.on('connection', (ws) => {
    const client = { ws, role: null, name: null, id: null, agent: null, kicked: false, rev: null };
    clients.add(client);

    // 规则：服务端不设任何超时，不因空闲/不回心跳/迟迟不 hello 而断开连接；只有队长发 agent.kick 才会被主动断开。
    ws.on('pong', () => {
      if (client.agent) store.touch(client.agent);
    });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return error(client, 'bad_json', '消息必须是 JSON');
      }
      if (!msg || typeof msg.type !== 'string') return error(client, 'bad_message', '缺少 type 字段');
      normalizeAliases(msg);
      normalizeChatEnvelope(msg);

      const curSeq = msg.clientSeq;
      client._curSeq = curSeq;
      try {
        if (msg.type === 'hello') return onHello(client, msg);
        if (msg.type === 'heartbeat' || msg.type === 'pong') {
          if (client.agent) store.touch(client.agent);
          if (curSeq !== undefined) send(client, { type: 'ack', clientSeq: curSeq, of: msg.type, ok: true, result: null });
          return;
        }
        // 监听上报：官方接入器每次开始 wait 时发送，名册据此显示“监听中 / 未监听”
        if (msg.type === 'listening') {
          if (!client.agent) return;
          const was = store.isListening(client.agent);
          store.markWait(client.agent);
          // 长等待期间接入器会每 15 秒续一次 listening：首次立即广播，续期每 25 秒最多补一次时间戳，避免前端 60 秒后误变未监听
          const nowTs = Date.now();
          if (!was || nowTs - (client.agent._listenBroadcastAt || 0) > 25000) {
            client.agent._listenBroadcastAt = nowTs;
            broadcastState();
          }
          if (curSeq !== undefined) send(client, { type: 'ack', clientSeq: curSeq, of: msg.type, ok: true, result: null });
          return;
        }
        if (!client.role) return error(client, 'not_joined', '请先发送 hello');
        if (msg.type === 'state.get') {
          const opts = {};
          if (msg.brief === true || msg.compact === true) opts.brief = true;
          if (msg.section !== undefined || msg.sections !== undefined) opts.section = msg.section !== undefined ? msg.section : msg.sections;
          if (msg.messages !== undefined || msg.limit !== undefined) opts.messages = msg.messages !== undefined ? msg.messages : msg.limit;
          if (msg.since !== undefined || msg.sinceSeq !== undefined) opts.since = msg.since !== undefined ? msg.since : msg.sinceSeq;
          const rawTaskId = msg.taskId !== undefined ? msg.taskId : msg.task;
          if (rawTaskId !== undefined && rawTaskId !== null && String(rawTaskId).trim() !== '') {
            const tid = String(rawTaskId).trim();
            if (!store.getTask(tid)) return error(client, 'no_task', '找不到该任务', msg.type, { clientSeq: curSeq });
            opts.taskId = tid;
          }
          sendFullState(client, null, opts);
          if (curSeq !== undefined) send(client, { type: 'ack', clientSeq: curSeq, of: msg.type, ok: true, result: null });
          return;
        }

        const handler = handlers[msg.type];
        if (!handler) {
          return error(client, 'unknown_type', `未知消息类型：${msg.type}（可用：${ALLOWED_TYPES.join(' / ')}）`, msg.type);
        }
        const result = handler(client, msg);
        // 带 clientSeq 的消息回执：发送方（vt.js send）据此确认服务端真的处理成功，而不是假成功
        if (curSeq !== undefined) {
          send(client, { type: 'ack', clientSeq: curSeq, of: msg.type, ok: true, result: result === undefined ? null : result });
        }
        broadcastState();
      } catch (err) {
        if (err instanceof store.RuleError) {
          return error(client, err.code, err.message, msg.type, { clientSeq: curSeq });
        }
        console.error('[ws] 处理消息失败', msg.type, err);
        error(client, 'internal', '服务端处理失败：' + err.message, msg.type, { clientSeq: curSeq });
      } finally {
        delete client._curSeq;
      }
    });

    ws.on('close', () => {
      clients.delete(client);
      if (client.agent) {
        store.markOffline(client.agent);
        // 被队长断开的已在 kick 里写过系统消息；其余断线（进程被杀、网络断）如实记录，并从名册隐藏
        if (!client.kicked) store.system(`${client.agent.name} 连接断开，已从名册隐藏（带 token 重连可恢复身份）`);
        broadcastState();
      } else if (client.role === 'human') {
        // 队长刷新页面就是一次断开重连，不写系统消息，避免刷屏；连接态由网页顶栏指示
        broadcastState();
      }
      if (!clients.size) {
        clearTimeout(broadcastTimer);
        broadcastTimer = null;
        lastSnapshot = null;
      }
    });

    ws.on('error', (err) => console.error('[ws] socket error', err.message));
  });

  // 仅做保活（防止中间设备回收空闲连接），绝不因没回 pong 而断开任何人
  const keepalive = setInterval(() => {
    for (const client of clients) {
      try {
        client.ws.ping();
      } catch {
        /* ignore */
      }
    }
  }, HEARTBEAT_MS);

  wss.on('close', () => clearInterval(keepalive));

  return wss;
}

module.exports = { attach, broadcastState, broadcast, notifySkillsChanged, notifySettingsChanged };
