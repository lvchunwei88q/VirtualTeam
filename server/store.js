'use strict';

const crypto = require('node:crypto');
const RULES = require('./rules');
const runtime = require('./runtime');
const skillsStore = require('./skills');

const PRIORITIES = ['low', 'normal', 'high'];
const TASK_STATUS = ['backlog', 'assigned', 'in_progress', 'blocked', 'review', 'done', 'cancelled'];
const RISK_LEVELS = ['L1', 'L2', 'L3'];
const TASK_RIGOR_KEYS = ['loose', 'standard', 'strict', 'extreme'];
const DEFAULT_TASK_RIGOR = 'standard';
const TASK_RIGOR_OPTIONS = [
  {
    key: 'loose',
    label: '宽松',
    desc: '经理派发→执行→经理大体确认即可完成，不强制独立审核/测试/CI，提交可用简要说明',
  },
  {
    key: 'standard',
    label: '标准',
    desc: '默认档；执行者提交或经理直接验收即可完成，较复杂任务可按需独立审核/测试/CI',
  },
  {
    key: 'strict',
    label: '严谨',
    desc: '必须完成执行提交与独立审核通过后由经理验收，不强制测试/CI；L3 仍需队长终审',
  },
  {
    key: 'extreme',
    label: '极致',
    desc: '必须完成执行提交→独立审核→测试→CI→经理验收→队长终审，任何角色不能跳过门禁',
  },
];
const CHECK_NAMES = ['self', 'review', 'test', 'ci'];
const CHECK_STATUSES = ['pending', 'in_progress', 'pass', 'fail'];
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

/** 状态代次：区分“同一存档/重启”和“清空后重新从 msg_1 计数”，供接入器判断游标是否失效 */
function newEpoch() {
  return Date.now().toString(36) + '-' + crypto.randomBytes(4).toString('hex');
}

