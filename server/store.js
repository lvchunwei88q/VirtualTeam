'use strict';

const crypto = require('node:crypto');
const RULES = require('./rules');
const runtime = require('./runtime');

const PRIORITIES = ['low', 'normal', 'high'];
const TASK_STATUS = ['backlog', 'assigned', 'in_progress', 'blocked', 'review', 'done', 'cancelled'];
/** 超过这么久没上报 listening（vt wait）就显示为“未监听” */
const LISTEN_STALE_MS = 60000;
const MAX_MESSAGES = 500;

/** 全内存状态：进程退出即清零，重启是全新会话 */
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

function pushMessage({ from, kind = 'text', text, options, answer, taskId, mentions }) {
  const msg = {
    id: nextId('msg'),
    ts: now(),
    kind,
    from: { id: from.id, name: from.name, role: from.role },
    text,
    options: Array.isArray(options) && options.length ? options.slice(0, 6).map((o) => String(o).slice(0, 40)) : null,
    answer: answer ?? null,
    taskId: taskId ?? null,
    mentions: Array.isArray(mentions) ? mentions.slice(0, 6).map(String) : [],
  };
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

/** 名字是否已被占用：只看在册的真实成员（存档索引 archived 不占名），self 用于改名时排除自己 */
function nameTaken(name, self) {
  return state.agents.some((a) => a !== self && !a.archived && a.name === name);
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
}

function markOffline(agent) {
  agent.online = false;
  agent.status = 'offline';
  agent.lastSeen = now();
}

function touch(agent) {
  agent.lastSeen = now();
}

/** AI 上报“我正在 wait 等待”（由官方接入器 vt-agent/vt.js 自动发送） */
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
  if (task.status !== 'review') fail('bad_transition', '只有待验收的任务可以验收');
  const agent = state.agents.find((a) => a.id === task.assigneeId);
  if (approve) {
    task.status = 'done';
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

/* ------------------------------------------------------------------ 快照 */

function idSuffix(id, prefix) {
  const m = String(id || '').match(new RegExp(`^${prefix}_(\\d+)$`));
  return m ? Number(m[1]) : 0;
}

/** 导出当前内存里的全部状态（存档用，深拷贝）。 */
function exportSnapshot() {
  return JSON.parse(
    JSON.stringify({
      format: 2,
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

/** 用存档整体替换当前内存状态（全量恢复：聊天、任务、记录、成员、方向）。 */
function loadSnapshot(snapshot) {
  const inCounters = snapshot.counters || {};
  const maxOf = (arr, prefix) => (arr || []).reduce((m, x) => Math.max(m, idSuffix(x && x.id, prefix)), 0);
  counters.agent = Math.max(Number(inCounters.agent) || 0, maxOf(snapshot.agents, 'agent'));
  counters.msg = Math.max(Number(inCounters.msg) || 0, maxOf(snapshot.messages, 'msg'));
  counters.task = Math.max(Number(inCounters.task) || 0, maxOf(snapshot.tasks, 'task'));
  counters.note = Math.max(Number(inCounters.note) || 0, maxOf(snapshot.notes, 'note'));

  state.directive = snapshot.directive
    ? { text: snapshot.directive.text, by: snapshot.directive.by || { id: 'snapshot', name: '存档', role: 'system' }, at: snapshot.directive.at || now() }
    : null;
  state.messages = (snapshot.messages || []).map((m) => ({ ...m })).slice(-MAX_MESSAGES);
  state.tasks = (snapshot.tasks || []).map((t) => ({ ...t, log: Array.isArray(t.log) ? t.log : [] }));
  state.notes = (snapshot.notes || []).map((n) => ({
    id: n.id || nextId('note'),
    title: n.title,
    body: n.body || '',
    tags: n.tags || [],
    author: n.author || { id: 'snapshot', name: '存档', role: 'system' },
    createdAt: n.createdAt || now(),
    pinned: !!n.pinned,
  }));
  state.agents = (snapshot.agents || []).map((item) => ({
    id: item.id || nextId('agent'),
    token: item.token || crypto.randomBytes(12).toString('hex'),
    role: item.role === 'manager' ? 'manager' : 'worker',
    name: item.name,
    duty: item.duty || '（存档成员）',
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
  system(
    `已载入存档「${snapshot.label}」：${state.messages.length} 条聊天、${state.tasks.length} 个任务、${state.notes.length} 条记录、${state.agents.length} 位成员已全部恢复。`
  );
}

/* ------------------------------------------------------------------ 对外快照 */

function publicState() {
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
    messages: state.messages,
    tasks: state.tasks,
    notes: state.notes,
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
  cancelTask,
  labelOf,
  addNote,
  pinNote,
  deleteNote,
  exportSnapshot,
  loadSnapshot,
  publicState,
  PRIORITIES,
  TASK_STATUS,
  LISTEN_STALE_MS,
};
