'use strict';

const crypto = require('node:crypto');
const RULES = require('./rules');
const runtime = require('./runtime');
const skillsStore = require('./skills');

const PRIORITIES = ['low', 'normal', 'high'];
const TASK_STATUS = ['backlog', 'assigned', 'in_progress', 'blocked', 'review', 'done', 'cancelled'];
/** 超过这么久没上报 listening（vt wait）就显示为“未监听” */
const LISTEN_STALE_MS = 60000;
// 长期项目保留足够历史（保存时也完整保留），WebSocket 增量只推新消息，不再全量广播
const MAX_MESSAGES = 5000;
// 欢迎/重连/兜底全量快照默认只带最近窗口，老消息通过 /api/messages 分页取
const MESSAGE_WINDOW = 80;

function msgSeqOf(id) {
  const n = Number(String(id || '').split('_')[1]);
  return Number.isFinite(n) ? n : 0;
}

/** 全内存状态：进程退出即清零；可保存到 .vt-agent/state.json，下次启动自动恢复 */
const state = {
  startedAt: Date.now(),
  directive: null, // { text, by, at }
  agents: [], // AI 成员（不含人类）
  messages: [], // 聊天/系统/提问消息
  tasks: [],
  notes: [],
};

const counters = { agent: 0, msg: 0, task: 0, note: 0 };

class RuleError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new RuleError(code, message);
};

const now = () => Date.now();

function nextId(prefix) {
  counters[prefix] = (counters[prefix] || 0) + 1;
  return `${prefix}_${counters[prefix]}`;
}

function cleanText(value, max = 4000) {
  const text = String(value ?? '').trim();
  if (!text) fail('empty_text', '内容不能为空');
  return text.length > max ? text.slice(0, max) : text;
}

/* ------------------------------------------------------------------ 消息 */

function resolveAgentByRef(ref) {
  const s = String(ref ?? '').trim();
  if (!s) return null;
  return state.agents.find((a) => a.id === s) || state.agents.find((a) => a.name === s) || null;
}

/** 定向投递目标：成员 agent id / 精确名字 / human（队长）；返回 agent id 列表 */
function resolveTargets(to) {
  const arr = Array.isArray(to) ? to : to !== undefined && to !== null && to !== '' ? [to] : [];
  const out = [];
  for (const raw of arr.slice(0, 12)) {
    const s = String(raw ?? '').trim();
    if (!s) continue;
    if (['human', '队长', '人类'].includes(s)) {
      out.push('human');
      continue;
    }
    const a = resolveAgentByRef(s);
    if (!a) fail('no_agent', `to 找不到成员：${s}（请用成员 agent id 或完整名字）`);
    if (!out.includes(a.id)) out.push(a.id);
  }
  return out;
}

/** 结构化 @：显式 mentions + 正文里的 @名字 都解析成 mentionIds，投递判断不靠文本模糊匹配 */
function resolveMentions(mentions, text) {
  const names = new Map();
  const ids = [];
  const addAgent = (a) => {
    if (!names.has(a.id)) names.set(a.id, a.name);
    if (!ids.includes(a.id)) ids.push(a.id);
  };
  const addAll = () => {
    if (!ids.includes('*')) ids.push('*');
  };
  const list = Array.isArray(mentions) ? mentions : mentions !== undefined && mentions !== null && mentions !== '' ? [mentions] : [];
  for (const raw of list.slice(0, 12)) {
    const s = String(raw ?? '').trim();
    if (!s) continue;
    if (['all', '所有人', '全体'].includes(s)) {
      addAll();
      continue;
    }
    const a = resolveAgentByRef(s);
    if (a) addAgent(a);
    else if (!names.has('raw:' + s)) names.set('raw:' + s, s);
  }
  const body = String(text || '');
  if (body.includes('@')) {
    if (/@(所有人|全体|all)(?=$|[\s，,。.!！?？])/i.test(body)) addAll();
    const sorted = state.agents.filter((a) => !a.archived && a.name).sort((a, b) => b.name.length - a.name.length);
    for (const a of sorted) {
      if (body.includes('@' + a.name)) addAgent(a);
    }
  }
  return { names: [...names.values()], ids };
}