/** 全内存状态：进程退出即清零；可保存到 .vt-agent/state.json，下次启动自动恢复 */
const state = {
  startedAt: Date.now(),
  epoch: newEpoch(), // 状态代次：清空数据或首次加载无 epoch 的旧存档时更换
  hasEverConnectedAgent: false, // 是否曾有 AI 成员成功接入（持久标记；与当前在线人数无关）
  directive: null, // { text, by, at }
  agents: [], // AI 成员（不含人类）
  messages: [], // 聊天/系统/提问消息
  tasks: [],
  notes: [],
  settings: {
    taskRigor: DEFAULT_TASK_RIGOR,
  },
  settingsTouched: false,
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

/** 单行摘要：压缩空白并截断，用于消息/事件里避免回显整段 desc/note */
function previewText(value, max = 120) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/* ------------------------------------------------------------------ 消息 */

const HUMAN_WORDS = ['human', '队长', '人类'];
const ALL_WORDS = ['all', '所有人', '全体'];

function isHumanWord(ref) {
  const s = String(ref ?? '').trim().replace(/^@+/, '');
  return HUMAN_WORDS.includes(s) || HUMAN_WORDS.includes(s.toLowerCase());
}

/** 队长直发引用：固定词 human/队长/人类，或任何 human_xxx 账号 id */
function isHumanRef(ref) {
  const s = String(ref ?? '').trim().replace(/^@+/, '');
  if (!s) return false;
  if (isHumanWord(s)) return true;
  return /^human_[0-9a-z._-]+$/i.test(s);
}

/**
 * 成员引用解析：优先精确 agent id，其次精确名字；同名时优先在线且未归档成员。
 * opts.onlineOnly 时只返回在线且未归档成员（@ 提及绝不命中原旧离线成员）。
 */
function resolveAgentByRef(ref, opts = {}) {
  const s = String(ref ?? '').trim().replace(/^@+/, '');
  if (!s) return null;
  const byId = state.agents.find((a) => a.id === s);
  if (byId) {
    if (opts.onlineOnly && (!byId.online || byId.archived)) return null;
    return byId;
  }
  const sameName = state.agents.filter((a) => a.name === s);
  if (!sameName.length) return null;
  if (opts.onlineOnly) {
    const online = sameName.filter((a) => a.online && !a.archived);
    return online.length ? online[online.length - 1] : null;
  }
  return sameName.find((a) => a.online && !a.archived) || sameName[sameName.length - 1];
}

/** 定向投递目标：成员 agent id / 精确名字 / human（队长）；返回 agent id 或 'human' 列表 */
function resolveTargets(to) {
  const arr = Array.isArray(to) ? to : to !== undefined && to !== null && to !== '' ? [to] : [];
  const out = [];
  for (const raw of arr.slice(0, 12)) {
    const s = String(raw ?? '').trim().replace(/^@+/, '');
    if (!s) continue;
    if (isHumanRef(s)) {
      if (!out.includes('human')) out.push('human');
      continue;
    }
    const a = resolveAgentByRef(s);
    if (!a) fail('no_agent', `to 找不到成员：${s}（请用成员 agent id、完整名字，或 human/队长 发给队长）`);
    if (!out.includes(a.id)) out.push(a.id);
  }
  return out;
}

function mentionBoundaryOk(next) {
  return !next || !/[A-Za-z0-9_-]/.test(next);
}

function bodyHasAtWord(body, word, flags = '') {
  const esc = String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('@' + esc + '(?![A-Za-z0-9_-])', flags).test(body);
}

/**
 * 结构化 @：显式 mentions + 正文里的 @名字/@agent_id/@队长 都解析成精确 mentionIds。
 * 规则：完整名字精确匹配优先；正文按 @ 位置做最长匹配；前缀匹配只命中在线且未归档成员；
 * 支持按 agent id 点名；旧离线/归档成员绝不进入 mentionIds；mentions/mentionIds 去重。
 */
function resolveMentions(mentions, text) {
  const names = [];
  const ids = [];
  let human = false;
  const addName = (name) => {
    if (name && !names.includes(name)) names.push(name);
  };
  const addId = (id) => {
    if (id && !ids.includes(id)) ids.push(id);
  };
  const addAgent = (a) => {
    if (!a) return;
    addId(a.id);
    addName(a.name);
  };
  const addAll = () => addId('*');
  const addHuman = (label) => {
    human = true;
    addId('human');
    addName(label || '队长');
  };
  const list = Array.isArray(mentions) ? mentions : mentions !== undefined && mentions !== null && mentions !== '' ? [mentions] : [];
  for (const raw of list.slice(0, 12)) {
    const s = String(raw ?? '').trim().replace(/^@+/, '');
    if (!s) continue;
    if (ALL_WORDS.includes(s) || ALL_WORDS.includes(s.toLowerCase())) {
      addAll();
      continue;
    }
    if (isHumanRef(s)) {
      addHuman(isHumanWord(s) ? s : '队长');
      continue;
    }
    const a = resolveAgentByRef(s, { onlineOnly: true });
    if (a) addAgent(a);
    // 未匹配到在线成员的显式提及不写入 mentions/mentionIds，避免旧名字幽灵唤醒
  }
  const body = String(text || '');
  if (body.includes('@')) {
    if (/@(所有人|全体|all)(?![A-Za-z0-9_-])/i.test(body)) addAll();
    if (bodyHasAtWord(body, '队长')) addHuman('队长');
    if (bodyHasAtWord(body, '人类')) addHuman('人类');
    if (bodyHasAtWord(body, 'human', 'i')) addHuman('human');
    // 按 agent id 点名：@agent_9
    const idRe = /@(agent_\d+)(?![A-Za-z0-9_-])/gi;
    let m;
    while ((m = idRe.exec(body))) {
      const a = resolveAgentByRef(m[1], { onlineOnly: true });
      if (a) addAgent(a);
    }
    // 正文 @名字：只在每个 @ 位置取最长匹配（在线且未归档成员），天然避免前缀短名重复命中
    const candidates = state.agents
      .filter((a) => a.online && !a.archived && a.name)
      .sort((a, b) => b.name.length - a.name.length || String(a.id).localeCompare(String(b.id)));
    if (candidates.length) {
      for (let i = 0; i < body.length; i += 1) {
        if (body[i] !== '@') continue;
        const rest = body.slice(i + 1);
        for (const a of candidates) {
          if (rest.startsWith(a.name) && mentionBoundaryOk(rest[a.name.length])) {
            addAgent(a);
            break;
          }
        }
      }
    }
  }
  return { names, ids, human };
}

function pushMessage({ from, kind = 'text', text, options, answer, taskId, mentions, to, replyTo }) {
  const resolved = resolveMentions(mentions, kind === 'text' ? text : '');
  const targets = resolveTargets(to);
  if (resolved.human && !targets.includes('human')) targets.push('human');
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
  state.hasEverConnectedAgent = true;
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
      if (t.reviewer && t.reviewer.id === agent.id) t.reviewer.name = finalName;
      if (t.checks) {
        for (const k of CHECK_NAMES) {
          const c = t.checks[k];
          if (c && c.by && c.by.id === agent.id) c.by.name = finalName;
          if (c && c.reviewerId === agent.id) c.reviewerName = finalName;
        }
      }
      for (const s of t.stageHistory || []) {
        if (s && s.actor && s.actor.id === agent.id) s.actor.name = finalName;
      }
      for (const d of t.defects || []) {
        if (d && d.by && d.by.id === agent.id) d.by.name = finalName;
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
  state.hasEverConnectedAgent = true;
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
  const clean = cleanText(text, 8000);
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

/* ---------------------------------------------- 严格审核流程辅助（字段/门禁/证据） */

let stageSeq = 0;

function actorInfo(x) {
  return { id: x.id, name: x.name, role: x.role };
}

function normalizeAcceptanceCriteria(raw) {
  let arr = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'string') arr = raw.split(/\r?\n|[;；]+/);
  else if (raw !== undefined && raw !== null && raw !== '') arr = [raw];
  return arr
    .map((s) => String(s ?? '').trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((s) => s.slice(0, 500));
}

function normalizeRiskLevel(raw) {
  const s = String(raw ?? '').trim().toUpperCase();
  if (!s) return 'L2';
  if (!RISK_LEVELS.includes(s)) fail('bad_risk_level', 'riskLevel 只能是 L1 / L2 / L3（默认 L2）');
  return s;
}

function normalizeRiskLevelSafe(raw) {
  const s = String(raw ?? '').trim().toUpperCase();
  return RISK_LEVELS.includes(s) ? s : 'L2';
}

function normalizeTaskRigor(raw, opts = {}) {
  const bad = () =>
    fail('bad_task_rigor', 'taskRigor 必须是字符串：loose / standard / strict / extreme（宽松 / 标准 / 严谨 / 极致）');
  if (raw === undefined || raw === null) {
    if (opts.allowDefault) return normalizeTaskRigorSafe(state.settings && state.settings.taskRigor) || DEFAULT_TASK_RIGOR;
    bad();
  }
  if (typeof raw !== 'string') bad();
  const s = raw.trim().toLowerCase();
  if (!s) {
    if (opts.allowDefault) return normalizeTaskRigorSafe(state.settings && state.settings.taskRigor) || DEFAULT_TASK_RIGOR;
    fail('bad_task_rigor', 'taskRigor 只能是 loose / standard / strict / extreme（宽松 / 标准 / 严谨 / 极致）');
  }
  if (!TASK_RIGOR_KEYS.includes(s)) {
    fail('bad_task_rigor', `无效的 rigor「${raw.slice(0, 40)}」：只能是 loose / standard / strict / extreme（宽松 / 标准 / 严谨 / 极致）`);
  }
  return s;
}

function normalizeTaskRigorSafe(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  return TASK_RIGOR_KEYS.includes(s) ? s : null;
}

function taskRigorLabel(key) {
  const safe = normalizeTaskRigorSafe(key);
  const item = TASK_RIGOR_OPTIONS.find((o) => o.key === safe);
  return item ? item.label : '';
}

/** 公共设置快照：当前执行严谨程度 + 四档 key/label/简短说明 */
function settingsSnapshot() {
  const key = normalizeTaskRigorSafe(state.settings && state.settings.taskRigor) || DEFAULT_TASK_RIGOR;
  const current = TASK_RIGOR_OPTIONS.find((o) => o.key === key) || TASK_RIGOR_OPTIONS[1];
  return {
    taskRigor: key,
    taskRigorLabel: current.label,
    taskRigorDesc: current.desc,
    options: TASK_RIGOR_OPTIONS.map((o) => ({ key: o.key, label: o.label, desc: o.desc })),
  };
}

/** 设置全局任务执行严谨程度（HTTP POST /api/settings 使用） */
function setTaskRigor(raw) {
  const key = normalizeTaskRigor(raw);
  if (!state.settings || typeof state.settings !== 'object') state.settings = {};
  state.settings.taskRigor = key;
  state.settingsTouched = true;
  return settingsSnapshot();
}

function emptyCheck() {
  return { status: 'pending' };
}

function defaultChecks() {
  return { self: emptyCheck(), review: emptyCheck(), test: emptyCheck(), ci: emptyCheck() };
}

function normalizeCheckObj(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyCheck();
  const out = { ...raw };
  out.status = CHECK_STATUSES.includes(String(out.status || '')) ? String(out.status) : 'pending';
  return out;
}

function normalizeChecksSafe(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const name of CHECK_NAMES) out[name] = normalizeCheckObj(src[name]);
  return out;
}

function pushStage(task, entry) {
  if (!Array.isArray(task.stageHistory)) task.stageHistory = [];
  const round = entry.round !== undefined ? Number(entry.round) || 0 : Number(task.reviewRound) || 0;
  const item = {
    id: `stage_${++stageSeq}`,
    stage: entry.stage || 'plan',
    action: entry.action || '',
    actor: entry.actor ? actorInfo(entry.actor) : { id: 'system', name: '系统', role: 'system' },
    at: entry.at || now(),
    round,
    note: entry.note ? String(entry.note).slice(0, 300) : '',
  };
  if (entry.result !== undefined && entry.result !== null) item.result = String(entry.result);
  if (entry.gate) item.gate = String(entry.gate);
  const stageRigor = entry.rigor !== undefined ? normalizeTaskRigorSafe(entry.rigor) : normalizeTaskRigorSafe(task.rigor);
  if (stageRigor) item.rigor = stageRigor;
  task.stageHistory.push(item);
  if (task.stageHistory.length > 200) task.stageHistory.splice(0, task.stageHistory.length - 200);
  task.updatedAt = now();
  return item;
}

function normalizeEvidenceValue(v, max = 2000) {
  if (v === undefined || v === null || v === '') return '';
  if (Array.isArray(v)) {
    return v
      .map((x) => (typeof x === 'string' ? x : (() => { try { return JSON.stringify(x); } catch { return String(x); } })()))
      .filter(Boolean)
      .join('\n')
      .slice(0, max);
  }
  if (typeof v === 'string') return v.trim().slice(0, max);
  try {
    return JSON.stringify(v).slice(0, max);
  } catch {
    return String(v).slice(0, max);
  }
}

function splitLooseList(raw) {
  if (Array.isArray(raw)) return raw.map((s) => String(s ?? '').trim()).filter(Boolean);
  if (typeof raw === 'string') return raw.split(/\r?\n|[,，;；]+/).map((s) => s.trim()).filter(Boolean);
  return [];
}

/** 归一并校验 task.submit / task.report(review) 的证据，返回 { evidence, missing } */
function extractSubmitEvidence(payload = {}) {
  const outer = payload && typeof payload === 'object' ? payload : {};
  const src = outer.evidence && typeof outer.evidence === 'object' && !Array.isArray(outer.evidence) ? outer.evidence : outer;
  const changedFiles = splitLooseList(src.changedFiles ?? src.files ?? src.modifiedFiles ?? outer.changedFiles);
  const commit = String(src.commit ?? src.commitHash ?? outer.commit ?? '').trim();
  const sc = src.selfCheck && typeof src.selfCheck === 'object' && !Array.isArray(src.selfCheck) ? src.selfCheck : {};
  const command = String(sc.command ?? src.selfCheckCommand ?? outer.selfCheckCommand ?? src.command ?? '').trim();
  const exitRaw = sc.exitCode !== undefined ? sc.exitCode : src.selfCheckExitCode !== undefined ? src.selfCheckExitCode : outer.selfCheckExitCode !== undefined ? outer.selfCheckExitCode : src.exitCode;
  const exitCode = exitRaw === undefined || exitRaw === null || exitRaw === '' ? NaN : Number(exitRaw);
  const outputSummary = String(
    sc.outputSummary ?? sc.output ?? src.selfCheckOutput ?? outer.selfCheckOutput ?? src.selfCheckOutputSummary ?? src.outputSummary ?? ''
  ).trim();
  const testResults = normalizeEvidenceValue(src.testResults ?? src.testResult ?? src.tests ?? outer.testResults);
  const uiEvidence = normalizeEvidenceValue(src.uiEvidence ?? src.screenshots ?? src.uiScreenshots ?? outer.uiEvidence);
  const apiEvidence = normalizeEvidenceValue(src.apiEvidence ?? src.apiResponses ?? src.apiResponse ?? outer.apiEvidence);
  const riskRollback = String(src.riskRollback ?? src.risk ?? src.rollback ?? src.riskAndRollback ?? outer.riskRollback ?? '').trim();

  const missing = [];
  if (!changedFiles.length) missing.push('changedFiles');
  if (!commit) missing.push('commit');
  if (!command) missing.push('selfCheck.command');
  if (!Number.isFinite(exitCode)) missing.push('selfCheck.exitCode');
  if (!outputSummary) missing.push('selfCheck.outputSummary');
  if (!testResults) missing.push('testResults');
  if (!uiEvidence && !apiEvidence) missing.push('uiEvidence/apiEvidence');
  if (!riskRollback) missing.push('riskRollback');

  const evidence = {
    changedFiles,
    commit,
    selfCheck: { command, exitCode: Number.isFinite(exitCode) ? exitCode : null, outputSummary: outputSummary.slice(0, 2000) },
    testResults,
    uiEvidence,
    apiEvidence,
    riskRollback: riskRollback.slice(0, 2000),
  };
  return { evidence, missing };
}

/** 轻量证据判断：标准档至少要有一段简要说明或任意可追溯证据内容；宽松档可为空 */
function hasTraceableSubmitContent(payload, evidence) {
  const p = payload && typeof payload === 'object' ? payload : {};
  if (String(p.note ?? '').trim()) return true;
  if (!evidence || typeof evidence !== 'object') return false;
  if (Array.isArray(evidence.changedFiles) && evidence.changedFiles.length) return true;
  if (evidence.commit || evidence.testResults || evidence.uiEvidence || evidence.apiEvidence || evidence.riskRollback) return true;
  if (evidence.selfCheck && (evidence.selfCheck.command || evidence.selfCheck.outputSummary || Number.isFinite(evidence.selfCheck.exitCode))) return true;
  return false;
}

function normalizeIssues(raw) {
  const arr = Array.isArray(raw) ? raw : raw !== undefined && raw !== null && raw !== '' ? [raw] : [];
  return arr
    .map((x) => {
      if (typeof x === 'string') return { file: '', line: 0, issue: x.trim().slice(0, 1000) };
      if (!x || typeof x !== 'object') return null;
      const lineNum = x.line !== undefined && x.line !== null && x.line !== '' ? Number(x.line) : 0;
      const out = {
        file: String(x.file ?? x.path ?? x.filename ?? '').trim().slice(0, 300),
        line: Number.isFinite(lineNum) ? Math.trunc(lineNum) : 0,
        issue: String(x.issue ?? x.problem ?? x.message ?? x.desc ?? x.description ?? '').trim().slice(0, 1000),
      };
      if (x.severity) out.severity = String(x.severity).slice(0, 20);
      return out;
    })
    .filter(Boolean);
}

function defectItemCount(defects) {
  return (Array.isArray(defects) ? defects : []).reduce((n, d) => n + (Array.isArray(d && d.items) ? d.items.length : 0), 0);
}

/** 检查任务是否满足门禁；新任务按 rigor 四档判定，旧任务/legacy 保持原 riskLevel 规则 */
function gateMissing(task) {
  const c = normalizeChecksSafe(task.checks);
  const rigor = normalizeTaskRigorSafe(task.rigor);
  if (rigor) {
    const missing = [];
    if (rigor === 'extreme') {
      if (c.self.status !== 'pass') missing.push('self');
      if (c.review.status !== 'pass') missing.push('review');
      if (c.test.status !== 'pass') missing.push('test');
      if (c.ci.status !== 'pass') missing.push('ci');
      if (!task.humanApproved) missing.push('humanApproved');
      return missing;
    }
    if (rigor === 'strict') {
      if (c.self.status !== 'pass') missing.push('self');
      if (c.review.status !== 'pass') missing.push('review');
      if (task.riskLevel === 'L3' && !task.humanApproved) missing.push('humanApproved');
      return missing;
    }
    // standard / loose：审核/测试/CI 门禁放宽；仅保留 riskLevel=L3 的队长终审要求
    if (task.riskLevel === 'L3' && !task.humanApproved) missing.push('humanApproved');
    return missing;
  }
  const risk = task.riskLevel || 'L2';
  const missing = [];
  if (c.self.status !== 'pass') missing.push('self');
  if (risk === 'L1') {
    if (c.test.status !== 'pass' && c.ci.status !== 'pass') missing.push('test/ci');
  } else {
    if (c.review.status !== 'pass') missing.push('review');
    if (c.test.status !== 'pass') missing.push('test');
    if (risk === 'L3') {
      if (c.ci.status !== 'pass') missing.push('ci');
      if (!task.humanApproved) missing.push('humanApproved');
    }
  }
  return missing;
}

function isTesterAgent(a) {
  const s = `${a.name || ''} ${a.duty || ''} ${(a.caps || []).join(' ')}`;
  return /测试|回归|test|qa|orion/i.test(s);
}

function isCiAgent(a) {
  const s = `${a.name || ''} ${a.duty || ''} ${(a.caps || []).join(' ')}`;
  return /(^|[^A-Za-z])ci([^A-Za-z]|$)|构建|发布|atlas/i.test(s);
}

function gateMatcher(gate) {
  return gate === 'test' ? isTesterAgent : isCiAgent;
}

/** 是否有对应门禁角色（测试/QA 或 CI）的 worker 在线 */
function gateSpecialistOnline(gate) {
  const match = gateMatcher(gate);
  return state.agents.some((a) => a.role === 'worker' && a.online && !a.archived && match(a));
}

/** task.verify.result 角色权限：仅对应门禁角色 worker 可提交；对应角色无人在线时经理可代行；其他 worker/human 不允许 */
function gateRoleAllowed(gate, by) {
  if (!by || by.role === 'human') return false;
  const match = gateMatcher(gate);
  if (by.role === 'worker') {
    const a = state.agents.find((x) => x.id === by.id && !x.archived);
    return !!(a && match(a));
  }
  if (by.role === 'manager') return !gateSpecialistOnline(gate);
  return false;
}

/** 提交验收时若对应测试/CI 不在线，向经理和队长发警告并记录 system 提示；返回警告文本或 null */
function warnMissingVerifiers(task) {
  const onlineWorkers = state.agents.filter((a) => a.role === 'worker' && a.online && !a.archived);
  const hasTest = onlineWorkers.some(isTesterAgent);
  const hasCi = onlineWorkers.some(isCiAgent);
  let missingLabel = '';
  const rigor = normalizeTaskRigorSafe(task.rigor);
  if (rigor) {
    // 新 rigor 任务只有极致档强制要求测试与 CI；其余档位提交时不警告缺少测试/CI
    if (rigor === 'extreme') {
      if (!hasTest && !hasCi) missingLabel = '测试/CI';
      else if (!hasTest) missingLabel = '测试';
      else if (!hasCi) missingLabel = 'CI';
    }
  } else if (task.riskLevel === 'L1') {
    if (!hasTest && !hasCi) missingLabel = '测试/CI';
  } else if (!hasTest && !hasCi) {
    missingLabel = '测试/CI';
  } else if (!hasTest) {
    missingLabel = '测试';
  } else if (task.riskLevel === 'L3' && !hasCi) {
    missingLabel = 'CI';
  }
  if (!missingLabel) return null;
  const text = `警告：任务「${task.title}」已提交验收，但当前没有${missingLabel} 人员在线，需经理亲自审核/测试`;
  system(text);
  const mgr = state.agents.find((a) => a.role === 'manager' && a.online && !a.archived);
  const to = mgr ? [mgr.id, 'human'] : ['human'];
  pushMessage({
    from: { id: 'system', name: '系统', role: 'system' },
    kind: 'task',
    text,
    taskId: task.id,
    to,
  });
  task.verifierWarning = { at: now(), missing: missingLabel, text };
  return text;
}

function createTask({ title, desc, assigneeId, priority, creator, acceptanceCriteria, riskLevel, rigor }) {
  const cleanTitle = cleanText(title, 120);
  const criteria = normalizeAcceptanceCriteria(acceptanceCriteria);
  if (!criteria.length) {
    fail('missing_acceptance_criteria', '创建任务必须填写 acceptanceCriteria（验收标准，可传字符串或字符串数组，不能为空）');
  }
  const risk = normalizeRiskLevel(riskLevel);
  const rigorKey = normalizeTaskRigor(rigor, { allowDefault: true });
  const rigorLabel = taskRigorLabel(rigorKey);
  // 先校验指派人，避免任务已入列表后 assignTask 抛错留下孤儿任务
  if (assigneeId && !state.agents.some((a) => a.id === assigneeId && a.role === 'worker')) {
    fail('no_agent', '找不到该员工（assigneeId 应是 agent id，见 state.agents）');
  }
  const created = now();
  const task = {
    id: nextId('task'),
    title: cleanTitle,
    desc: desc ? cleanText(desc, 2000) : '',
    acceptanceCriteria: criteria,
    riskLevel: risk,
    rigor: rigorKey,
    rigorLabel,
    checks: defaultChecks(),
    reviewer: null,
    reviewRound: 0,
    evidence: null,
    evidenceHistory: [],
    defects: [],
    gateHistory: [],
    humanApproved: false,
    humanApprovedBy: null,
    humanApprovedAt: null,
    strict: true,
    legacy: false,
    stageHistory: [],
    assigneeId: null,
    assigneeName: null,
    priority: PRIORITIES.includes(priority) ? priority : 'normal',
    status: 'backlog',
    createdBy: { id: creator.id, name: creator.name, role: creator.role },
    createdAt: created,
    updatedAt: created,
    log: [],
  };
  state.tasks.push(task);
  pushStage(task, {
    stage: 'plan',
    action: 'created',
    actor: creator,
    at: created,
    round: 0,
    rigor: rigorKey,
    note: `规划任务（${risk} · ${rigorLabel}/${rigorKey} 档）：目标 ${cleanTitle}；验收标准 ${criteria.length} 条`,
  });
  taskLog(task, creator, `创建任务（${rigorLabel}/${rigorKey} 档）`);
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
  if (task.strict) {
    pushStage(task, {
      stage: 'plan',
      action: 'assigned',
      actor: by,
      round: task.reviewRound || 0,
      note: `指派执行者：${agent.name}`,
      result: 'assigned',
    });
  }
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
  if (task.strict) {
    const round = (Number(task.reviewRound) || 0) + 1;
    pushStage(task, {
      stage: 'execute',
      action: 'started',
      actor: agent,
      round,
      note: `开始执行（第 ${round} 轮）`,
      result: 'in_progress',
    });
  }
  return task;
}

function reportTask(taskId, agent, { status, note, evidence, payload } = {}) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.assigneeId !== agent.id) fail('not_assignee', '只能回报自己的任务');
  const next = status || 'in_progress';
  if (!['in_progress', 'blocked', 'review'].includes(next)) fail('bad_transition', '只能回报 in_progress / blocked / review');
  if (task.status === 'done' || task.status === 'cancelled') fail('task_closed', '任务已结束');
  if (next === 'review') {
    // 保留 task.report 兼容，但提交验收必须走与 task.submit 相同的证据校验，不能绕过
    return submitTask(taskId, agent, payload || { evidence, note });
  }
  task.status = next;
  const text = note ? cleanText(note, 2000) : '';
  if (next === 'blocked') {
    setStatus(agent, 'blocked', text || task.title);
  } else {
    setStatus(agent, 'working', task.title);
  }
  taskLog(task, agent, `${labelOf(next)}${text ? '：' + text : ''}`);
  task.lastReport = {
    at: now(),
    by: { id: agent.id, name: agent.name, role: agent.role },
    status: next,
    noteLen: text.length,
    notePreview: previewText(text, 120),
  };
  return task;
}

/**
 * 执行者提交验收（task.submit）：按任务 rigor 档位校验证据，成功后进入 review。
 * 同时把自检记为 checks.self=pass，其余门禁重置为 pending，reviewRound 递增。
 * - loose：最轻证据，缺省不因 missing_evidence 卡死；
 * - standard：完整证据或可追溯的简要说明/轻量证据；
 * - strict/extreme/旧任务：必须完整结构化证据。
 */
function submitTask(taskId, agent, payload = {}) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.assigneeId !== agent.id) fail('not_assignee', '只能提交自己的任务');
  if (task.status === 'done' || task.status === 'cancelled') fail('task_closed', '任务已结束');
  if (task.status !== 'in_progress') fail('bad_transition', `当前状态 ${task.status} 不能提交验收（需先 ack 并处于 in_progress）`);
  const rigor = normalizeTaskRigorSafe(task.rigor);
  const safePayload = payload && typeof payload === 'object' ? payload : {};
  const { evidence, missing } = extractSubmitEvidence(safePayload);
  let evidenceTier = 'full';
  if (rigor === 'loose') {
    if (Number.isFinite(evidence.selfCheck.exitCode) && evidence.selfCheck.exitCode !== 0) {
      fail('self_check_failed', `自检命令退出码为 ${evidence.selfCheck.exitCode}，必须为 0 才能提交验收`);
    }
    if (missing.length) evidenceTier = 'minimal';
  } else if (rigor === 'standard') {
    if (Number.isFinite(evidence.selfCheck.exitCode) && evidence.selfCheck.exitCode !== 0) {
      fail('self_check_failed', `自检命令退出码为 ${evidence.selfCheck.exitCode}，必须为 0 才能提交验收`);
    }
    if (missing.length) {
      if (!hasTraceableSubmitContent(safePayload, evidence)) {
        fail(
          'missing_evidence',
          '标准档提交验收需至少提供简要说明（note）或任意轻量证据（改动文件/提交/自检输出/测试结果/接口返回/风险说明之一），以保证可追溯'
        );
      }
      evidenceTier = 'lightweight';
    }
  } else {
    if (missing.length) {
      fail(
        'missing_evidence',
        `提交验收缺少必要证据：${missing.join('、')}。必须包含改动文件/commit、自检命令+退出码+输出摘要、测试结果、UI 截图或接口返回、风险与回滚说明，缺证据不能提交验收`
      );
    }
    if (evidence.selfCheck.exitCode !== 0) {
      fail('self_check_failed', `自检命令退出码为 ${evidence.selfCheck.exitCode}，必须为 0 才能提交验收`);
    }
  }
  const ts = now();
  const round = (Number(task.reviewRound) || 0) + 1;
  const info = actorInfo(agent);
  const note = safePayload.note ? String(safePayload.note).slice(0, 2000) : '';
  const evidenceForStore = { ...evidence, note, evidenceTier, ...(rigor ? { rigor } : {}) };
  const checkSummary = evidence.selfCheck.outputSummary || (note ? previewText(note, 200) : '');
  task.reviewRound = round;
  task.checks = {
    self: {
      status: 'pass',
      by: info,
      at: ts,
      round,
      command: evidence.selfCheck.command,
      exitCode: evidence.selfCheck.exitCode,
      outputSummary: checkSummary,
    },
    review: { status: 'pending' },
    test: { status: 'pending' },
    ci: { status: 'pending' },
  };
  task.reviewer = null;
  task.humanApproved = false;
  task.humanApprovedBy = null;
  task.humanApprovedAt = null;
  task.evidence = evidenceForStore;
  task.evidenceTier = evidenceTier;
  if (!Array.isArray(task.evidenceHistory)) task.evidenceHistory = [];
  task.evidenceHistory.push({ ...evidenceForStore, round, at: ts, by: info });
  if (task.evidenceHistory.length > 20) task.evidenceHistory.splice(0, task.evidenceHistory.length - 20);
  task.lastSubmit = { at: ts, by: info, round, noteLen: note.length, notePreview: previewText(note, 120), evidenceTier };
  if (!task.firstSubmitAt) task.firstSubmitAt = ts;
  task.status = 'review';
  agent.taskId = null;
  setStatus(agent, 'idle', null);
  if (round > 1) {
    pushStage(task, {
      stage: 'execute',
      action: 'reworked',
      actor: agent,
      at: ts,
      round,
      note: `第 ${round} 轮返工修复完成`,
      result: 'in_progress',
    });
  }
  const tierLabel = evidenceTier === 'full' ? '证据齐全' : evidenceTier === 'lightweight' ? '轻量证据' : '简要说明';
  const detailNote = [evidence.selfCheck.command, evidence.selfCheck.outputSummary].filter(Boolean).join(' → ');
  pushStage(task, {
    stage: 'review',
    action: 'submitted',
    actor: agent,
    at: ts,
    round,
    note: previewText(note || detailNote || `提交验收（${tierLabel}）`, 200),
    result: 'submitted',
  });
  taskLog(task, agent, `提交验收（第 ${round} 轮，${tierLabel}）${note ? '：' + previewText(note, 120) : ''}`);
  task.lastReport = {
    at: ts,
    by: info,
    status: 'review',
    noteLen: note.length,
    notePreview: previewText(note, 120),
  };
  const warning = warnMissingVerifiers(task);
  task.lastVerifierWarning = warning;
  return task;
}