function pushMessage({ from, kind = 'text', text, options, answer, taskId, mentions, to, replyTo }) {
  const resolved = resolveMentions(mentions, kind === 'text' ? text : '');
  const targets = resolveTargets(to);
  let replyParent = null;
  if (replyTo !== undefined && replyTo !== null && replyTo !== '') {
    const rid = String(replyTo).trim();
    replyParent = state.messages.find((m) => m.id === rid) || null;
    if (!replyParent) fail('no_message', `replyTo 找不到对应消息：${rid}`);
  }
  const msg = {
    id: nextId('msg'),
    ts: now(),
    kind,
    from: { id: from.id, name: from.name, role: from.role },
    text,
    options: Array.isArray(options) && options.length ? options.slice(0, 6).map((o) => String(o).slice(0, 40)) : null,
    answer: answer ?? null,
    taskId: taskId ?? null,
    mentions: resolved.names,
  };
  if (resolved.ids.length) msg.mentionIds = resolved.ids;
  if (targets.length) msg.to = targets;
  if (replyParent) {
    msg.replyTo = replyParent.id;
    msg.replyToFrom = { id: replyParent.from.id, name: replyParent.from.name, role: replyParent.from.role };
    msg.replyToPreview = String(replyParent.text || '').slice(0, 80);
  }
  state.messages.push(msg);
  if (state.messages.length > MAX_MESSAGES) state.messages.splice(0, state.messages.length - MAX_MESSAGES);
  return msg;
}

const system = (text, kind = 'system') =>
  pushMessage({ from: { id: 'system', role: 'system', name: '系统' }, kind, text });

/* ------------------------------------------------------------------ 成员 */

function findAgentByToken(token) {
  if (!token) return null;
  return state.agents.find((a) => a.token === token) || null;
}

/** 名字是否已被占用：只把「在线且未归档」的成员视为占用（离线旧成员不再占名），self 用于改名时排除自己 */
function nameTaken(name, self) {
  return state.agents.some((a) => a !== self && a.online && !a.archived && a.name === name);
}

/**
 * 重名不拒绝接入：自动加 -2、-3 后缀，保证每个成员名字唯一。
 * 两个 AI 都拿「研发 VEGA」的卡片进来时，第二个会变成「研发 VEGA-2」。
 */
function uniqueAgentName(base, self) {
  let candidate = base.slice(0, 40);
  if (!nameTaken(candidate, self)) return candidate;
  for (let n = 2; n < 1000; n++) {
    const suffix = `-${n}`;
    candidate = base.slice(0, 40 - suffix.length) + suffix;
    if (!nameTaken(candidate, self)) return candidate;
  }
  return `${base.slice(0, 32)}-${crypto.randomBytes(2).toString('hex')}`;
}

function addAgent({ role, name, duty, caps, token }) {
  if (!['manager', 'worker'].includes(role)) fail('bad_role', '角色只能是 manager 或 worker');
  const requested = String(name ?? '').trim() ? cleanText(name, 40) : role === 'manager' ? '经理' : '员工';
  const finalName = uniqueAgentName(requested);
  if (role === 'manager') {
    const onlineManager = state.agents.find((a) => a.role === 'manager' && a.online);
    if (onlineManager) fail('manager_exists', `经理「${onlineManager.name}」已在线，同一时间只允许一个经理`);
  }
  const agent = {
    id: nextId('agent'),
    token: token || crypto.randomBytes(12).toString('hex'),
    role,
    name: finalName,
    ...(finalName !== requested ? { renamedFrom: requested } : {}),
    duty: duty ? cleanText(duty, 120) : role === 'manager' ? '统筹规划与调度' : '待命',
    caps: Array.isArray(caps) ? caps.slice(0, 8).map((c) => String(c).slice(0, 24)) : [],
    online: true,
    status: 'idle',
    taskId: null,
    connectedAt: now(),
    lastSeen: now(),
    lastWaitAt: 0,
    doneCount: 0,
    archived: false,
  };
  state.agents.push(agent);
  return agent;
}