/** 经理/人类指定独立审核者（task.review.start）：不能是任务负责人，记录轮次 */
function startReview(taskId, by, reviewerId) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.status !== 'review') fail('bad_transition', `只有待验收（review）的任务可以指定审核者，当前 ${task.status}`);
  const rid = String(reviewerId || '').trim();
  if (!rid) fail('no_reviewer', '必须指定 reviewerId（独立审核者成员 id）');
  let reviewer = state.agents.find((a) => a.id === rid && !a.archived) || null;
  if (!reviewer) {
    const byRef = resolveAgentByRef(rid);
    if (byRef && !byRef.archived) reviewer = byRef;
  }
  if (!reviewer) fail('no_reviewer', `找不到审核者：${rid}`);
  if (reviewer.id === task.assigneeId) fail('reviewer_is_assignee', '独立审核者不能是任务负责人本人');
  const round = Number(task.reviewRound) || 1;
  const ts = now();
  task.checks = normalizeChecksSafe(task.checks);
  task.reviewer = { id: reviewer.id, name: reviewer.name, role: reviewer.role };
  task.checks.review = {
    status: 'in_progress',
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    round,
    assignedBy: actorInfo(by),
    assignedAt: ts,
  };
  task.reviewRound = round;
  pushStage(task, {
    stage: 'review',
    action: 'review_started',
    actor: by,
    at: ts,
    round,
    note: `指定独立审核者：${reviewer.name}`,
    result: 'in_progress',
  });
  taskLog(task, by, `指定独立审核者 ${reviewer.name}（第 ${round} 轮）`);
  return task;
}

/** 独立审核者提交结构化审核结果（task.review.result） */
function reviewResult(taskId, by, payload = {}) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.status !== 'review') fail('bad_transition', `只有待验收（review）的任务可以提交审核结果，当前 ${task.status}`);
  if (!task.reviewer || !task.reviewer.id) fail('no_reviewer', '尚未指定独立审核者（先由经理/人类发送 task.review.start）');
  if (task.reviewer.id !== by.id) fail('not_reviewer', `只有被指定的独立审核者（${task.reviewer.name}）可以提交审核结果`);
  const decision = normalizeReviewDecision(payload.decision ?? payload.approve ?? payload.result);
  if (!['approve', 'reject', 'request-changes'].includes(decision)) {
    fail('bad_decision', 'decision 只能是 approve、reject 或 request-changes');
  }
  const approve = decision === 'approve';
  const note = payload.note ? String(payload.note).slice(0, 2000) : '';
  const evidence = normalizeEvidenceValue(payload.evidence ?? payload.evidenceSummary ?? payload.proof);
  if (!evidence) fail('missing_review_evidence', '审核结果必须附证据（evidence：文件/行号、命令输出、检查结论等）');
  const rawIssues = payload.issues ?? payload.problems ?? payload.defects;
  const issues = normalizeIssues(rawIssues);
  if (!approve) {
    if (!issues.length) fail('missing_review_issues', '审核不通过必须提供结构化问题列表 issues（每项含 file、line、issue）');
    const bad = issues.some((it) => !it.file || !Number.isFinite(it.line) || it.line <= 0 || !it.issue);
    if (bad) fail('invalid_review_issues', 'issues 每项必须写清文件和行号：{file, line(>0), issue}');
  }
  const ts = now();
  const round = Number(task.reviewRound) || 1;
  task.checks = normalizeChecksSafe(task.checks);
  const info = actorInfo(by);
  if (approve) {
    task.checks.review = {
      status: 'pass',
      by: info,
      reviewerId: by.id,
      reviewerName: by.name,
      round,
      at: ts,
      note,
      evidence: evidence.slice(0, 2000),
      issues: [],
    };
    task.lastReviewResult = { decision, noteLen: note.length, notePreview: previewText(note, 120), by: info, at: ts, round };
    pushStage(task, {
      stage: 'review',
      action: 'review_passed',
      actor: by,
      at: ts,
      round,
      note: previewText(note || `独立审核通过（${by.name}）`, 200),
      result: 'approve',
    });
    taskLog(task, by, `独立审核通过（第 ${round} 轮）${note ? '：' + previewText(note, 120) : ''}`);
    return task;
  }
  task.checks.review = {
    status: 'fail',
    by: info,
    reviewerId: by.id,
    reviewerName: by.name,
    round,
    at: ts,
    note,
    evidence: evidence.slice(0, 2000),
    issues,
  };
  if (!Array.isArray(task.defects)) task.defects = [];
  const defect = {
    id: `def_${task.id}_${task.defects.length + 1}`,
    round,
    source: 'review',
    by: info,
    at: ts,
    summary: note || (decision === 'request-changes' ? '审核要求修改' : '审核不通过'),
    items: issues,
  };
  task.defects.push(defect);
  task.lastReviewResult = { decision, noteLen: note.length, notePreview: previewText(note, 120), issueCount: issues.length, by: info, at: ts, round };
  pushStage(task, {
    stage: 'rework',
    action: 'review_rejected',
    actor: by,
    at: ts,
    round,
    note: previewText(`${decision === 'request-changes' ? '要求修改' : '审核不通过'}（${issues.length} 个问题）${note ? '：' + note : ''}`, 240),
    result: decision,
  });
  task.status = 'in_progress';
  const agent = state.agents.find((a) => a.id === task.assigneeId);
  if (agent) {
    agent.taskId = task.id;
    setStatus(agent, 'working', `${decision === 'request-changes' ? '需修改' : '需返工'}：${task.title}`);
  }
  taskLog(task, by, `${decision === 'request-changes' ? '要求修改' : '审核不通过'}（第 ${round} 轮，${issues.length} 个问题）${note ? '：' + previewText(note, 120) : ''}`);
  return task;
}

/** 测试/CI 提交门禁结果（task.verify.result） */
function verifyResult(taskId, by, payload = {}) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (task.status === 'done' || task.status === 'cancelled') fail('task_closed', '任务已结束');
  if (task.status !== 'review') fail('bad_transition', `只有待验收（review）的任务可以提交测试/CI 校验结果，当前 ${task.status}`);
  const gate = String(payload.gate || '').trim().toLowerCase();
  if (!['test', 'ci'].includes(gate)) fail('bad_gate', 'gate 只能是 test 或 ci');
  const status = String(payload.status || '').trim().toLowerCase();
  if (!['pass', 'fail'].includes(status)) fail('bad_verify_status', 'status 只能是 pass 或 fail');
  if (by.id === task.assigneeId) fail('self_verify_forbidden', '任务负责人不能给自己提交测试/CI 校验结果');
  if (!gateRoleAllowed(gate, by)) {
    const label = gate === 'test' ? '测试/QA' : 'CI';
    const online = gateSpecialistOnline(gate);
    fail(
      'gate_role_forbidden',
      `gate=${gate} 只能由${label}角色提交${by && by.role === 'manager' && online ? `（当前有在线的${label}人员，经理不能代行）` : ''}；仅当没有${label}角色在线时允许经理代行，其他 worker/队长不能提交该门禁结果`
    );
  }
  const command = String(payload.command ?? payload.cmd ?? '').trim();
  const exitRaw = payload.exitCode !== undefined ? payload.exitCode : payload.exit_code;
  const exitCode = exitRaw === undefined || exitRaw === null || exitRaw === '' ? NaN : Number(exitRaw);
  const outputSummary = String(payload.outputSummary ?? payload.output ?? payload.summary ?? '').trim();
  const evidence = normalizeEvidenceValue(payload.evidence ?? payload.artifacts ?? payload.report);
  const missing = [];
  if (!command) missing.push('command');
  if (!Number.isFinite(exitCode)) missing.push('exitCode');
  if (!outputSummary) missing.push('outputSummary');
  if (!evidence) missing.push('evidence');
  if (missing.length) fail('missing_verify_evidence', `测试/CI 校验证据不完整，缺少：${missing.join('、')}（必须附 command、exitCode、outputSummary、evidence）`);
  if (status === 'pass' && exitCode !== 0) {
    fail('verify_exit_mismatch', `status=pass 但 exitCode=${exitCode}，退出码与结论不一致`);
  }
  const ts = now();
  const round = Number(task.reviewRound) || 1;
  const info = actorInfo(by);
  task.checks = normalizeChecksSafe(task.checks);
  if (!Array.isArray(task.gateHistory)) task.gateHistory = [];
  const record = {
    gate,
    status,
    by: info,
    at: ts,
    round,
    command: command.slice(0, 500),
    exitCode,
    outputSummary: outputSummary.slice(0, 2000),
    evidence: evidence.slice(0, 2000),
  };
  task.gateHistory.push(record);
  if (task.gateHistory.length > 50) task.gateHistory.splice(0, task.gateHistory.length - 50);
  task.checks[gate] = { ...record };
  pushStage(task, {
    stage: 'review',
    action: 'verify',
    gate,
    actor: by,
    at: ts,
    round,
    note: previewText(`${gate.toUpperCase()} ${status}：${outputSummary}`, 200),
    result: status,
  });
  if (status === 'pass') {
    task.lastVerify = { gate, status, by: info, at: ts, round };
    taskLog(task, by, `${gate.toUpperCase()} 校验通过（第 ${round} 轮）：${previewText(outputSummary, 120)}`);
    return task;
  }
  if (!Array.isArray(task.defects)) task.defects = [];
  const defect = {
    id: `def_${task.id}_${task.defects.length + 1}`,
    round,
    source: gate,
    by: info,
    at: ts,
    summary: outputSummary.slice(0, 500) || `${gate} 校验失败`,
    items: [],
  };
  task.defects.push(defect);
  task.lastVerify = { gate, status, by: info, at: ts, round };
  pushStage(task, {
    stage: 'rework',
    action: 'verify_failed',
    gate,
    actor: by,
    at: ts,
    round,
    note: previewText(`${gate.toUpperCase()} 校验失败：${outputSummary}`, 240),
    result: 'fail',
  });
  task.status = 'in_progress';
  const agent = state.agents.find((a) => a.id === task.assigneeId);
  if (agent) {
    agent.taskId = task.id;
    setStatus(agent, 'working', `需返工：${task.title}`);
  }
  taskLog(task, by, `${gate.toUpperCase()} 校验失败（第 ${round} 轮）：${previewText(outputSummary, 120)}`);
  return task;
}

/** 记录队长终审通过（humanApproved=true），不直接改任务状态 */
function applyHumanApproval(task, by, cleanNote) {
  const ts = now();
  const rigor = normalizeTaskRigorSafe(task.rigor);
  task.humanApproved = true;
  task.humanApprovedBy = actorInfo(by);
  task.humanApprovedAt = ts;
  task.humanApproval = { approved: true, by: actorInfo(by), at: ts, note: cleanNote };
  pushStage(task, {
    stage: 'review',
    action: 'human_approved',
    actor: by,
    at: ts,
    round: Number(task.reviewRound) || 1,
    note: previewText(cleanNote || (rigor ? `队长终审通过（${taskRigorLabel(rigor)}档）` : '队长 L3 终审通过'), 200),
    result: 'approve',
  });
  taskLog(
    task,
    by,
    `${rigor ? `队长终审通过（${taskRigorLabel(rigor)}档）` : '队长 L3 终审通过'}${cleanNote ? '：' + previewText(cleanNote, 120) : ''}`
  );
  return ts;
}

/** 人类队长终审（task.humanApprove）：只标记 humanApproved，不直接改 done；极致档/L3 必过此门禁 */
function humanApproveTask(taskId, by, note) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  if (by.role !== 'human') fail('forbidden', '只有人类队长可以执行 L3 终审（task.humanApprove）');
  if (task.status === 'done' || task.status === 'cancelled') fail('task_closed', '任务已结束');
  const rigor = normalizeTaskRigorSafe(task.rigor);
  const directInProgressAllowed = !!rigor && (rigor === 'standard' || rigor === 'loose') && task.status === 'in_progress';
  if (task.status !== 'review' && !directInProgressAllowed) {
    fail('bad_transition', `只有待验收（review）的任务可以进行终审，当前 ${task.status}`);
  }
  const cleanNote = note ? String(note).slice(0, 2000) : '';
  applyHumanApproval(task, by, cleanNote);
  return task;
}

function normalizeReviewDecision(decisionOrApprove) {
  if (typeof decisionOrApprove === 'boolean') return decisionOrApprove ? 'approve' : 'reject';
  const raw = String(decisionOrApprove ?? '').trim().toLowerCase().replace(/_/g, '-');
  if (raw === 'approved' || raw === 'accept') return 'approve';
  if (raw === 'rejected') return 'reject';
  if (raw === 'request-changes' || raw === 'changes') return 'request-changes';
  return raw;
}

/**
 * 验收任务：
 * - approve：review → done（cancelled 任务允许直接归档 done）
 * - reject：review → in_progress，退回返工（兼容旧布尔调用 false）
 * - request-changes：review → in_progress，要求修改并记录原因，不改变 approve/reject 语义
 */