/** 成员给自己改名；重名同样自动加后缀，不拒绝。返回 { name: 最终名, requested, changed, from } */
function renameAgent(agent, name) {
  const requested = cleanText(name, 40);
  const from = agent.name;
  const finalName = uniqueAgentName(requested, agent);
  agent.name = finalName;
  if (agent.renamedFrom) delete agent.renamedFrom;
  if (finalName !== requested) agent.renamedFrom = requested;
  if (finalName !== from) {
    // 按成员 id 同步任务/记录/历史消息里的显示名，避免旧名字引用失效
    for (const t of state.tasks) {
      if (t.assigneeId === agent.id) t.assigneeName = finalName;
      if (t.createdBy && t.createdBy.id === agent.id) t.createdBy.name = finalName;
      for (const l of t.log || []) {
        if (l.by && l.by.id === agent.id) l.by.name = finalName;
      }
    }
    for (const n of state.notes) {
      if (n.author && n.author.id === agent.id) n.author.name = finalName;
    }
    for (const m of state.messages) {
      if (m.from && m.from.id === agent.id) m.from.name = finalName;
      if (m.replyToFrom && m.replyToFrom.id === agent.id) m.replyToFrom.name = finalName;
    }
  }
  return { name: finalName, requested, changed: finalName !== from, from };
}

function reviveAgent(agent) {
  agent.online = true;
  agent.archived = false;
  agent.connectedAt = now();
  agent.lastSeen = now();
  // 重连时如果上一次 listening 还在 60 秒有效期内就保留，避免刚重连短暂显示「未监听」
  if (!agent.lastWaitAt || now() - agent.lastWaitAt >= LISTEN_STALE_MS) agent.lastWaitAt = 0;
  agent.status = agent.status === 'offline' ? 'idle' : agent.status;
  // 原名字若已被其他在线成员占用，自动分配唯一新名并同步任务/记录/消息里的显示名；未占用则保持原名
  if (agent.name && nameTaken(agent.name, agent)) {
    return renameAgent(agent, agent.name);
  }
  return { name: agent.name, requested: agent.name, changed: false, from: agent.name };
}

function markOffline(agent) {
  agent.online = false;
  agent.status = 'offline';
  agent.lastSeen = now();
}

function touch(agent) {
  agent.lastSeen = now();
}

/** AI 上报“我正在 wait 等待”（由官方接入器 .vt-agent/vt.js 自动发送） */
function markWait(agent) {
  agent.lastWaitAt = now();
  agent.lastSeen = now();
}

function isListening(agent) {
  return !!(agent && agent.online && agent.lastWaitAt && now() - agent.lastWaitAt < LISTEN_STALE_MS);
}

function setStatus(agent, status, detail) {
  const normalized = status === 'busy' ? 'working' : status;
  if (!['idle', 'working', 'blocked'].includes(normalized)) {
    fail('bad_status', '状态只能是 idle / working / blocked（也接受 busy 作为 working 别名）');
  }
  agent.status = normalized;
  if (detail !== undefined) agent.detail = detail ? String(detail).slice(0, 200) : null;
  agent.lastSeen = now();
}

/* ------------------------------------------------------------------ 方向 */

function setDirective(text, by) {
  const clean = cleanText(text, 800);
  state.directive = { text: clean, by: { id: by.id, name: by.name, role: by.role }, at: now() };
  pushMessage({ from: by, kind: 'directive', text: clean });
  return state.directive;
}

/* ------------------------------------------------------------------ 提问 */

function askQuestion(by, text, options) {
  const clean = cleanText(text, 1200);
  const msg = pushMessage({ from: by, kind: 'question', text: clean, options });
  return msg;
}

function answerQuestion(messageId, by, choice) {
  const msg = messageId
    ? state.messages.find((m) => m.id === messageId && m.kind === 'question')
    : [...state.messages].reverse().find((m) => m.kind === 'question' && !m.answer);
  if (!msg) fail('no_question', '找不到该提问');
  if (msg.answer) fail('already_answered', '该提问已经回答过了');
  const answer = cleanText(choice, 800);
  msg.answer = { text: answer, by: { id: by.id, name: by.name, role: by.role }, at: now() };
  pushMessage({ from: by, kind: 'answer', text: answer, taskId: msg.taskId });
  return msg;
}

/* ------------------------------------------------------------------ 任务 */

function taskLog(task, by, text) {
  task.log.push({ at: now(), by: { id: by.id, name: by.name, role: by.role }, text });
  task.updatedAt = now();
  if (task.log.length > 60) task.log.splice(0, task.log.length - 60);
}

function getTask(taskId) {
  return state.tasks.find((t) => t.id === taskId) || null;
}