function reviewTask(taskId, by, decisionOrApprove, note) {
  const task = getTask(taskId);
  if (!task) fail('no_task', '找不到该任务');
  const decision = normalizeReviewDecision(decisionOrApprove);
  if (!['approve', 'reject', 'request-changes'].includes(decision)) {
    fail('bad_decision', 'decision 只能是 approve、reject 或 request-changes');
  }
  const approve = decision === 'approve';
  const cleanNote = note ? cleanText(note, 2000) : '';
  const reviewRecord = {
    decision,
    note: cleanNote,
    by: { id: by.id, name: by.name, role: by.role },
    at: now(),
  };
  if (task.status === 'cancelled') {
    // 已终止任务允许经理/队长直接验收归档为 done，不必再让原负责人补 report
    if (!approve) {
      fail(
        'bad_transition',
        decision === 'reject'
          ? '已终止的任务只能 approve 归档为 done，不能退回返工'
          : '已终止的任务只能 approve 归档为 done，不能要求修改'
      );
    }
    task.status = 'done';
    task.doneAt = now();
    task.lastReview = reviewRecord;
    taskLog(task, by, cleanNote ? `归档已终止任务：${cleanNote}` : '归档已终止任务');
    return task;
  }
  const agent = state.agents.find((a) => a.id === task.assigneeId);
  const rigor = normalizeTaskRigorSafe(task.rigor);
  const isRigorTask = !!rigor;
  const directEligible = approve && isRigorTask && (rigor === 'loose' || rigor === 'standard') && task.status === 'in_progress';
  if (task.status !== 'review' && !directEligible) {
    fail(
      'bad_transition',
      isRigorTask && approve && (rigor === 'loose' || rigor === 'standard')
        ? '只有待验收（review）或执行中（in_progress）的任务可以验收（已终止任务可 approve 归档）'
        : '只有待验收的任务可以验收（已终止任务可 approve 归档）'
    );
  }
  const strictTask = !(task.legacy === true || task.strict !== true);
  if (approve) {
    if (isRigorTask) {
      if (by.id === task.assigneeId) {
        fail('self_approve_forbidden', '作者本人不能批准自己的任务：审批人/审核人不能等于任务负责人');
      }
      const rigorLabel = taskRigorLabel(rigor);
      // 先校验 AI 门禁；全部通过后才允许写入队长直接 approve 的终审记录，失败请求不得产生持久副作用
      const missing = gateMissing(task);
      const aiMissing = missing.filter((name) => name !== 'humanApproved');
      if (aiMissing.length) {
        fail(
          'gates_not_passed',
          `门禁未通过，不能验收通过（${rigorLabel}/${rigor} 档）：缺少/未通过 ${aiMissing.join('、')}；${
            rigor === 'extreme'
              ? '极致档必须完成 self→review→test→ci→经理验收→humanApproved 全部四个阶段门禁'
              : '严谨档必须完成 self→review 独立审核通过后才能验收'
          }`
        );
      }
      // 非极致档保留既有习惯：AI 门禁通过后，队长直接 approve L3 任务可视为同时完成终审；极致档必须单独完成 humanApprove 门禁
      if (rigor !== 'extreme' && task.riskLevel === 'L3' && !task.humanApproved && by.role === 'human') {
        applyHumanApproval(task, by, cleanNote);
      }
      if ((rigor === 'extreme' || task.riskLevel === 'L3') && !task.humanApproved) {
        fail(
          'human_approval_required',
          rigor === 'extreme'
            ? '极致档任务缺少人类队长终审（humanApproved=true）：必须先由队长发送 task.humanApprove 终审后才能验收'
            : 'L3 任务缺少人类队长终审（humanApproved=true）：需队长发送 task.humanApprove 或由队长终审通过后才能验收'
        );
      }
      const ts = now();
      const round = Number(task.reviewRound) || 0;
      task.checks = normalizeChecksSafe(task.checks);
      task.managerApproved = { by: actorInfo(by), at: ts, note: cleanNote, round, rigor };
      task.status = 'done';
      task.doneAt = ts;
      if (agent) {
        agent.doneCount += 1;
        if (agent.taskId === task.id) agent.taskId = null;
        setStatus(agent, 'idle', null);
      }
      pushStage(task, {
        stage: 'done',
        action: 'approved',
        actor: by,
        at: ts,
        round,
        note: previewText(cleanNote || (directEligible ? `${rigorLabel}档直接验收通过` : `${rigorLabel}档验收通过`), 200),
        result: 'done',
      });
      taskLog(task, by, cleanNote ? `验收通过（${rigorLabel}档）：${cleanNote}` : `验收通过（${rigorLabel}档）`);
    } else if (strictTask) {
      if (by.id === task.assigneeId) {
        fail('self_approve_forbidden', '作者本人不能批准自己的任务：审批人/审核人不能等于任务负责人');
      }
      const missing = gateMissing(task);
      const aiMissing = missing.filter((name) => name !== 'humanApproved');
      if (aiMissing.length) {
        fail(
          'gates_not_passed',
          `门禁未通过，不能验收通过（${task.riskLevel || 'L2'}）：缺少/未通过 ${aiMissing.join('、')}；必须按分级完成 self/review/test/ci 门禁`
        );
      }
      if (task.riskLevel === 'L3' && !task.humanApproved && by.role === 'human') {
        // AI 门禁通过后，队长走 L3 终审渠道直接 approve 视为同时完成队长终审
        const ts = now();
        task.humanApproved = true;
        task.humanApprovedBy = actorInfo(by);
        task.humanApprovedAt = ts;
        task.humanApproval = { approved: true, by: actorInfo(by), at: ts, note: cleanNote };
        pushStage(task, {
          stage: 'review',
          action: 'human_approved',
          actor: by,
          at: ts,
          round: Number(task.reviewRound) || 1,
          note: previewText(cleanNote || '队长 L3 终审通过', 200),
          result: 'approve',
        });
      }
      if (task.riskLevel === 'L3' && !task.humanApproved) {
        fail('human_approval_required', 'L3 任务缺少人类队长终审（humanApproved=true）：需队长发送 task.humanApprove 或由队长终审通过后才能验收');
      }
      const ts = now();
      task.checks = normalizeChecksSafe(task.checks);
      task.managerApproved = { by: actorInfo(by), at: ts, note: cleanNote, round: Number(task.reviewRound) || 1 };
      task.status = 'done';
      task.doneAt = ts;
      if (agent) agent.doneCount += 1;
      pushStage(task, {
        stage: 'done',
        action: 'approved',
        actor: by,
        at: ts,
        round: Number(task.reviewRound) || 1,
        note: previewText(cleanNote || '验收通过', 200),
        result: 'done',
      });
      taskLog(task, by, cleanNote ? `验收通过：${cleanNote}` : '验收通过');
    } else {
      task.status = 'done';
      task.doneAt = now();
      if (agent) agent.doneCount += 1;
      taskLog(task, by, cleanNote ? `验收通过：${cleanNote}` : '验收通过');
    }
  } else if (decision === 'request-changes') {
    task.status = 'in_progress';
    if (strictTask) recordManagerRework(task, by, decision, cleanNote);
    if (agent) {
      agent.taskId = task.id;
      setStatus(agent, 'working', `需修改：${task.title}`);
    }
    taskLog(task, by, cleanNote ? `要求修改：${cleanNote}` : '要求修改');
  } else {
    task.status = 'in_progress';
    if (strictTask) recordManagerRework(task, by, decision, cleanNote);
    if (agent) {
      agent.taskId = task.id;
      setStatus(agent, 'working', task.title);
    }
    taskLog(task, by, cleanNote ? `退回返工：${cleanNote}` : '退回返工');
  }
  task.lastReview = reviewRecord;
  return task;
}

/** 经理退回新任务时记录返工阶段与缺陷摘要（不计入结构化审核问题数） */
function recordManagerRework(task, by, decision, cleanNote) {
  const round = Number(task.reviewRound) || 1;
  const ts = now();
  if (!Array.isArray(task.defects)) task.defects = [];
  task.defects.push({
    id: `def_${task.id}_${task.defects.length + 1}`,
    round,
    source: 'manager',
    by: actorInfo(by),
    at: ts,
    summary: cleanNote || (decision === 'request-changes' ? '要求修改' : '退回返工'),
    items: [],
  });
  pushStage(task, {
    stage: 'rework',
    action: 'manager_rejected',
    actor: by,
    at: ts,
    round,
    note: previewText(`${decision === 'request-changes' ? '要求修改' : '退回返工'}${cleanNote ? '：' + cleanNote : ''}`, 240),
    result: decision,
  });
  task.reviewer = null;
  task.humanApproved = false;
  task.humanApprovedBy = null;
  task.humanApprovedAt = null;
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
  if (task.strict) {
    task.reviewer = null;
    task.humanApproved = false;
    task.humanApprovedBy = null;
    task.humanApprovedAt = null;
    pushStage(task, { stage: 'plan', action: 'reopened', actor: by, note: note ? `重开任务：${note}` : '重开任务', result: task.status });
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

/** 清空当前内存里的全部状态（方向、聊天、任务、记录、成员），计数器重置，状态代次更换（避免旧接入器游标跳过新 msg_1…）。 */
function clearState() {
  counters.agent = 0;
  counters.msg = 0;
  counters.task = 0;
  counters.note = 0;
  state.epoch = newEpoch();
  state.hasEverConnectedAgent = false;
  state.directive = null;
  state.agents = [];
  state.messages = [];
  state.tasks = [];
  state.notes = [];
  state.settings = { taskRigor: DEFAULT_TASK_RIGOR };
  state.settingsTouched = false;
}

/** 当前是否有值得保存的内容（清空后、刚启动的空团队返回 false）。 */
function hasContent() {
  const rigorChanged = state.settingsTouched === true || !!(state.settings && state.settings.taskRigor && state.settings.taskRigor !== DEFAULT_TASK_RIGOR);
  return !!(
    state.hasEverConnectedAgent ||
    state.directive ||
    rigorChanged ||
    state.agents.length ||
    state.messages.length ||
    state.tasks.length ||
    state.notes.length
  );
}

/** 导出当前内存里的全部状态（保存到 .vt-agent/state.json 用，深拷贝）。 */
function exportState() {
  return JSON.parse(
    JSON.stringify({
      format: 3,
      epoch: state.epoch,
      hasEverConnectedAgent: !!state.hasEverConnectedAgent,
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
      settings: { taskRigor: (state.settings && state.settings.taskRigor) || DEFAULT_TASK_RIGOR },
    })
  );
}

/**
 * 用保存的数据整体替换当前内存状态（启动自动恢复全量状态：聊天、任务、记录、成员、方向）。
 * 静默恢复，不往聊天流里写“已载入存档”之类的系统消息。
 */
function loadState(saved) {
  clearState();
  if (saved.epoch) state.epoch = String(saved.epoch);
  const inCounters = saved.counters || {};
  const maxOf = (arr, prefix) => (arr || []).reduce((m, x) => Math.max(m, idSuffix(x && x.id, prefix)), 0);
  counters.agent = Math.max(Number(inCounters.agent) || 0, maxOf(saved.agents, 'agent'));
  counters.msg = Math.max(Number(inCounters.msg) || 0, maxOf(saved.messages, 'msg'));
  counters.task = Math.max(Number(inCounters.task) || 0, maxOf(saved.tasks, 'task'));
  counters.note = Math.max(Number(inCounters.note) || 0, maxOf(saved.notes, 'note'));

  state.directive = saved.directive
    ? { text: saved.directive.text, by: saved.directive.by || { id: 'state', name: '系统', role: 'system' }, at: saved.directive.at || now() }
    : null;
  // 旧 state.json 无 settings 字段时默认 standard；非法值也回退 standard
  state.settings = {
    taskRigor: normalizeTaskRigorSafe(saved.settings && saved.settings.taskRigor) || DEFAULT_TASK_RIGOR,
  };
  state.settingsTouched = false;
  state.messages = (saved.messages || []).map((m) => ({ ...m })).slice(-MAX_MESSAGES);
  state.tasks = (saved.tasks || []).map((t) => {
    const task = { ...t, log: Array.isArray(t.log) ? t.log : [] };
    const isLegacy = !(t.strict === true || t.legacy === false);
    task.legacy = isLegacy;
    if (!isLegacy) task.strict = true;
    task.acceptanceCriteria = normalizeAcceptanceCriteria(t.acceptanceCriteria);
    task.riskLevel = normalizeRiskLevelSafe(t.riskLevel);
    // 新任务保存 rigor 快照；旧任务无 rigor 字段（或值非法）保持 null，继续沿用原 riskLevel 门禁逻辑
    task.rigor = normalizeTaskRigorSafe(t.rigor) || null;
    if (task.rigor) task.rigorLabel = taskRigorLabel(task.rigor);
    else delete task.rigorLabel;
    task.checks = normalizeChecksSafe(t.checks);
    task.reviewer = t.reviewer && typeof t.reviewer === 'object' ? { id: t.reviewer.id, name: t.reviewer.name, role: t.reviewer.role || 'worker' } : null;
    task.reviewRound = Number.isFinite(Number(t.reviewRound)) ? Number(t.reviewRound) : 0;
    task.evidence = t.evidence || null;
    task.evidenceHistory = Array.isArray(t.evidenceHistory) ? t.evidenceHistory : [];
    task.defects = Array.isArray(t.defects) ? t.defects : [];
    task.gateHistory = Array.isArray(t.gateHistory) ? t.gateHistory : [];
    task.humanApproved = !!t.humanApproved;
    task.stageHistory = Array.isArray(t.stageHistory) ? t.stageHistory : [];
    if (!task.stageHistory.length) {
      // 旧任务补一条规划历史，便于前端执行图/详情兼容展示
      task.stageHistory.push({
        id: `stage_legacy_${task.id}`,
        stage: 'plan',
        action: 'created',
        actor: task.createdBy || { id: 'state', name: '系统', role: 'system' },
        at: task.createdAt || now(),
        round: 0,
        note: task.legacy ? '旧任务（兼容模式）' : '历史任务',
      });
    }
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
  // 首次接入持久标记：新存档明确带布尔值则直接沿用；旧存档缺字段时，
  // 只要存在成员历史（含离线/归档）或来自 AI 的历史消息，就迁移为 true。
  if (typeof saved.hasEverConnectedAgent === 'boolean') {
    state.hasEverConnectedAgent = saved.hasEverConnectedAgent;
  } else {
    const hasAgentHistory = state.agents.length > 0;
    const hasAgentMessage = state.messages.some(
      (m) =>
        m &&
        m.from &&
        (m.from.role === 'manager' || m.from.role === 'worker' || /^agent_\d+$/.test(String(m.from.id || '')))
    );
    state.hasEverConnectedAgent = hasAgentHistory || hasAgentMessage;
  }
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

  let firstPassCount = 0;
  let firstPassSamples = 0;
  let reworkCount = 0;
  let reviewIssueCount = 0;
  let gateTotal = 0;
  let gateFailed = 0;
  let reviewSamples = 0;
  let reviewMsSum = 0;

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
    const defects = Array.isArray(t.defects) ? t.defects : [];
    reworkCount += defects.length;
    reviewIssueCount += defectItemCount(defects);
    const gateHist = Array.isArray(t.gateHistory) ? t.gateHistory : [];
    gateTotal += gateHist.length;
    gateFailed += gateHist.filter((g) => g && g.status === 'fail').length;
    const isLegacyTask = t.legacy === true || t.strict !== true;
    const taskRigor = normalizeTaskRigorSafe(t.rigor);
    const checksForStats = normalizeChecksSafe(t.checks);
    // 一次通过率/审核耗时只统计经过独立审核流程的任务：
    // - 旧模式任务（无 rigor）保持原口径；
    // - 新 rigor 任务只有 strict/extreme，或 standard/loose 自愿走过独立审核通过的任务计入，避免把免审核直接完成算成“一次审核通过”。
    const reviewedFlow = !taskRigor
      ? true
      : taskRigor === 'strict' || taskRigor === 'extreme' || checksForStats.review.status === 'pass';
    if (t.status === 'done' && !isLegacyTask && reviewedFlow) {
      firstPassSamples += 1;
      if (defects.length === 0 && (Number(t.reviewRound) || 0) <= 1) firstPassCount += 1;
      const stage = Array.isArray(t.stageHistory) ? t.stageHistory : [];
      const submitStage = stage.find((s) => s && s.stage === 'review' && s.action === 'submitted');
      const firstSubmit = Number(t.firstSubmitAt || (t.evidenceHistory && t.evidenceHistory[0] && t.evidenceHistory[0].at) || (submitStage && submitStage.at) || 0);
      if (Number.isFinite(firstSubmit) && firstSubmit > 0 && Number.isFinite(doneTs) && doneTs >= firstSubmit) {
        reviewSamples += 1;
        reviewMsSum += doneTs - firstSubmit;
      }
    }
  }

  const totalTasks = state.tasks.length;
  const doneTasks = statusCounts.done;
  const cancelledTasks = statusCounts.cancelled;
  const activeTasks = statusCounts.assigned + statusCounts.in_progress + statusCounts.blocked + statusCounts.review;
  const effective = totalTasks - cancelledTasks;
  const completionRate = effective > 0 ? Math.round((doneTasks / effective) * 100) : 0;
  const firstPassRate = firstPassSamples > 0 ? Math.round((firstPassCount / firstPassSamples) * 100) : null;
  const gateFailRate = gateTotal > 0 ? Math.round((gateFailed / gateTotal) * 100) : null;
  const avgReviewMs = reviewSamples > 0 ? Math.round(reviewMsSum / reviewSamples) : null;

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
    firstPassRate,
    firstPassCount,
    firstPassSamples,
    reworkCount,
    reviewIssueCount,
    gateFailRate,
    gatePassCount: gateTotal - gateFailed,
    gateFailCount: gateFailed,
    gateTotal,
    avgReviewMs,
    reviewSamples,
    statusCounts,
    daily,
    agents,
    tokens: { total, perTask, messages, chars },
  };
}

/* ------------------------------------------------------------------ 对外快照 */

function compactCheck(c) {
  if (!c || typeof c !== 'object') return { status: 'pending' };
  const out = { status: CHECK_STATUSES.includes(String(c.status || '')) ? String(c.status) : 'pending' };
  if (c.by) out.by = c.by;
  if (c.at) out.at = c.at;
  if (c.round !== undefined) out.round = c.round;
  if (c.reviewerId) out.reviewerId = c.reviewerId;
  if (c.reviewerName) out.reviewerName = c.reviewerName;
  if (c.command) out.command = String(c.command).slice(0, 300);
  if (c.exitCode !== undefined) out.exitCode = c.exitCode;
  if (c.outputSummary) out.outputSummary = previewText(c.outputSummary, 160);
  if (typeof c.note === 'string' && c.note) out.notePreview = previewText(c.note, 120);
  if (Array.isArray(c.issues)) out.issueCount = c.issues.length;
  return out;
}

function compactChecks(checks) {
  const src = normalizeChecksSafe(checks);
  const out = {};
  for (const name of CHECK_NAMES) out[name] = compactCheck(src[name]);
  return out;
}

function evidenceSummaryOf(ev) {
  if (!ev || typeof ev !== 'object') return null;
  return {
    changedFiles: Array.isArray(ev.changedFiles) ? ev.changedFiles.slice(0, 20) : [],
    commit: String(ev.commit || ''),
    selfCheck: {
      command: String(ev.selfCheck?.command || '').slice(0, 300),
      exitCode: ev.selfCheck?.exitCode,
      outputSummary: previewText(ev.selfCheck?.outputSummary || '', 160),
    },
    testResults: previewText(ev.testResults || '', 160),
    hasUiEvidence: !!ev.uiEvidence,
    hasApiEvidence: !!ev.apiEvidence,
    riskRollback: previewText(ev.riskRollback || '', 120),
  };
}

/** 任务摘要（给 AI 客户端的事件/状态用）：绝不回显完整 desc/log，只给 descLen/descPreview；完整内容按任务 id 查 */
function taskSummary(task, opts = {}) {
  // 已摘要过的任务（没有 log 数组、带 descLen/descPreview/logCount）再次裁剪时必须保留原 descLen/descPreview，避免把预览长度当成全文长度二次截断
  const alreadySummarized =
    !Array.isArray(task.log) &&
    task.logCount !== undefined &&
    Number.isFinite(Number(task.descLen)) &&
    typeof task.descPreview === 'string';
  if (alreadySummarized) {
    const rigorKey = normalizeTaskRigorSafe(task.rigor);
    return {
      ...task,
      desc: task.descPreview,
      descLen: Number(task.descLen),
      descPreview: task.descPreview,
      rigor: rigorKey,
      rigorLabel: rigorKey ? taskRigorLabel(rigorKey) : null,
    };
  }
  const previewLen = Number.isFinite(Number(opts.previewLen)) ? Math.max(20, Number(opts.previewLen)) : 120;
  const desc = String(task.desc || '');
  const descPreview = previewText(desc, previewLen);
  const rigorKey = normalizeTaskRigorSafe(task.rigor);
  const out = {
    id: task.id,
    title: task.title,
    desc: descPreview,
    descLen: desc.length,
    descPreview,
    acceptanceCriteria: Array.isArray(task.acceptanceCriteria) ? task.acceptanceCriteria : [],
    riskLevel: task.riskLevel || 'L2',
    rigor: rigorKey,
    rigorLabel: rigorKey ? taskRigorLabel(rigorKey) : null,
    legacy: task.legacy === true || task.strict !== true,
    checks: compactChecks(task.checks),
    reviewer: task.reviewer || null,
    reviewRound: Number(task.reviewRound) || 0,
    humanApproved: !!task.humanApproved,
    defectsCount: Array.isArray(task.defects) ? task.defects.length : 0,
    reworkCount: Array.isArray(task.defects) ? task.defects.length : 0,
    reviewIssueCount: defectItemCount(task.defects),
    evidenceSummary: evidenceSummaryOf(task.evidence),
    stageHistory: Array.isArray(task.stageHistory) ? task.stageHistory : [],
    assigneeId: task.assigneeId || null,
    assigneeName: task.assigneeName || null,
    priority: task.priority,
    status: task.status,
    createdBy: task.createdBy || null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    logCount: Array.isArray(task.log) ? task.log.length : 0,
  };
  if (task.verifierWarning) out.verifierWarning = task.verifierWarning;
  if (task.doneAt) out.doneAt = task.doneAt;
  if (task.lastReview) {
    out.lastReview = {
      decision: task.lastReview.decision,
      noteLen: String(task.lastReview.note || '').length,
      notePreview: previewText(task.lastReview.note, previewLen),
      by: task.lastReview.by,
      at: task.lastReview.at,
    };
  }
  return out;
}

/** 完整任务视图（Web 与按任务查询用）：保留全部原字段，并补充摘要元数据（向后兼容） */
function fullTaskView(task) {
  const desc = String(task.desc || '');
  const checks = normalizeChecksSafe(task.checks);
  const rigorKey = normalizeTaskRigorSafe(task.rigor);
  return {
    ...task,
    acceptanceCriteria: Array.isArray(task.acceptanceCriteria) ? task.acceptanceCriteria : [],
    riskLevel: task.riskLevel || 'L2',
    rigor: rigorKey,
    rigorLabel: rigorKey ? taskRigorLabel(rigorKey) : null,
    legacy: task.legacy === true || task.strict !== true,
    checks,
    reviewer: task.reviewer || null,
    reviewRound: Number(task.reviewRound) || 0,
    evidence: task.evidence || null,
    evidenceHistory: Array.isArray(task.evidenceHistory) ? task.evidenceHistory : [],
    defects: Array.isArray(task.defects) ? task.defects : [],
    gateHistory: Array.isArray(task.gateHistory) ? task.gateHistory : [],
    humanApproved: !!task.humanApproved,
    stageHistory: Array.isArray(task.stageHistory) ? task.stageHistory : [],
    descLen: desc.length,
    descPreview: previewText(desc, 120),
  };
}

/**
 * 公共状态快照。
 * 默认（无参数）保持原有完整结构，Web 页面不受影响；
 * opts.brief / opts.compact：任务/记录改为摘要、消息默认最近 20 条（省 Token）；
 * opts.section：只返回指定分区；opts.taskId：只返回该任务的完整 desc 与 log，并带 task 字段。
 */
function publicState(opts = {}) {
  const sectionsRaw = opts.sections !== undefined ? opts.sections : opts.section;
  const sections = Array.isArray(sectionsRaw)
    ? sectionsRaw.map((s) => String(s).trim()).filter(Boolean)
    : typeof sectionsRaw === 'string'
      ? sectionsRaw.split(',').map((s) => s.trim()).filter(Boolean)
      : null;
  const want = (name) => !sections || sections.includes(name);
  const brief = !!(opts.brief || opts.compact);
  const taskIdRaw = opts.taskId !== undefined && opts.taskId !== null && opts.taskId !== '' ? opts.taskId : opts.task;
  const taskId = taskIdRaw !== undefined && taskIdRaw !== null && String(taskIdRaw).trim() !== '' ? String(taskIdRaw).trim() : null;

  const since = Number.isFinite(Number(opts.sinceSeq)) ? Number(opts.sinceSeq) : null;
  const hasLimit = opts.messageLimit !== undefined && opts.messageLimit !== null && Number.isFinite(Number(opts.messageLimit));
  let limit = hasLimit ? Math.max(0, Math.trunc(Number(opts.messageLimit))) : null;
  if (brief && !hasLimit && since === null && taskId === null) limit = 20;

  let messages = state.messages;
  if (since !== null) messages = messages.filter((m) => msgSeqOf(m.id) > since);
  if (taskId !== null) messages = messages.filter((m) => m.taskId === taskId);
  if (limit !== null) messages = limit === 0 ? [] : messages.slice(-limit);
  const totalMessages = state.messages.length;

  const out = { hasEverConnectedAgent: !!state.hasEverConnectedAgent, settings: settingsSnapshot() };
  if (want('server')) {
    out.server = {
      name: 'VirtualTeam',
      startedAt: state.startedAt,
      epoch: state.epoch,
      now: now(),
      rulesVersion: RULES.VERSION,
      projectRoot: runtime.projectRoot,
      port: runtime.ctx.port,
      hasEverConnectedAgent: !!state.hasEverConnectedAgent,
    };
  }
  if (want('directive')) out.directive = state.directive;
  if (want('agents')) {
    out.agents = state.agents.map((a) => ({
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
    }));
  }
  if (want('messages')) {
    out.messages = messages;
    out.totalMessages = totalMessages;
  }
  if (want('tasks')) {
    let tasks = state.tasks;
    if (taskId !== null) tasks = tasks.filter((t) => t.id === taskId);
    out.tasks = taskId !== null || !brief ? tasks.map(fullTaskView) : tasks.map((t) => taskSummary(t));
    if (taskId !== null) out.task = out.tasks[0] || null;
  }
  if (want('notes')) {
    out.notes = !brief
      ? state.notes
      : state.notes.map((n) => ({
          ...n,
          body: previewText(n.body, 300),
          bodyLen: String(n.body || '').length,
          bodyPreview: previewText(n.body, 120),
        }));
  }
  if (want('skills')) out.skills = skillsStore.skillsMeta();
  if (want('analytics')) out.analytics = buildAnalytics();
  return out;
}

module.exports = {
  state,
  RuleError,
  fail,
  now,
  nextId,
  cleanText,
  previewText,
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
  submitTask,
  startReview,
  reviewResult,
  verifyResult,
  humanApproveTask,
  reviewTask,
  reopenTask,
  cancelTask,
  gateMissing,
  normalizeReviewDecision,
  normalizeTaskRigor,
  taskRigorLabel,
  settingsSnapshot,
  setTaskRigor,
  resolveTargets,
  resolveMentions,
  isHumanRef,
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
  taskSummary,
  fullTaskView,
  publicState,
  PRIORITIES,
  TASK_STATUS,
  RISK_LEVELS,
  TASK_RIGOR_KEYS,
  DEFAULT_TASK_RIGOR,
  TASK_RIGOR_OPTIONS,
  CHECK_NAMES,
  LISTEN_STALE_MS,
  MAX_MESSAGES,
  MESSAGE_WINDOW,
};