function createTask({ title, desc, assigneeId, priority, creator }) {
  const cleanTitle = cleanText(title, 120);
  // 先校验指派人，避免任务已入列表后 assignTask 抛错留下孤儿任务
  if (assigneeId && !state.agents.some((a) => a.id === assigneeId && a.role === 'worker')) {
    fail('no_agent', '找不到该员工（assigneeId 应是 agent id，见 state.agents）');
  }
  const task = {
    id: nextId('task'),
    title: cleanTitle,
    desc: desc ? cleanText(desc, 2000) : '',
    assigneeId: null,
    assigneeName: null,
    priority: PRIORITIES.includes(priority) ? priority : 'normal',
    status: 'backlog',
    createdBy: { id: creator.id, name: creator.name, role: creator.role },
    createdAt: now(),
    updatedAt: now(),
    log: [],
  };
  state.tasks.push(task);
  taskLog(task, creator, '创建任务');
  if (assigneeId) assignTask(task.id, assigneeId, creator);
  return task;
}

function assignTask(taskId, assigneeId, by) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (['done', 'cancelled'].includes(task.status)) fail('task_closed', '已结束的任务不能再指派');
  const agent = state.agents.find((a) => a.id === assigneeId && a.role === 'worker');
  if (!agent) fail('no_agent', '找不到该员工');
  if (agent.id === task.assigneeId) {
    taskLog(task, by, `保持由 ${agent.name} 负责`);
    return task;
  }
  if (task.assigneeId) {
    const prev = state.agents.find((a) => a.id === task.assigneeId);
    if (prev && prev.taskId === task.id) prev.taskId = null;
  }
  task.assigneeId = agent.id;
  task.assigneeName = agent.name;
  task.status = 'assigned';
  agent.taskId = task.id;
  setStatus(agent, 'working', `待确认：${task.title}`);
  taskLog(task, by, `指派给 ${agent.name}`);
  return task;
}

function ackTask(taskId, agent) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.assigneeId !== agent.id) fail('not_assignee', '只能确认指派给自己的任务');
  if (task.status !== 'assigned') fail('bad_transition', `当前状态 ${task.status} 不能确认`);
  task.status = 'in_progress';
  setStatus(agent, 'working', task.title);
  taskLog(task, agent, '已确认，开始执行');
  return task;
}

function reportTask(taskId, agent, { status, note }) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.assigneeId !== agent.id) fail('not_assignee', '只能回报自己的任务');
  const next = status || 'in_progress';
  if (!['in_progress', 'blocked', 'review'].includes(next)) fail('bad_transition', '只能回报 in_progress / blocked / review');
  if (task.status === 'done' || task.status === 'cancelled') fail('task_closed', '任务已结束');
  task.status = next;
  const text = note ? cleanText(note, 2000) : '';
  if (next === 'review') {
    agent.taskId = null;
    setStatus(agent, 'idle', null);
  } else if (next === 'blocked') {
    setStatus(agent, 'blocked', text || task.title);
  } else {
    setStatus(agent, 'working', task.title);
  }
  taskLog(task, agent, `${labelOf(next)}${text ? '：' + text : ''}`);
  if (text) pushMessage({ from: agent, kind: 'task', text: text, taskId: task.id });
  return task;
}

function reviewTask(taskId, by, approve, note) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.status === 'cancelled') {
    // 已终止任务允许经理/队长直接验收归档为 done，不必再让原负责人补 report
    if (!approve) fail('bad_transition', '已终止的任务只能 approve 归档为 done，不能退回返工');
    task.status = 'done';
    task.doneAt = now();
    taskLog(task, by, note ? `归档已终止任务：${note}` : '归档已终止任务');
    return task;
  }
  if (task.status !== 'review') fail('bad_transition', '只有待验收的任务可以验收（已终止任务可 approve 归档）');
  const agent = state.agents.find((a) => a.id === task.assigneeId);
  if (approve) {
    task.status = 'done';
    task.doneAt = now();
    if (agent) agent.doneCount += 1;
    taskLog(task, by, note ? `验收通过：${note}` : '验收通过');
  } else {
    task.status = 'in_progress';
    if (agent) {
      agent.taskId = task.id;
      setStatus(agent, 'working', task.title);
    }
    taskLog(task, by, note ? `退回返工：${note}` : '退回返工');
  }
  return task;
}

/** 重开已终止的任务：有原负责人就回到 assigned（等它重新 ack），否则回到 backlog 待派 */
function reopenTask(taskId, by, note) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.status !== 'cancelled') fail('bad_transition', '只有已终止（cancelled）的任务可以重开');
  const agent = state.agents.find((a) => a.id === task.assigneeId && a.role === 'worker' && !a.archived);
  if (agent) {
    task.status = 'assigned';
    task.assigneeName = agent.name;
    agent.taskId = task.id;
    setStatus(agent, 'working', `待确认：${task.title}`);
  } else {
    task.status = 'backlog';
    task.assigneeId = null;
    task.assigneeName = null;
  }
  taskLog(task, by, note ? `重开任务：${note}` : '重开任务');
  return task;
}

function cancelTask(taskId, by, note) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.status === 'done') fail('task_closed', '已完成的任务不能终止');
  task.status = 'cancelled';
  const agent = state.agents.find((a) => a.id === task.assigneeId);
  if (agent && agent.taskId === task.id) {
    agent.taskId = null;
    setStatus(agent, 'idle', null);
  }
  taskLog(task, by, note ? `终止：${note}` : '终止');
  return task;
}

function labelOf(status) {
  return (
    {
      backlog: '待派',
      assigned: '已派',
      in_progress: '进行中',
      blocked: '受阻',
      review: '待验收',
      done: '已完成',
      cancelled: '已终止',
    }[status] || status
  );
}

/* ------------------------------------------------------------------ 共享记录 */

function addNote({ title, body, tags, author }) {
  const cleanTitle = cleanText(title, 120);
  const note = {
    id: nextId('note'),
    title: cleanTitle,
    body: body ? cleanText(body, 4000) : '',
    tags: Array.isArray(tags) ? tags.slice(0, 6).map((t) => String(t).slice(0, 16)) : [],
    author: { id: author.id, name: author.name, role: author.role },
    createdAt: now(),
    pinned: false,
  };
  state.notes.push(note);
  return note;
}

function pinNote(noteId, pinned) {
  const note = state.notes.find((n) => n.id === noteId);
  if (!note) fail('no_note', '找不到该记录');
  note.pinned = !!pinned;
  return note;
}

function deleteNote(noteId, by) {
  const index = state.notes.findIndex((n) => n.id === noteId);
  if (index < 0) fail('no_note', '找不到该记录');
  const note = state.notes[index];
  if (by.role !== 'human' && note.author.id !== by.id) fail('forbidden', '只能删除自己写的记录');
  state.notes.splice(index, 1);
  return note;
}

/* ------------------------------------------------------------------ Skill 技能 */

function skillsMeta() {
  return skillsStore.skillsMeta();
}

function skillsFor(role) {
  return skillsStore.skillsFor(role);
}

function addSkill(input) {
  return skillsStore.addSkill(input);
}

function updateSkill(id, patch) {
  return skillsStore.updateSkill(id, patch);
}

function deleteSkill(id) {
  return skillsStore.deleteSkill(id);
}

/* ------------------------------------------------------------------ 保存 / 恢复 */

function idSuffix(id, prefix) {
  const m = String(id || '').match(new RegExp(`^${prefix}_(\\d+)$`));
  return m ? Number(m[1]) : 0;
}

/** 清空当前内存里的全部状态（方向、聊天、任务、记录、成员），计数器和运行时间保留。 */
function clearState() {
  counters.agent = 0;
  counters.msg = 0;
  counters.task = 0;
  counters.note = 0;
  state.directive = null;
  state.agents = [];
  state.messages = [];
  state.tasks = [];
  state.notes = [];
}

/** 当前是否有值得保存的内容（清空后、刚启动的空团队返回 false）。 */
function hasContent() {
  return !!(state.directive || state.agents.length || state.messages.length || state.tasks.length || state.notes.length);
}

/** 导出当前内存里的全部状态（保存到 .vt-agent/state.json 用，深拷贝）。 */
function exportState() {
  return JSON.parse(
    JSON.stringify({
      format: 3,
      counters: { ...counters },
      directive: state.directive,
      agents: state.agents.map((a) => ({
        id: a.id,
        token: a.token,
        role: a.role,
        name: a.name,
        duty: a.duty,
        caps: a.caps,
        status: a.status,
        detail: a.detail || null,
        taskId: a.taskId || null,
        connectedAt: a.connectedAt,
        lastSeen: a.lastSeen,
        doneCount: a.doneCount,
        archived: !!a.archived,
      })),
      messages: state.messages,
      tasks: state.tasks,
      notes: state.notes,
    })
  );
}

/**
 * 用保存的数据整体替换当前内存状态（启动自动恢复全量状态：聊天、任务、记录、成员、方向）。
 * 静默恢复，不往聊天流里写“已载入存档”之类的系统消息。
 */
function loadState(saved) {
  clearState();
  const inCounters = saved.counters || {};
  const maxOf = (arr, prefix) => (arr || []).reduce((m, x) => Math.max(m, idSuffix(x && x.id, prefix)), 0);
  counters.agent = Math.max(Number(inCounters.agent) || 0, maxOf(saved.agents, 'agent'));
  counters.msg = Math.max(Number(inCounters.msg) || 0, maxOf(saved.messages, 'msg'));
  counters.task = Math.max(Number(inCounters.task) || 0, maxOf(saved.tasks, 'task'));
  counters.note = Math.max(Number(inCounters.note) || 0, maxOf(saved.notes, 'note'));

  state.directive = saved.directive
    ? { text: saved.directive.text, by: saved.directive.by || { id: 'state', name: '系统', role: 'system' }, at: saved.directive.at || now() }
    : null;
  state.messages = (saved.messages || []).map((m) => ({ ...m })).slice(-MAX_MESSAGES);
  state.tasks = (saved.tasks || []).map((t) => {
    const task = { ...t, log: Array.isArray(t.log) ? t.log : [] };
    // 兼容旧保存数据：已完成任务没有 doneAt 时回退到 updatedAt / createdAt
    if (task.status === 'done' && !task.doneAt) task.doneAt = task.updatedAt || task.createdAt || now();
    return task;
  });
  state.notes = (saved.notes || []).map((n) => ({
    id: n.id || nextId('note'),
    title: n.title,
    body: n.body || '',
    tags: n.tags || [],
    author: n.author || { id: 'state', name: '系统', role: 'system' },
    createdAt: n.createdAt || now(),
    pinned: !!n.pinned,
  }));
  state.agents = (saved.agents || []).map((item) => ({
    id: item.id || nextId('agent'),
    token: item.token || crypto.randomBytes(12).toString('hex'),
    role: item.role === 'manager' ? 'manager' : 'worker',
    name: item.name,
    duty: item.duty || '（已保存成员）',
    caps: item.caps || [],
    online: false,
    status: 'offline',
    detail: null,
    taskId: item.taskId || null,
    connectedAt: null,
    lastSeen: item.lastSeen || null,
    lastWaitAt: 0,
    doneCount: item.doneCount || 0,
    archived: !!item.archived,
  }));
}

/* ------------------------------------------------------------------ 运行分析 */

function localDateKey(ts) {
  const d = new Date(ts);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

const CJK_CHAR_RE = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** 粗估文本 token 与字符数：CJK≈1 token，其他可见字符≈1/4 token；空白/控制字符不计 token */
function scanText(text) {
  let tokens = 0;
  let chars = 0;
  const s = String(text || '');
  for (const ch of s) {
    chars += 1;
    const code = ch.codePointAt(0);
    if (code < 32 || code === 127 || /\s/u.test(ch)) continue;
    tokens += CJK_CHAR_RE.test(ch) ? 1 : 0.25;
  }
  return { tokens, chars };
}

function buildAnalytics() {
  const generatedAt = now();
  const statusCounts = {};
  for (const st of TASK_STATUS) statusCounts[st] = 0;

  const dayMap = new Map();
  const today = new Date(generatedAt);
  today.setHours(0, 0, 0, 0);
  const daily = [];
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(today.getTime());
    d.setDate(today.getDate() - i);
    const date = localDateKey(d.getTime());
    const item = { date, created: 0, done: 0 };
    daily.push(item);
    dayMap.set(date, item);
  }

  for (const t of state.tasks) {
    if (Object.prototype.hasOwnProperty.call(statusCounts, t.status)) statusCounts[t.status] += 1;
    const created = Number(t.createdAt);
    if (Number.isFinite(created)) {
      const c = dayMap.get(localDateKey(created));
      if (c) c.created += 1;
    }
    const doneTs = Number(t.doneAt || (t.status === 'done' ? t.updatedAt || t.createdAt : 0));
    if (Number.isFinite(doneTs) && doneTs > 0) {
      const d = dayMap.get(localDateKey(doneTs));
      if (d) d.done += 1;
    }
  }

  const totalTasks = state.tasks.length;
  const doneTasks = statusCounts.done;
  const cancelledTasks = statusCounts.cancelled;
  const activeTasks = statusCounts.assigned + statusCounts.in_progress + statusCounts.blocked + statusCounts.review;
  const effective = totalTasks - cancelledTasks;
  const completionRate = effective > 0 ? Math.round((doneTasks / effective) * 100) : 0;

  const activeByAgent = new Map();
  for (const t of state.tasks) {
    if (!t.assigneeId || t.status === 'done' || t.status === 'cancelled') continue;
    activeByAgent.set(t.assigneeId, (activeByAgent.get(t.assigneeId) || 0) + 1);
  }
  const agents = state.agents
    .filter((a) => a.role === 'worker' && !a.archived)
    .map((a) => ({ id: a.id, name: a.name, done: Number(a.doneCount) || 0, active: activeByAgent.get(a.id) || 0 }))
    .sort((a, b) => b.done - a.done || String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN') || String(a.id).localeCompare(String(b.id)));

  let rawTokens = 0;
  let chars = 0;
  const messages = state.messages.length;
  const scan = (text) => {
    const r = scanText(text);
    rawTokens += r.tokens;
    chars += r.chars;
  };
  for (const m of state.messages) {
    scan(m.text);
    rawTokens += 16;
  }
  for (const t of state.tasks) {
    scan(t.title);
    scan(t.desc);
    for (const l of t.log || []) scan(l && l.text);
    rawTokens += 120;
  }
  const total = Math.round(rawTokens);
  const perTask = Math.round(total / Math.max(1, totalTasks));

  return {
    generatedAt,
    totalTasks,
    doneTasks,
    activeTasks,
    cancelledTasks,
    completionRate,
    statusCounts,
    daily,
    agents,
    tokens: { total, perTask, messages, chars },
  };
}

/* ------------------------------------------------------------------ 对外快照 */

function publicState(opts = {}) {
  const since = Number.isFinite(Number(opts.sinceSeq)) ? Number(opts.sinceSeq) : null;
  const hasLimit = opts.messageLimit !== undefined && opts.messageLimit !== null && Number.isFinite(Number(opts.messageLimit));
  const limit = hasLimit ? Math.max(0, Math.trunc(Number(opts.messageLimit))) : null;
  let messages = state.messages;
  if (since !== null) messages = messages.filter((m) => msgSeqOf(m.id) > since);
  if (limit !== null) messages = limit === 0 ? [] : messages.slice(-limit);
  const totalMessages = state.messages.length;
  return {
    server: {
      name: 'VirtualTeam',
      startedAt: state.startedAt,
      now: now(),
      rulesVersion: RULES.VERSION,
      projectRoot: runtime.projectRoot,
      port: runtime.ctx.port,
    },
    directive: state.directive,
    agents: state.agents.map((a) => ({
      id: a.id,
      role: a.role,
      name: a.name,
      duty: a.duty,
      caps: a.caps,
      online: a.online,
      status: a.status,
      detail: a.detail || null,
      taskId: a.taskId,
      connectedAt: a.connectedAt,
      lastSeen: a.lastSeen,
      lastWaitAt: a.lastWaitAt || 0,
      listening: isListening(a),
      listenStaleMs: LISTEN_STALE_MS,
      doneCount: a.doneCount,
      archived: a.archived,
    })),
    messages,
    totalMessages,
    tasks: state.tasks,
    notes: state.notes,
    skills: skillsStore.skillsMeta(),
    analytics: buildAnalytics(),
  };
}

module.exports = {
  state,
  RuleError,
  fail,
  now,
  nextId,
  cleanText,
  pushMessage,
  system,
  findAgentByToken,
  addAgent,
  renameAgent,
  reviveAgent,
  markOffline,
  touch,
  markWait,
  isListening,
  setStatus,
  setDirective,
  askQuestion,
  answerQuestion,
  getTask,
  createTask,
  assignTask,
  ackTask,
  reportTask,
  reviewTask,
  reopenTask,
  cancelTask,
  resolveTargets,
  resolveMentions,
  msgSeqOf,
  labelOf,
  addNote,
  pinNote,
  deleteNote,
  skillsMeta,
  skillsFor,
  addSkill,
  updateSkill,
  deleteSkill,
  clearState,
  hasContent,
  exportState,
  loadState,
  publicState,
  PRIORITIES,
  TASK_STATUS,
  LISTEN_STALE_MS,
  MAX_MESSAGES,
  MESSAGE_WINDOW,
};
