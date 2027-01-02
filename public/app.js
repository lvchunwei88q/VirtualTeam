'use strict';

/* =========================================================
   VirtualTeam · 前端（原生 JS，无构建）
   ========================================================= */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const el = {
  nav: $('#nav'),
  viewTitle: $('#viewTitle'),
  viewSub: $('#viewSub'),
  directiveChip: $('#directiveChip'),
  directiveText: $('#directiveText'),
  connPill: $('#connPill'),
  clock: $('#clock'),
  version: $('#version'),
  chatScroll: $('#chatScroll'),
  chatEmpty: $('#chatEmpty'),
  chatInput: $('#chatInput'),
  chatSend: $('#chatSend'),
  chatVoice: $('#chatVoice'),
  voiceState: $('#voiceState'),
  composerNote: $('#composerNote'),
  replyBar: $('#replyBar'),
  replyBarText: $('#replyBarText'),
  replyCancel: $('#replyCancel'),
  modes: $('#modes'),
  decision: $('#decision'),
  rosterList: $('#rosterList'),
  rosterStats: $('#rosterStats'),
  taskList: $('#taskList'),
  taskFlow: $('#taskFlow'),
  taskTabs: $('#taskTabs'),
  taskListPanel: $('#taskListPanel'),
  taskFilter: $('#taskFilter'),
  taskTotal: $('#taskTotal'),
  taskListTotal: $('#taskListTotal'),
  noteList: $('#noteList'),
  noteSearch: $('#noteSearch'),
  tagBar: $('#tagBar'),
  drawer: $('#drawer'),
  drawerTitle: $('#drawerTitle'),
  drawerBody: $('#drawerBody'),
  scrim: $('#scrim'),
  modal: $('#modal'),
  modalCard: $('#modalCard'),
  toasts: $('#toasts'),
};

const VIEW_META = {
  join: { title: '接入指令', sub: '复制接入指令给任意 AI，接入后自动解锁全部分栏' },
  chat: { title: '指挥聊天', sub: '人类下达方向，经理统筹，员工执行' },
  roster: { title: 'AI 成员', sub: '仅显示在线成员，下线即隐藏' },
  tasks: { title: '任务流水', sub: '经理派活与验收；队长只做改派、终止与裁决' },
  analytics: { title: '运行分析', sub: '任务进度与资源消耗概览' },
  memory: { title: '重要记录', sub: '全员共享黑板，随状态保存' },
  skills: { title: '技能', sub: '管理 AI 技能与协作模式' },
};

const STATUS_TEXT = {
  idle: '待命',
  working: '执行中',
  blocked: '受阻',
  offline: '离线',
};

const PRIORITY_TEXT = { low: '低', normal: '中', high: '高' };

const TASK_STATUS_TEXT = {
  backlog: '待派',
  assigned: '已派',
  in_progress: '进行中',
  self_check: '自检中',
  blocked: '受阻',
  review: '待验收',
  testing: '测试中',
  ci: 'CI 中',
  manager_accept: '待终验',
  done: '已完成',
  cancelled: '已终止',
};

const TASK_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'active', label: '进行中', statuses: ['assigned', 'in_progress'] },
  { key: 'blocked', label: '受阻', statuses: ['blocked'] },
  { key: 'review', label: '待验收', statuses: ['review'] },
  { key: 'done', label: '已完成', statuses: ['done', 'cancelled'] },
];

const app = {
  ws: null,
  connected: false,
  me: null,
  data: null,
  view: 'join',
  rosterTab: 'members', // members | join（AI 成员页内嵌接入指令第二分页）
  joinLocked: false,
  bootResolved: false,
  firstRun: false,
  firstRunArmed: false,
  pendingDeepJoin: false,
  joinCaps: null,
  joinCapsLoading: false,
  joinCapsFailed: false,
  joinSig: '',
  joinStatusSig: '',
  workspaceRoot: '',
  brandName: '',
  fontSize: 13,
  taskRigor: 'standard',
  rigorSaving: false,
  rigorStatus: { state: 'idle', text: '' },
  mode: 'chat', // chat | directive
  taskFilter: 'all',
  taskTab: 'flow', // flow（任务执行图，默认） | list（任务列表）
  msgNodes: new Map(),
  renderedQuestionAnswer: new Map(),
  chatLastTs: null,
  stateRev: null,
  replyTo: null,
  loadingHistory: false,
  pendingQuestion: null,
  noteFilter: { q: '', tag: null },
  rulesCache: null,
  skillsCache: null,
  skillFilter: 'all',
  skillBusy: false,
  viewScroll: { tasks: 0, analytics: 0, memory: 0, skills: 0 },
  sig: { roster: '', tasks: '', analytics: '', notes: '', noteTags: '', badges: '', directive: '', skills: '' },
};

/* --------------------------------------------------------- 工具 */

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hhmmss(ts) {
  const d = new Date(ts || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function hhmm(ts) {
  const d = new Date(ts || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

function since(ts) {
  if (!ts) return '—';
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 8000) return '刚刚';
  if (diff < 60000) return `${Math.floor(diff / 1000)}s 前`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m 前`;
  return `${Math.floor(diff / 3600000)}h 前`;
}

/* 聊天时间分隔（微信风格）：今天只显示 HH:MM，其余带日期 */
const CHAT_TIME_GAP = 3 * 60 * 1000;
function chatTimeLabel(ts) {
  const d = new Date(ts || Date.now());
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((day(now) - day(d)) / 86400000);
  if (diffDays <= 0) return hm;
  if (diffDays === 1) return `昨天 ${hm}`;
  if (diffDays < 7) return `星期${'日一二三四五六'[d.getDay()]} ${hm}`;
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}

function resetChatView() {
  cancelChatAutoScroll();
  app.msgNodes.clear();
  app.renderedQuestionAnswer.clear();
  app.chatLastTs = null;
  for (const node of [...el.chatScroll.children]) {
    if (node !== el.chatEmpty && !node.classList.contains('chat-empty')) node.remove();
  }
  const empty = el.chatScroll.querySelector('.chat-empty');
  if (empty) empty.style.display = '';
}

function initials(name) {
  const latin = String(name || '').match(/[A-Za-z]{2,}/);
  if (latin) return latin[0].slice(0, 2).toUpperCase();
  return String(name || '?').slice(0, 1);
}

/** 按岗位给头像挑一个低饱和身份色（纯展示，不影响任何业务数据） */
function agentTone(agent) {
  if (!agent) return 'worker';
  if (agent.role === 'manager') return 'manager';
  const profile = `${agent.duty || ''} ${(agent.caps || []).join(' ')}`;
  if (/测试|测开|test|qa/i.test(profile)) return 'test';
  if (/美术|视觉|设计|\bui\b|\bart\b/i.test(profile)) return 'art';
  if (/\bci\b|构建|发布/i.test(profile)) return 'ci';
  return 'worker';
}

function toneOf(from) {
  if (!from) return 'worker';
  if (from.role === 'manager') return 'manager';
  if (from.role === 'human') return 'human';
  const agent = (app.data?.agents || []).find((a) => a.id === from.id);
  return agentTone(agent);
}

/** 本地角色像素头像/图标映射：public/avatars/{captain,manager,dev,test,ci,art}.png 优先，旧 /icons/*.svg 仅作图片层失败后的兜底 */
const ROLE_ICON_KEYS = ['captain', 'manager', 'dev', 'test', 'ci', 'art'];
const ROLE_CARD_ICON_KEY = { manager: 'manager', dev: 'dev', qa: 'test', test: 'test', ci: 'ci', art: 'art', captain: 'captain' };

function roleIconKeyForTone(tone) {
  if (tone === 'human') return 'captain';
  if (tone === 'manager') return 'manager';
  if (tone === 'test' || tone === 'art' || tone === 'ci') return tone;
  return 'dev';
}

function roleIconImgHtml(key, size = 28) {
  const safeKey = ROLE_ICON_KEYS.includes(key) ? key : 'dev';
  return `<img class="role-icon" src="/icons/${safeKey}.svg" alt="" width="${size}" height="${size}" loading="lazy" decoding="async" onerror="this.remove()">`;
}

/** 圆角方形头像：先请求本地 /avatars/{角色 key}.png（六张角色图直接命中、零 404），仅角色图失败后再探测成员规范名/英文名，最终回退角色图标与首字母 */
function avatarImageKeys(name, tone, iconKey) {
  const roleKey = ROLE_ICON_KEYS.includes(iconKey) ? iconKey : roleIconKeyForTone(tone);
  const keys = [];
  if (roleKey) keys.push(roleKey);
  const normName = String(name || '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .replace(/^_+|_+$/g, '');
  if (normName && !keys.includes(normName)) keys.push(normName);
  const asciiName = normName.replace(/[^A-Za-z0-9_-]+/g, '').replace(/^_+|_+$/g, '');
  if (asciiName && !keys.includes(asciiName)) keys.push(asciiName);
  return keys;
}

function avatarImgHtml(name, tone, iconKey) {
  const keys = avatarImageKeys(name, tone, iconKey);
  if (!keys.length) return '';
  return `<img class="avatar-img" src="/avatars/${esc(keys[0])}.png" alt="" width="28" height="28" loading="lazy" decoding="async" data-avatar-candidates="${esc(keys.join('|'))}" data-avatar-index="0">`;
}

function avatarHtml(name, tone, iconKey) {
  const key = iconKey || roleIconKeyForTone(tone);
  const keys = avatarImageKeys(name, tone, iconKey);
  return `<div class="avatar agent-avatar avatar-square" data-tone="${esc(tone)}" data-role-icon="${esc(key)}" data-avatar-key="${esc(keys[0] || key)}" data-avatar-state="pending" aria-hidden="true"><span class="avatar-fallback">${esc(initials(name))}</span>${roleIconImgHtml(key, 24)}${avatarImgHtml(name, tone, iconKey)}</div>`;
}

function createAvatarNode(name, tone, iconKey) {
  const wrap = document.createElement('div');
  wrap.className = 'avatar agent-avatar avatar-square';
  const key = iconKey || roleIconKeyForTone(tone);
  const keys = avatarImageKeys(name, tone, iconKey);
  wrap.dataset.tone = tone;
  wrap.dataset.roleIcon = key;
  wrap.dataset.avatarKey = keys[0] || key;
  wrap.dataset.avatarState = 'pending';
  wrap.setAttribute('aria-hidden', 'true');
  wrap.innerHTML = `<span class="avatar-fallback">${esc(initials(name))}</span>${roleIconImgHtml(key, 24)}${avatarImgHtml(name, tone, iconKey)}`;
  return wrap;
}

/** 接入页角色卡像素头像：直接请求 /avatars/{角色 key}.png，沿用 .avatar/.avatar-img 加载与失败回退首字母逻辑 */
function roleCardAvatarHtml(label, key) {
  const safeKey = ROLE_ICON_KEYS.includes(key) ? key : 'dev';
  return `<span class="rc-icon avatar agent-avatar avatar-square" data-role-icon="${esc(safeKey)}" data-avatar-key="${esc(safeKey)}" data-avatar-state="pending" aria-hidden="true"><span class="avatar-fallback">${esc(initials(label || safeKey))}</span><img class="avatar-img" src="/avatars/${esc(safeKey)}.png" alt="" width="38" height="38" loading="lazy" decoding="async" data-avatar-candidates="${esc(safeKey)}" data-avatar-index="0"></span>`;
}

/** 头像图片加载成功才显示图片层；失败依次尝试候选路径，最终回退角色图标与首字母 */
const TASK_RIGOR_META = {
  loose: {
    key: 'loose',
    label: '宽松',
    tag: '轻量',
    desc: '经理派发 → 执行 → 经理大体确认即可，不要求独立审核、测试或 CI 门禁。',
    gates: ['self'],
  },
  standard: {
    key: 'standard',
    label: '标准',
    tag: '默认',
    desc: '下发 → 执行 → 经理验收，不要求独立审核、测试或 CI 门禁。',
    gates: ['self'],
  },
  strict: {
    key: 'strict',
    label: '严谨',
    tag: '加独立审核',
    desc: '下发 → 执行 → 独立审核 → 经理验收；不要求测试/CI（L3 仍需队长终审）。',
    gates: ['self', 'review'],
  },
  extreme: {
    key: 'extreme',
    label: '极致',
    tag: '四阶段全门禁',
    desc: '四阶段全门禁（执行自检、独立审核、测试、CI）+ 经理验收 + 队长终审，任一门禁不可跳过。',
    gates: ['self', 'review', 'test', 'ci'],
  },
};
const TASK_RIGOR_KEYS = Object.keys(TASK_RIGOR_META);

function normalizeTaskRigor(raw, fallback = 'standard') {
  const key = String(raw ?? '').trim().toLowerCase();
  if (TASK_RIGOR_META[key]) return key;
  return fallback;
}

/** 任务自身是否带 rigor 字段；旧任务返回空字符串以保持原有 riskLevel/flow 展示 */
function taskRigorOf(task) {
  if (!task || typeof task !== 'object') return '';
  const raw = task.rigor ?? task.taskRigor ?? task.executionRigor;
  const key = String(raw ?? '').trim().toLowerCase();
  return TASK_RIGOR_META[key] ? key : '';
}

function rigorMeta(key) {
  return TASK_RIGOR_META[normalizeTaskRigor(key, 'standard')];
}

function rigorBadgeHtml(task) {
  const key = taskRigorOf(task);
  if (!key) return '';
  const meta = rigorMeta(key);
  return `<span class="rigor-badge" data-rigor="${esc(key)}" title="任务严谨程度：${esc(meta.label)}（${esc(meta.desc)}）">${esc(meta.label)}</span>`;
}

function rigorFromSettingsData(data) {
  const settings = data && typeof data === 'object' && data.settings && typeof data.settings === 'object' ? data.settings : {};
  return normalizeTaskRigor(settings.taskRigor ?? settings.rigor, 'standard');
}

/** 按 rigor 判断某项门禁是否适用；旧任务（无 rigor）保持四项门禁全部适用 */
function isCheckApplicableForTask(key, task, rigorKey) {
  if (!rigorKey) return true;
  const meta = rigorMeta(rigorKey);
  if (meta.gates.includes(key)) return true;
  // L3 风险任务在严谨档也保留人类终审；门禁项本身仍按档位展示
  return false;
}

function taskRigorHintText(rigorKey, risk) {
  if (!rigorKey) return 'L1 需自检 + 测试/CI；L2 需自检 + 独立审查 + 测试；L3 需全部门禁 + 人类终审。';
  const meta = rigorMeta(rigorKey);
  let text = `【${meta.label}】${meta.desc}`;
  if (rigorKey === 'strict' && risk === 'L3') text += ' 当前为 L3 高风险，仍需队长终审。';
  if (rigorKey === 'loose' || rigorKey === 'standard') text += ' 独立审核/测试/CI 标记为不适用。';
  return text;
}

/** 按 rigor 显示应走的阶段链（不适用阶段标 is-na 并注明不适用） */
function rigorStagesHtml(rigorKey, risk) {
  if (!rigorKey) return '';
  const applicableByRigor = {
    loose: ['plan', 'execute', 'manager'],
    standard: ['plan', 'execute', 'manager'],
    strict: ['plan', 'execute', 'review', 'manager'],
    extreme: ['plan', 'execute', 'review', 'test', 'ci', 'manager', 'human'],
  };
  const stages = [
    ['plan', '下发'],
    ['execute', '执行'],
    ['review', '独立审核'],
    ['test', '测试'],
    ['ci', 'CI'],
    ['manager', '经理验收'],
    ['human', '队长终审'],
  ];
  const applicable = new Set(applicableByRigor[rigorKey] || []);
  if (rigorKey !== 'extreme' && risk === 'L3') applicable.add('human');
  return `<div class="rigor-stages" data-rigor="${esc(rigorKey)}" aria-label="严谨程度阶段要求">${stages
    .filter(([key]) => applicable.has(key))
    .map(([key, label]) => `<span class="rigor-stage" data-stage="${esc(key)}" data-applicable="true">${esc(label)}</span>`)
    .join('<span class="rigor-stage-arrow" aria-hidden="true">→</span>')}</div>`;
}

function initAvatarImages() {
  if (app.avatarImagesBound) return;
  app.avatarImagesBound = true;
  const markLoaded = (img) => {
    const wrap = img.closest('.avatar');
    if (!wrap) return;
    wrap.classList.add('has-avatar-img');
    wrap.dataset.avatarState = 'loaded';
  };
  document.addEventListener(
    'load',
    (ev) => {
      const img = ev.target;
      if (img instanceof HTMLImageElement && img.classList.contains('avatar-img')) markLoaded(img);
    },
    true
  );
  document.addEventListener(
    'error',
    (ev) => {
      const img = ev.target;
      if (!(img instanceof HTMLImageElement) || !img.classList.contains('avatar-img')) return;
      const list = String(img.dataset.avatarCandidates || '')
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      const next = Number(img.dataset.avatarIndex || 0) + 1;
      if (next < list.length) {
        img.dataset.avatarIndex = String(next);
        img.src = `/avatars/${list[next]}.png`;
        return;
      }
      const wrap = img.closest('.avatar');
      if (wrap) {
        wrap.classList.remove('has-avatar-img');
        wrap.dataset.avatarState = 'fallback';
      }
      img.remove();
    },
    true
  );
}

function roleTag(from) {
  if (!from) return '';
  if (from.role === 'human') return '队长';
  if (from.role === 'system') return '系统';
  if (from.role === 'manager') return '经理';
  const agent = (app.data?.agents || []).find((a) => a.id === from.id);
  return agent ? `员工 · ${agent.duty}` : '员工';
}

function toast(text, tone = 'ok') {
  if (!el.toasts) return null;
  const active = $$('.toast:not(.is-leaving)', el.toasts);
  while (active.length >= 3) {
    const old = active.shift();
    old.remove();
  }
  const node = document.createElement('div');
  node.className = 'toast';
  node.dataset.tone = tone;
  node.textContent = text;
  el.toasts.appendChild(node);
  setTimeout(() => {
    node.classList.add('is-leaving');
    setTimeout(() => node.remove(), 220);
  }, 3200);
  return node;
}

function normalizeStateData(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  for (const key of ['agents', 'tasks', 'messages', 'notes', 'skills']) {
    if (!Array.isArray(data[key])) data[key] = [];
  }
  return data;
}

function send(payload) {
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) {
    toast('连接未就绪，稍后再试', 'warn');
    return false;
  }
  app.ws.send(JSON.stringify(payload));
  return true;
}

/* --------------------------------------------------------- 连接 */

function setConn(ok, text) {
  el.connPill.dataset.state = ok ? 'on' : 'off';
  el.connPill.querySelector('span').textContent = text || (ok ? '已连接' : '已断开');
  if (app.data) {
    renderJoinPage(app.data);
    renderChatEmpty(app.data);
  }
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  app.ws = ws;

  ws.addEventListener('open', () => {
    app.connected = true;
    setConn(true, '已连接');
    ws.send(JSON.stringify({ type: 'hello', role: 'human', name: '队长' }));
  });

  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    handleServerMessage(msg);
  });

  ws.addEventListener('close', () => {
    app.connected = false;
    setConn(false, '重连中…');
    setTimeout(connect, 2200);
  });

  ws.addEventListener('error', () => setConn(false, '连接异常'));
}

function handleServerMessage(msg) {
  switch (msg.type) {
    case 'welcome':
      app.me = msg.you;
      app.rulesCache = msg.rules;
      if (msg.workspace && msg.workspace.root) app.workspaceRoot = String(msg.workspace.root);
      app.data = normalizeStateData(msg.state);
      app.taskRigor = rigorFromSettingsData(app.data);
      app.stateRev = msg.rev !== undefined ? msg.rev : null;
      app.skillsCache = null;
      resetChatView();
      renderAll();
      if (app.view === 'skills') refreshSkills();
      if (isDrawerOpen('settings')) updateRigorSettingsUi();
      break;
    case 'state':
      if (msg.reset) resetChatView();
      app.data = normalizeStateData(msg.state);
      app.taskRigor = rigorFromSettingsData(app.data);
      app.stateRev = msg.rev !== undefined ? msg.rev : null;
      app.skillsCache = null;
      renderAll();
      if (app.view === 'skills') refreshSkills();
      if (isDrawerOpen('settings')) updateRigorSettingsUi();
      break;
    case 'settings.updated':
    case 'settings': {
      const settings = msg.settings && typeof msg.settings === 'object' ? msg.settings : msg;
      if (!app.data) app.data = normalizeStateData({});
      app.data.settings = { ...(app.data.settings && typeof app.data.settings === 'object' ? app.data.settings : {}), ...settings };
      app.taskRigor = rigorFromSettingsData(app.data);
      renderAll();
      if (isDrawerOpen('settings')) updateRigorSettingsUi();
      break;
    }
    case 'state.patch':
      applyStatePatch(msg);
      break;
    case 'error':
      toast(msg.message || '操作被拒绝', 'err');
      break;
    case 'state.saved':
      toast('已保存', 'ok');
      if (isDrawerOpen('save')) openSaveDrawer();
      break;
    case 'state.cleared':
      toast('已清空全部数据', 'ok');
      if (isDrawerOpen('save')) openSaveDrawer();
      break;
    case 'task.created':
      toast('任务已创建', 'ok');
      break;
    case 'note.created':
      toast('记录已写入共享黑板', 'ok');
      break;
    default:
      break;
  }
}

/* --------------------------------------------------------- 视图 */

function viewScrollNode(view) {
  if (view === 'tasks') {
    if (app.taskTab === 'flow') return el.taskFlow || null;
    return el.taskList ? el.taskList.querySelector('.tbl-body') : null;
  }
  if (view === 'analytics') return $('#view-analytics .analytics-grid') || $('#view-analytics');
  if (view === 'memory') return el.noteList;
  if (view === 'skills') return $('#skillList');
  return null;
}

function saveViewScroll(view) {
  const node = viewScrollNode(view);
  if (node) app.viewScroll[view] = node.scrollTop || 0;
}

function restoreViewScroll(view) {
  if (!Object.prototype.hasOwnProperty.call(app.viewScroll, view)) return;
  const node = viewScrollNode(view);
  if (!node) return;
  node.scrollTop = Number.isFinite(app.viewScroll[view]) ? app.viewScroll[view] : 0;
}

const ROVING_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

function rovingTarget(ev, items) {
  if (!ROVING_KEYS.has(ev.key) || !items.length) return null;
  const cur = items.indexOf(document.activeElement);
  if (cur < 0) return null;
  let next = cur;
  if (ev.key === 'Home') next = 0;
  else if (ev.key === 'End') next = items.length - 1;
  else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') next = (cur - 1 + items.length) % items.length;
  else next = (cur + 1) % items.length;
  return items[next];
}

function handleRovingKeydown(ev, container, selector) {
  const items = $$(selector, container).filter(
    (node) => !node.disabled && !node.hidden && node.getAttribute('aria-disabled') !== 'true'
  );
  const target = rovingTarget(ev, items);
  if (!target) return;
  ev.preventDefault();
  target.focus();
  target.click();
}

function hasEverConnected(data) {
  // 顶层布尔字段优先（清空数据时会被明确置回 false），缺字段的旧快照再回退 server 摘要
  if (data && typeof data === 'object' && typeof data.hasEverConnectedAgent === 'boolean') return data.hasEverConnectedAgent;
  return data?.server?.hasEverConnectedAgent === true;
}

function isFirstRunData(data) {
  const agents = Array.isArray(data?.agents) ? data.agents : [];
  return agents.length === 0 && !hasEverConnected(data);
}

function parseLocationHash() {
  const raw = String(location.hash || '').replace(/^#/, '');
  if (!raw) return { view: '', tab: '' };
  const qIndex = raw.indexOf('?');
  const viewPart = qIndex >= 0 ? raw.slice(0, qIndex) : raw;
  const view = VIEW_META[viewPart] ? viewPart : '';
  let tab = '';
  if (view === 'roster' && qIndex >= 0) {
    const params = new URLSearchParams(raw.slice(qIndex + 1));
    const t = params.get('tab');
    if (t === 'join' || t === 'members') tab = t;
  }
  return { view, tab };
}

function hashForView(view) {
  if (view === 'roster' && app.rosterTab === 'join') return '#roster?tab=join';
  if (view === 'roster' && app.rosterTab === 'members') return '#roster?tab=members';
  return `#${view}`;
}

/** AI 成员双分页：同一份 #joinPage 在接入页与成员页第二分页之间复用移动，始终只有一个 ID */
function placeJoinPage() {
  const page = $('#joinPage');
  if (!page) return;
  const inRoster = app.view === 'roster' && app.rosterTab === 'join' && !app.joinLocked;
  const target = inRoster ? $('#rosterJoinSlot') : $('#joinHome');
  if (target && page.parentElement !== target) target.appendChild(page);
  page.dataset.context = inRoster ? 'roster' : 'home';
}

function syncRosterTabUi() {
  const tab = app.rosterTab === 'join' ? 'join' : 'members';
  app.rosterTab = tab;
  const tabs = $('#rosterTabs');
  if (tabs) {
    $$('[data-roster-tab]', tabs).forEach((btn) => {
      const on = btn.dataset.rosterTab === tab;
      btn.classList.toggle('is-on', on);
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.setAttribute('data-state', on ? 'active' : 'inactive');
      btn.tabIndex = on ? 0 : -1;
    });
  }
  const panelM = $('#rosterPanelMembers');
  const panelJ = $('#rosterPanelJoin');
  if (panelM) panelM.hidden = tab !== 'members';
  if (panelJ) panelJ.hidden = tab !== 'join';
  placeJoinPage();
  if (app.view === 'roster') {
    const hash = hashForView('roster');
    if (location.hash !== hash) history.replaceState(null, '', hash);
    if (tab === 'join') {
      renderJoinPage(app.data);
      loadJoinData();
    }
  }
}

function setRosterTab(tab) {
  app.rosterTab = tab === 'join' ? 'join' : 'members';
  syncRosterTabUi();
  if (app.rosterTab === 'join') {
    const slot = $('#rosterJoinSlot');
    if (slot) slot.scrollTop = 0;
  }
}

/** 导航 Tabs：补齐 tablist/tab/tabpanel、aria-selected 与 roving tabindex（不改 DOM 结构/class） */
function setupNavTabs() {
  if (!el.nav) return;
  el.nav.setAttribute('role', 'tablist');
  el.nav.setAttribute('aria-orientation', 'vertical');
  el.nav.setAttribute('data-slot', 'tabs-list');
  el.nav.setAttribute('data-orientation', 'vertical');
  $$('.nav-item', el.nav).forEach((btn) => {
    const view = btn.dataset.view;
    if (!view) return;
    if (!btn.id) btn.id = `nav-tab-${view}`;
    btn.setAttribute('type', 'button');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-slot', 'tabs-trigger');
    btn.setAttribute('aria-controls', `view-${view}`);
    const panel = document.getElementById(`view-${view}`);
    if (panel) {
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', btn.id);
      panel.setAttribute('tabindex', '0');
      panel.setAttribute('data-slot', 'tabs-content');
    }
  });
  el.nav.addEventListener('keydown', (ev) => {
    if (app.joinLocked && ev.target instanceof Element && ev.target.closest('.nav-item')) {
      const view = ev.target.closest('.nav-item').dataset.view;
      if (view === 'join' && ['ArrowDown', 'ArrowRight', 'End'].includes(ev.key)) {
        ev.preventDefault();
        showJoinLockedHint('chat');
        return;
      }
    }
    handleRovingKeydown(ev, el.nav, '.nav-item');
  });
}

function applyNavLock() {
  if (!el.nav) return;
  const locked = !!app.joinLocked;
  el.nav.dataset.locked = locked ? 'true' : 'false';
  document.body.classList.toggle('join-locked', locked);
  $$('.nav-item', el.nav).forEach((btn) => {
    const block = locked && btn.dataset.view !== 'join';
    btn.classList.toggle('is-locked', block);
    if (block) {
      btn.setAttribute('aria-disabled', 'true');
      btn.setAttribute('data-locked', 'true');
      btn.tabIndex = -1;
    } else {
      btn.removeAttribute('aria-disabled');
      btn.removeAttribute('data-locked');
    }
  });
  // 解锁后一级导航不再保留「接入指令」：接入说明统一收进 AI 成员 → 接入新 AI 分页
  const joinBtn = $('.nav-item[data-view="join"]', el.nav);
  if (joinBtn) {
    joinBtn.hidden = !locked;
    if (!locked) {
      joinBtn.classList.remove('is-active');
      joinBtn.setAttribute('aria-selected', 'false');
      joinBtn.setAttribute('data-state', 'inactive');
      joinBtn.tabIndex = -1;
      joinBtn.removeAttribute('aria-current');
    } else if (app.view === 'join') {
      joinBtn.classList.add('is-active');
      joinBtn.setAttribute('aria-selected', 'true');
      joinBtn.setAttribute('data-state', 'active');
      joinBtn.setAttribute('aria-current', 'page');
      joinBtn.tabIndex = 0;
    }
  }
}

function showJoinLockedHint(targetView) {
  const label = VIEW_META[targetView]?.title || '其他分栏';
  if (app.view !== 'join') setView('join');
  else applyNavLock();
  if (location.hash !== '#join') history.replaceState(null, '', '#join');
  toast(`还没有 AI 成员接入：请先复制「接入指令」接入 AI，完成后即可使用「${label}」等分栏`, 'warn');
  const joinBtn = $('.nav-item[data-view="join"]', el.nav);
  if (joinBtn) joinBtn.focus({ preventScroll: true });
}

/** 根据 state.agents / hasEverConnectedAgent 同步接入页锁定、首次态与默认页 */
function syncJoinLock() {
  const data = app.data;
  if (!data) return;
  const first = isFirstRunData(data);
  // 只有从未接入过任何成员的首次态才锁定在接入页；历史接入记录（hasEverConnectedAgent=true）即使当前无在线成员也直接进常规工作区
  const locked = first;
  app.joinLocked = locked;
  app.firstRun = first;
  if (first) app.firstRunArmed = true;

  if (locked) {
    app.pendingDeepJoin = false;
    if (app.view !== 'join') {
      const prev = app.view;
      app.view = 'join';
      setView('join');
      toast(`还没有 AI 成员接入：请先复制「接入指令」接入 AI，完成后即可使用「${VIEW_META[prev]?.title || '其他分栏'}」等分栏`, 'warn');
    } else {
      applyNavLock();
      const joinBtn = $('.nav-item[data-view="join"]', el.nav);
      if (joinBtn) joinBtn.tabIndex = 0;
      placeJoinPage();
    }
    app.bootResolved = true;
    return;
  }

  // 已解锁：常规态一级导航不显示接入指令；旧 ?drawer=join 深链定位到「AI 成员 → 接入新 AI」
  if (app.pendingDeepJoin) {
    app.pendingDeepJoin = false;
    app.firstRunArmed = false;
    app.bootResolved = true;
    setView('roster', { tab: 'join' });
    return;
  }
  if (app.view === 'join') {
    if (!app.bootResolved && !app.explicitHash) {
      // 刷新/首次打开（默认 #join，非显式深链）且已有成员：默认进入指挥聊天
      app.firstRunArmed = false;
      app.bootResolved = true;
      setView('chat');
      return;
    }
    // 首次接入成功：不再停留接入页等待点击，直接自动进入指挥聊天（不依赖任何按钮/提示）
    const wasArmed = app.firstRunArmed;
    app.firstRunArmed = false;
    app.bootResolved = true;
    applyNavLock();
    placeJoinPage();
    setView('chat');
    if (wasArmed) {
      toast('AI 已接入，全部分栏已解锁，已自动进入指挥聊天', 'ok');
    }
    return;
  }
  app.firstRunArmed = false;
  app.bootResolved = true;
  applyNavLock();
  placeJoinPage();
}

/** 分段筛选/切换组：保留既有 aria-pressed，补 roving tabindex 与方向键选择 */
function setupSegmented(container, selector) {
  if (!container) return;
  container.addEventListener('keydown', (ev) => handleRovingKeydown(ev, container, selector));
}

function syncTriggerExpanded(trigger, expanded) {
  if (!trigger || typeof trigger.setAttribute !== 'function') return;
  if (trigger.hasAttribute('aria-expanded') || trigger.hasAttribute('aria-haspopup')) {
    trigger.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }
}

function initDialogTriggers() {
  $$('button:not([type])').forEach((btn) => btn.setAttribute('type', 'button'));
  if (el.modal) {
    el.modal.setAttribute('data-state', el.modal.hidden ? 'closed' : 'open');
    el.modal.setAttribute('data-slot', 'dialog-overlay');
  }
  if (el.modalCard) {
    el.modalCard.setAttribute('data-slot', 'dialog-content');
    el.modalCard.setAttribute('data-state', el.modal.hidden ? 'closed' : 'open');
  }
  if (el.drawer) {
    el.drawer.setAttribute('data-slot', 'sheet-content');
    el.drawer.setAttribute('data-state', el.drawer.classList.contains('is-open') ? 'open' : 'closed');
    el.drawer.setAttribute('aria-describedby', 'drawerBody');
  }
  [['#btn-rules'], ['#btn-save'], ['#btn-settings']].forEach(([sel]) => {
    const node = $(sel);
    if (!node) return;
    node.setAttribute('aria-haspopup', 'dialog');
    node.setAttribute('aria-controls', 'drawer');
    node.setAttribute('aria-expanded', 'false');
  });
  if (el.directiveChip) {
    el.directiveChip.setAttribute('aria-haspopup', 'dialog');
    el.directiveChip.setAttribute('aria-expanded', 'false');
    if (el.directiveChip.tagName !== 'BUTTON') {
      el.directiveChip.setAttribute('role', 'button');
      if (!el.directiveChip.hasAttribute('tabindex')) el.directiveChip.tabIndex = 0;
      el.directiveChip.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          el.directiveChip.click();
        }
      });
    }
  }
}

function setView(view, opts = {}) {
  if (!VIEW_META[view]) view = app.joinLocked ? 'join' : 'chat';
  if (app.joinLocked && view !== 'join') {
    showJoinLockedHint(view);
    return false;
  }
  if (app.view && app.view !== view) saveViewScroll(app.view);
  if (view === 'roster' && (opts.tab === 'join' || opts.tab === 'members')) app.rosterTab = opts.tab;
  app.view = view;
  $$('.nav-item', el.nav).forEach((btn) => {
    const active = btn.dataset.view === view;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
    btn.setAttribute('data-state', active ? 'active' : 'inactive');
    btn.tabIndex = active ? 0 : -1;
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  $$('.view').forEach((node) => {
    const active = node.id === `view-${view}`;
    node.classList.toggle('is-active', active);
    node.setAttribute('aria-hidden', active ? 'false' : 'true');
    node.setAttribute('data-state', active ? 'active' : 'inactive');
  });
  applyNavLock();
  el.viewTitle.textContent = VIEW_META[view].title;
  el.viewSub.textContent = VIEW_META[view].sub;
  if (view === 'roster') {
    syncRosterTabUi();
  } else {
    placeJoinPage();
  }
  const nextHash = hashForView(view);
  if (location.hash !== nextHash) history.replaceState(null, '', nextHash);
  restoreViewScroll(view);
  if (view === 'chat') autoGrow();
  if (view === 'analytics') renderAnalytics(app.data);
  if (view === 'skills') refreshSkills();
  if (view === 'join') {
    renderJoinPage(app.data);
    loadJoinData();
  }
  return true;
}

/* --------------------------------------------------------- 增量状态合并 */

function applyStatePatch(msg) {
  if (!app.data) {
    send({ type: 'state.get' });
    return;
  }
  if (app.stateRev !== null && msg.baseRev !== app.stateRev) {
    // 版本对不上（例如刚重连漏包）：拉一次全量兜底
    app.stateRev = null;
    send({ type: 'state.get' });
    return;
  }
  app.stateRev = msg.rev;
  const c = msg.changes || {};
  if (Object.prototype.hasOwnProperty.call(c, 'directive')) app.data.directive = c.directive;
  if (Object.prototype.hasOwnProperty.call(c, 'hasEverConnectedAgent')) app.data.hasEverConnectedAgent = !!c.hasEverConnectedAgent;
  if (Array.isArray(c.agents)) app.data.agents = c.agents;
  if (Array.isArray(c.tasks)) app.data.tasks = c.tasks;
  if (Object.prototype.hasOwnProperty.call(c, 'analytics')) app.data.analytics = c.analytics;
  if (Array.isArray(c.notes)) app.data.notes = c.notes;
  if (Object.prototype.hasOwnProperty.call(c, 'skills')) {
    app.data.skills = Array.isArray(c.skills) ? c.skills : [];
    app.skillsCache = null;
  }
  if (Object.prototype.hasOwnProperty.call(c, 'settings')) {
    app.data.settings = c.settings && typeof c.settings === 'object' ? c.settings : {};
    app.taskRigor = rigorFromSettingsData(app.data);
  }
  if (msg.server) {
    app.data.server = msg.server;
    if (msg.server.projectRoot) app.workspaceRoot = String(msg.server.projectRoot);
  }
  if (msg.totalMessages !== undefined) app.data.totalMessages = msg.totalMessages;
  if (Array.isArray(c.messages) && c.messages.length) {
    if (!Array.isArray(app.data.messages)) app.data.messages = [];
    const have = new Set(app.data.messages.map((m) => m.id));
    for (const m of c.messages) {
      if (m && !have.has(m.id)) {
        app.data.messages.push(m);
        have.add(m.id);
        if (m.kind === 'answer') applyIncomingAnswerLocally(m);
      }
    }
  }
  renderAll();
  if (Object.prototype.hasOwnProperty.call(c, 'skills') && app.view === 'skills') refreshSkills();
  if (Object.prototype.hasOwnProperty.call(c, 'settings') && isDrawerOpen('settings')) updateRigorSettingsUi();
}

/* --------------------------------------------------------- 全局渲染 */

function brandFromProjectRoot(root) {
  const raw = String(root ?? '').trim();
  if (!raw) return 'VIRTUALTEAM';
  const norm = raw.replace(/[\\/]+$/, '');
  if (/^[A-Za-z]:$/.test(norm)) return 'VIRTUALTEAM';
  const parts = norm.split(/[\\/]+/).filter(Boolean);
  const base = (parts[parts.length - 1] || '').trim();
  if (!base || base === '.' || base === '..' || /^[A-Za-z]:$/.test(base)) return 'VIRTUALTEAM';
  return base.toUpperCase();
}

function renderBrand(data) {
  const node = $('#brandName');
  const root = (data && data.server && data.server.projectRoot) || app.workspaceRoot || '';
  const text = brandFromProjectRoot(root);
  if (node) {
    if (node.textContent !== text) node.textContent = text;
    node.title = root ? `项目目录：${root}` : '项目目录';
  }
  const title = `${text} · 虚拟团队指挥台`;
  if (document.title !== title) document.title = title;
}

function renderAll() {
  const data = app.data;
  if (!data) return;
  syncJoinLock();
  renderBrand(data);
  renderDirective(data.directive);
  renderJoinPage(data);
  renderRoster(data);
  renderTasks(data);
  renderAnalytics(data);
  renderNotes(data);
  renderSkills(data);
  renderBadges(data);
  renderChatEmpty(data);
  renderChat(data);
  renderDecision(data);
}

function renderBadges(data) {
  const online = data.agents.filter((a) => a.online).length;
  const open = data.tasks.filter((t) => !['done', 'cancelled'].includes(t.status)).length;
  const total = data.totalMessages ?? data.messages.length;
  const skills = Array.isArray(data.skills) ? data.skills : [];
  const enabledSkills = skills.filter((s) => s.enabled).length;
  const sig = `${total}|${online}|${open}|${data.notes.length}|${enabledSkills}`;
  if (sig === app.sig.badges) return;
  app.sig.badges = sig;
  $('#badge-chat').textContent = String(total);
  $('#badge-roster').textContent = String(online);
  $('#badge-tasks').textContent = String(open);
  $('#badge-memory').textContent = String(data.notes.length);
  const skillBadge = $('#badge-skills');
  if (skillBadge) skillBadge.textContent = String(enabledSkills);
}

function renderDirective(directive) {
  const sig = JSON.stringify(directive);
  if (sig === app.sig.directive) return;
  app.sig.directive = sig;
  const chip = el.directiveChip;
  if (!directive) {
    chip.classList.add('is-empty');
    el.directiveText.textContent = '尚未下达方向';
    chip.title = '尚未下达方向';
    chip.setAttribute('aria-label', '尚未下达方向');
    return;
  }
  chip.classList.remove('is-empty');
  el.directiveText.textContent = directive.text;
  chip.title = `${directive.text}\n—— ${directive.by?.name || '队长'} · ${hhmmss(directive.at)}`;
  chip.setAttribute('aria-label', `查看当前方向：${directive.text}`);
}

/* --------------------------------------------------------- 聊天 */

// 同一个人连续发言（≤2 分钟）归为一组：后续消息不再重复头像/姓名/角色/时间
const CHAT_GROUP_GAP = 2 * 60 * 1000;

function chatKindOf(msg) {
  const kind = msg && msg.kind !== undefined ? msg.kind : 'text';
  return kind === 'chat' ? 'text' : kind;
}

function isGroupContinuation(prev, msg) {
  if (!prev || !msg || !prev.from || !msg.from) return false;
  const prevKind = chatKindOf(prev);
  const msgKind = chatKindOf(msg);
  if (prevKind === 'system' || msgKind === 'system') return false;
  if (prevKind === 'question' || msgKind === 'question') return false;
  if (prevKind === 'directive' || msgKind === 'directive') return false;
  if (prevKind !== msgKind) return false;
  if (prev.from.id !== msg.from.id || prev.from.role !== msg.from.role) return false;
  const gap = Number(msg.ts) - Number(prev.ts);
  return gap >= 0 && gap <= CHAT_GROUP_GAP;
}

/* --------------------------------------------------------- 附件资源卡（AI→人 URL 自动展示） */

const ATT_MAX_ITEMS = 6;
const ATT_MAX_URL_LEN = 2048;
const ATT_URL_RE = /(?:https?:\/\/|\/api\/files\/)[^\s"'<>`\\\u0080-\uffff]+/gi;
const ATT_IMG_EXT_RE = /\.(?:png|jpe?g|gif|webp)$/i;
const ATT_ZIP_EXT_RE = /\.(?:zip|rar|7z|tar|gz|tgz)$/i;
const ATT_TEXT_EXT_RE = /\.(?:txt|md|markdown|json|jsonl|js|mjs|cjs|jsx|ts|tsx|py|html?|css|scss|less|csv|tsv|log|xml|ya?ml|toml|ini|conf|c|cc|cpp|cxx|h|hh|hpp|java|go|rs|sh|bash|zsh|bat|cmd|ps1|sql|vue|svelte|php|rb|kt|swift|env|gitignore)$/i;
// 允许 /api/files/<uuid>.<ext>；图片与文本/代码附件共用，具体类型由 kind/扩展名区分
const ATT_FILE_PATH_RE = /^\/api\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,12}$/i;
const ATT_LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]', '::1'];
const ATT_TAIL_PUNCT_RE = /[.,;:!?'"`。，、；：！？）】》」』”’…]+$/u;
const ATT_ICON_PATHS = {
  image: ['M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M8.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'm21 15-5-5L5 21'],
  archive: ['M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z', 'M5 10v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8', 'M10 14h4'],
  file: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M8 13h8', 'M8 17h5'],
  link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
};

function attIcon(kind) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of ATT_ICON_PATHS[kind] || ATT_ICON_PATHS.link) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}

function attTrimTail(raw) {
  let s = String(raw || '');
  let prev;
  do {
    prev = s;
    s = s.replace(ATT_TAIL_PUNCT_RE, '');
    while (s.endsWith(')') && (s.match(/\(/g) || []).length < (s.match(/\)/g) || []).length) s = s.slice(0, -1);
    while (s.endsWith(']') && (s.match(/\[/g) || []).length < (s.match(/\]/g) || []).length) s = s.slice(0, -1);
  } while (s !== prev);
  return s;
}

function attSafeUrl(raw) {
  if (!raw || raw.length > ATT_MAX_URL_LEN) return null;
  let u;
  try {
    u = new URL(raw, location.origin);
  } catch {
    return null;
  }
  if (u.username || u.password) return null;
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!/^https?:\/\//i.test(raw)) {
    if (u.origin !== location.origin) return null;
    if (!ATT_FILE_PATH_RE.test(u.pathname)) return null;
    return u;
  }
  // 本机保存的历史消息里可能是旧端口的绝对 URL：统一重写到当前服务 origin
  if (ATT_LOOPBACK_HOSTS.includes(u.hostname) && ATT_FILE_PATH_RE.test(u.pathname)) {
    try {
      return new URL(u.pathname + u.search, location.origin);
    } catch {
      return null;
    }
  }
  return u;
}

function attDecodeName(pathname) {
  const seg = String(pathname || '').split('/').filter(Boolean).pop() || '';
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
}

function attClassify(u, prefix) {
  if (prefix === 'img') return 'image';
  if (prefix === 'zip') return 'archive';
  if (prefix === 'file') return 'file';
  if (prefix === 'url') return 'link';
  if (ATT_IMG_EXT_RE.test(u.pathname)) return 'image';
  if (ATT_ZIP_EXT_RE.test(u.pathname)) return 'archive';
  if (ATT_TEXT_EXT_RE.test(u.pathname)) return 'file';
  return 'link';
}

function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function safeDecodeURIComponent(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return String(raw || '');
  }
}

/** 气泡正文展示用：只剥离 extractAttachments 实际识别为合法附件的显式行（复用同一解析规则，无效/普通 [img]/[file] 文本保留） */
function stripAttachmentLines(text) {
  const raw = String(text ?? '');
  if (!raw) return '';
  const { explicitLines } = parseAttachmentData(raw);
  if (!explicitLines.size) return raw.replace(/^\n+|\n+$/g, '');
  return raw
    .split(/\r?\n/)
    .filter((_, index) => !explicitLines.has(index))
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

function extractAttachments(text) {
  return parseAttachmentData(text).items;
}

function parseAttachmentData(text) {
  const out = [];
  const explicitLines = new Set();
  if (!text) return { items: out, explicitLines };
  const seen = new Set();
  const src = String(text);
  const lines = src.split(/\r?\n/);

  // 显式附件行：[img] <url> 与 [file] <url> <encodeURIComponent(原名)> <字节数>
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    if (out.length >= ATT_MAX_ITEMS) break;
    const line = lines[lineIndex];
    const m = line.match(/^\s*\[(img|file)\]\s+(\S+)(?:\s+(.*))?$/i);
    if (!m) continue;
    const prefix = m[1].toLowerCase();
    const raw = attTrimTail(m[2]);
    const u = attSafeUrl(raw);
    if (!u) continue;
    explicitLines.add(lineIndex);
    if (seen.has(u.href)) continue;
    seen.add(u.href);
    if (prefix === 'file') {
      const rest = String(m[3] || '').trim().split(/\s+/);
      let name = rest[0] ? safeDecodeURIComponent(rest[0]) : '';
      if (!name) name = attDecodeName(u.pathname) || '文本文件';
      const sizeNum = rest[1] ? Number.parseInt(rest[1], 10) : NaN;
      const sizeText = Number.isFinite(sizeNum) && sizeNum >= 0 ? formatFileSize(sizeNum) : '';
      const ext = (name.match(/\.[a-z0-9]{1,12}$/i) || [''])[0].replace(/^\./, '').toUpperCase();
      const meta = [u.host, ext ? `${ext} 文本` : '文本文件', sizeText, '点击下载'].filter(Boolean).join(' · ');
      out.push({ type: 'file', href: u.href, name, meta });
    } else {
      const file = attDecodeName(u.pathname);
      const imgName = file && ATT_IMG_EXT_RE.test(file) ? file : '图片';
      out.push({ type: 'image', href: u.href, name: imgName, meta: `${u.host} · 图片` });
    }
  }

  for (const m of src.matchAll(ATT_URL_RE)) {
    if (out.length >= ATT_MAX_ITEMS) break;
    const rawStart = m.index;
    if (m[0].startsWith('/api/files/') && rawStart > 0 && /[A-Za-z0-9_./-]/.test(src[rawStart - 1])) continue;
    const raw = attTrimTail(m[0]);
    const u = attSafeUrl(raw);
    if (!u) continue;
    const before = src.slice(0, rawStart);
    const pm = before.match(/(?:^|\s)\[(img|zip|url|file)\][ \t]*$/i);
    const prefix = pm ? pm[1].toLowerCase() : null;
    const href = u.href;
    if (seen.has(href)) continue;
    seen.add(href);
    const type = attClassify(u, prefix);
    const file = attDecodeName(u.pathname);
    if (type === 'image') {
      const imgName = file && ATT_IMG_EXT_RE.test(file) ? file : '图片';
      out.push({ type, href, name: imgName, meta: `${u.host} · 图片` });
    } else if (type === 'archive') {
      out.push({ type, href, name: file && ATT_ZIP_EXT_RE.test(file) ? file : '压缩包', meta: `${u.host} · 压缩包 · 点击下载` });
    } else if (type === 'file') {
      out.push({ type, href, name: file || '文本文件', meta: `${u.host} · 文本文件 · 点击下载` });
    } else {
      const tail = `${u.pathname === '/' ? '' : u.pathname}${u.search}`.slice(0, 80);
      out.push({ type, href, name: u.host, meta: tail || '打开网页' });
    }
  }
  return { items: out, explicitLines };
}

function buildAttachmentNode(item) {
  const a = document.createElement('a');
  a.href = item.href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.title = item.href;
  if (item.type === 'image') {
    a.className = 'att-image';
    a.setAttribute('aria-label', `查看图片：${item.name || '图片'}`);
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.alt = item.name || '图片';
    img.addEventListener('error', () => {
      const fb = document.createElement('a');
      fb.className = 'att-fallback';
      fb.href = item.href;
      fb.target = '_blank';
      fb.rel = 'noopener noreferrer';
      fb.title = item.href;
      const fbIcon = document.createElement('span');
      fbIcon.className = 'att-icon';
      fbIcon.setAttribute('aria-hidden', 'true');
      fbIcon.appendChild(attIcon('image'));
      const fbMain = document.createElement('span');
      fbMain.className = 'att-main';
      fbMain.textContent = '图片无法加载 · 点击打开链接';
      fb.appendChild(fbIcon);
      fb.appendChild(fbMain);
      if (a.parentNode) a.replaceWith(fb);
    }, { once: true });
    img.src = item.href;
    a.appendChild(img);
    return a;
  }
  const isFile = item.type === 'archive' || item.type === 'file';
  a.className = isFile ? 'att-file' : 'att-link';
  if (isFile) a.setAttribute('download', item.name || '');
  if (item.type === 'file') a.dataset.kind = 'text';
  const icon = document.createElement('span');
  icon.className = 'att-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.appendChild(attIcon(item.type));
  const main = document.createElement('span');
  main.className = 'att-main';
  const name = document.createElement('span');
  name.className = 'att-name';
  name.textContent = item.name;
  const meta = document.createElement('span');
  meta.className = 'att-meta';
  meta.textContent = item.meta;
  main.appendChild(name);
  main.appendChild(meta);
  a.appendChild(icon);
  a.appendChild(main);
  if (item.type !== 'file') return a;

  // 文本附件：下载卡外提供「预览」按钮，仅同源 /api/files 白名单地址可预览
  const row = document.createElement('div');
  row.className = 'att-file-row';
  row.appendChild(a);
  if (isPreviewableTextUrl(item.href)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'soft-btn sm att-preview-btn';
    btn.dataset.attPreview = item.href;
    btn.dataset.attName = item.name || '文本文件';
    btn.textContent = '预览';
    btn.title = '预览文本';
    btn.setAttribute('aria-label', `预览文本：${item.name || '文本文件'}`);
    row.appendChild(btn);
  }
  return row;
}

function isPreviewableTextUrl(href) {
  try {
    const url = new URL(String(href || ''), location.origin);
    return url.origin === location.origin && ATT_FILE_PATH_RE.test(url.pathname);
  } catch {
    return false;
  }
}

let textPreviewSeq = 0;
const TEXT_PREVIEW_LIMIT = 500000;

/** 安全预览文本附件：只 fetch 同源文本接口，用 textContent 写入等宽 pre，绝不使用 innerHTML */
async function openTextPreview(href, rawName) {
  if (!isPreviewableTextUrl(href)) {
    toast('仅支持预览本站上传的文本附件', 'warn');
    return;
  }
  const url = new URL(href, location.origin);
  const name = String(rawName || '文本文件');
  const seq = ++textPreviewSeq;
  const body = document.createElement('div');
  body.className = 'text-preview';
  const meta = document.createElement('div');
  meta.className = 'text-preview-meta';
  const nameSpan = document.createElement('span');
  nameSpan.className = 'text-preview-name';
  nameSpan.textContent = name;
  const dl = document.createElement('a');
  dl.className = 'text-preview-download';
  dl.href = url.href;
  dl.download = name;
  dl.textContent = '下载原文件';
  dl.target = '_blank';
  dl.rel = 'noopener noreferrer';
  meta.appendChild(nameSpan);
  meta.appendChild(dl);
  const pre = document.createElement('pre');
  pre.className = 'text-preview-pre';
  pre.id = 'textPreviewContent';
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', `文本预览内容：${name}`);
  pre.dataset.state = 'loading';
  pre.textContent = '正在加载文本…';
  body.appendChild(meta);
  body.appendChild(pre);
  openModal({
    title: `文本预览 · ${name}`,
    body,
    submitText: '关闭',
    hideCancel: true,
    onSubmit: () => true,
  });
  try {
    const res = await fetch(url.href, { method: 'GET', headers: { Accept: 'text/plain' }, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text/plain')) throw new Error('返回内容不是纯文本');
    const text = await res.text();
    if (seq !== textPreviewSeq || el.modal.hidden) return;
    const clipped = text.length > TEXT_PREVIEW_LIMIT;
    pre.textContent = clipped
      ? `${text.slice(0, TEXT_PREVIEW_LIMIT)}\n\n…（内容较长，仅预览前 ${TEXT_PREVIEW_LIMIT} 字符；完整内容请下载查看）`
      : text;
    pre.dataset.state = 'ready';
    pre.dataset.clipped = clipped ? 'true' : 'false';
    pre.scrollTop = 0;
  } catch (err) {
    if (seq !== textPreviewSeq || el.modal.hidden) return;
    pre.dataset.state = 'error';
    pre.textContent = `预览加载失败：${err && err.message ? err.message : '请求失败'}。请使用下载链接查看原文件。`;
  }
}

function buildAttachments(text) {
  const items = extractAttachments(text);
  if (!items.length) return null;
  const list = document.createElement('div');
  list.className = 'att-list';
  for (const item of items) list.appendChild(buildAttachmentNode(item));
  return list;
}

function chatSafeId(raw) {
  return String(raw || '').replace(/[^\w-]/g, '_') || 'unknown';
}

function chatCount(n) {
  const num = Number.isFinite(Number(n)) ? Math.max(0, Math.round(Number(n))) : 0;
  return String(num).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function isLongChatText(text) {
  const s = String(text || '');
  if (s.length > 220) return true;
  const lines = s.split('\n');
  if (lines.length > 5) return true;
  return lines.some((line) => line.length > 160);
}

/* --------------------------------------------------------- 安全 Markdown（AI 消息） */

function isSafeHttpLink(url) {
  const raw = String(url || '').trim();
  if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 行内解析：只创建文本/受控元素节点，永远不把原始 HTML 写入 DOM */
function appendMarkdownInline(parent, text) {
  const src = String(text ?? '');
  const re = /(`+)([^`]*?)\1|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|\*([^*\n]+?)\*|_([^_\n]+?)_|\[([^\]\n]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) parent.appendChild(document.createTextNode(src.slice(last, m.index)));
    if (m[1] !== undefined) {
      const code = document.createElement('code');
      code.className = 'md-inline-code';
      code.textContent = m[2] || '';
      parent.appendChild(code);
    } else if (m[3] !== undefined || m[4] !== undefined) {
      const strong = document.createElement('strong');
      appendMarkdownInline(strong, m[3] !== undefined ? m[3] : m[4]);
      parent.appendChild(strong);
    } else if (m[5] !== undefined || m[6] !== undefined) {
      const em = document.createElement('em');
      appendMarkdownInline(em, m[5] !== undefined ? m[5] : m[6]);
      parent.appendChild(em);
    } else if (m[7] !== undefined) {
      const label = m[7];
      const href = m[8];
      if (isSafeHttpLink(href)) {
        const a = document.createElement('a');
        a.className = 'md-link';
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer nofollow';
        a.title = href;
        appendMarkdownInline(a, label);
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(label));
      }
    }
    last = re.lastIndex;
  }
  if (last < src.length) parent.appendChild(document.createTextNode(src.slice(last)));
}

/** 安全 Markdown -> DocumentFragment：先按行分块，所有内容通过 textContent 写入，天然转义原始 HTML */
function buildSafeMarkdown(text) {
  const root = document.createDocumentFragment();
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  let i = 0;

  const appendBlocks = (target, blockLines) => {
    let idx = 0;
    const isBlockStart = (line) => {
      const t = line.trim();
      return (
        !t ||
        /^(`{3,}|~{3,})/.test(t) ||
        /^#{1,4}\s+/.test(t) ||
        /^(?:[-*_])(?:\s*(?:[-*_])\s*){2,}$/.test(t) ||
        /^\s{0,3}>/.test(line) ||
        /^\s*[-*+]\s+/.test(line) ||
        /^\s*\d+[.)]\s+/.test(line)
      );
    };
    while (idx < blockLines.length) {
      const line = blockLines[idx];
      const trimmed = line.trim();
      if (!trimmed) {
        idx += 1;
        continue;
      }
      // 围栏代码块
      const fence = trimmed.match(/^(`{3,}|~{3,})\s*([\w.+-]*)/);
      if (fence) {
        const marker = fence[1][0];
        const fenceLen = fence[1].length;
        const lang = fence[2] || '';
        const codeLines = [];
        idx += 1;
        while (idx < blockLines.length) {
          const close = blockLines[idx].trim().match(/^(`{3,}|~{3,})\s*$/);
          if (close && close[1][0] === marker && close[1].length >= fenceLen) {
            idx += 1;
            break;
          }
          codeLines.push(blockLines[idx]);
          idx += 1;
        }
        const pre = document.createElement('pre');
        pre.className = 'md-code';
        if (lang) pre.dataset.lang = lang;
        const code = document.createElement('code');
        code.textContent = codeLines.join('\n');
        pre.appendChild(code);
        target.appendChild(pre);
        continue;
      }
      // 标题
      const heading = trimmed.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/);
      if (heading) {
        const tag = `h${heading[1].length}`;
        const node = document.createElement(tag);
        node.className = 'md-h';
        node.dataset.level = String(heading[1].length);
        appendMarkdownInline(node, heading[2]);
        target.appendChild(node);
        idx += 1;
        continue;
      }
      // 分割线
      if (/^(?:[-*_])(?:\s*(?:[-*_])\s*){2,}$/.test(trimmed)) {
        const hr = document.createElement('hr');
        hr.className = 'md-hr';
        target.appendChild(hr);
        idx += 1;
        continue;
      }
      // 引用
      if (/^\s{0,3}>/.test(line)) {
        const inner = [];
        while (idx < blockLines.length && /^\s{0,3}>/.test(blockLines[idx])) {
          inner.push(blockLines[idx].replace(/^\s{0,3}>\s?/, ''));
          idx += 1;
        }
        const quote = document.createElement('blockquote');
        quote.className = 'md-quote';
        appendBlocks(quote, inner);
        target.appendChild(quote);
        continue;
      }
      // 无序列表
      if (/^\s*[-*+]\s+/.test(line)) {
        const list = document.createElement('ul');
        list.className = 'md-list';
        while (idx < blockLines.length && /^\s*[-*+]\s+/.test(blockLines[idx])) {
          const item = document.createElement('li');
          appendMarkdownInline(item, blockLines[idx].replace(/^\s*[-*+]\s+/, ''));
          list.appendChild(item);
          idx += 1;
        }
        target.appendChild(list);
        continue;
      }
      // 有序列表
      if (/^\s*\d+[.)]\s+/.test(line)) {
        const list = document.createElement('ol');
        list.className = 'md-list';
        const startMatch = line.match(/^\s*(\d+)[.)]/);
        const startNum = startMatch ? Number(startMatch[1]) : 1;
        if (Number.isFinite(startNum) && startNum !== 1) list.start = startNum;
        while (idx < blockLines.length && /^\s*\d+[.)]\s+/.test(blockLines[idx])) {
          const item = document.createElement('li');
          appendMarkdownInline(item, blockLines[idx].replace(/^\s*\d+[.)]\s+/, ''));
          list.appendChild(item);
          idx += 1;
        }
        target.appendChild(list);
        continue;
      }
      // 段落（连续普通行合并，换行用 br）
      const paraLines = [];
      while (idx < blockLines.length && !isBlockStart(blockLines[idx])) {
        paraLines.push(blockLines[idx]);
        idx += 1;
      }
      if (!paraLines.length) {
        // 防御：遇到无法识别但非空的行，仍按段落消费一行，避免死循环
        paraLines.push(blockLines[idx]);
        idx += 1;
      }
      const p = document.createElement('p');
      p.className = 'md-p';
      paraLines.forEach((pl, pi) => {
        if (pi > 0) p.appendChild(document.createElement('br'));
        appendMarkdownInline(p, pl);
      });
      target.appendChild(p);
    }
  };

  appendBlocks(root, lines);
  return root;
}

function renderMessageText(node, text, isHuman) {
  if (isHuman) {
    node.textContent = String(text ?? '');
    return;
  }
  node.classList.add('md-body');
  node.setAttribute('data-slot', 'markdown');
  node.replaceChildren(buildSafeMarkdown(text));
}

function messageNode(msg, cont = false) {
  const wrap = document.createElement('div');
  const isHuman = msg.from?.role === 'human';
  const kind = chatKindOf(msg);
  const safeId = chatSafeId(msg.id);

  if (kind === 'system') {
    wrap.className = 'msg-system msg-event';
    wrap.dataset.kind = 'system';
    if (msg.id) wrap.dataset.msgId = msg.id;
    const dot = document.createElement('span');
    dot.className = 'msg-event-dot';
    dot.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.className = 'msg-system-text';
    text.textContent = String(msg.text ?? '');
    wrap.append(dot, text);
    return wrap;
  }

  wrap.className = `msg ${isHuman ? 'msg-human' : 'msg-ai'}`;
  if (cont) wrap.classList.add('is-cont');
  else wrap.classList.add('is-group-first');
  if (kind === 'task') wrap.classList.add('msg-task');
  if (kind === 'answer') wrap.classList.add('msg-answer');
  if (kind === 'directive') wrap.classList.add('msg-directive');
  if (kind === 'question') wrap.classList.add('msg-question');
  wrap.dataset.msgId = msg.id || '';
  wrap.dataset.kind = kind;
  wrap.dataset.fromId = msg.from?.id || '';
  wrap.dataset.fromRole = msg.from?.role || '';

  const avatarTone = isHuman ? 'human' : toneOf(msg.from);
  const avatar = createAvatarNode(msg.from?.name, avatarTone);

  const main = document.createElement('div');
  main.className = 'msg-main';

  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  meta.innerHTML = `<b>${esc(msg.from?.name)}</b>
    <span class="tag">${isHuman ? 'HUMAN' : esc(roleTag(msg.from))}</span>
    <time title="${hhmmss(msg.ts)}">${hhmm(msg.ts)}</time>`;

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  if (msg.replyToPreview) {
    const quote = document.createElement('div');
    quote.className = 'reply-quote';
    const who = String(msg.replyToFrom?.name || '成员');
    const preview = String(msg.replyToPreview);
    quote.title = `回复 ${who}：${preview}`;
    const label = document.createElement('span');
    label.className = 'reply-label';
    label.textContent = `↪ ${who}`;
    const text = document.createElement('span');
    text.className = 'reply-text';
    text.id = `msg-quote-${safeId}`;
    text.textContent = preview;
    quote.append(label, text);
    // 长引用默认单行省略，点击「展开」后可查看多行完整引用
    if (preview.length > 42 || preview.includes('\n')) {
      const exp = document.createElement('button');
      exp.type = 'button';
      exp.className = 'reply-expand';
      exp.textContent = '展开';
      exp.title = '展开引用';
      exp.setAttribute('aria-expanded', 'false');
      exp.setAttribute('aria-controls', text.id);
      exp.setAttribute('aria-label', `展开引用 ${who}`);
      exp.onclick = () => {
        const open = quote.classList.toggle('is-open');
        exp.setAttribute('aria-expanded', open ? 'true' : 'false');
        exp.textContent = open ? '收起' : '展开';
        exp.title = open ? '收起引用' : '展开引用';
      };
      quote.appendChild(exp);
    }
    bubble.appendChild(quote);
  }

  const bodyText = String(msg.text || '');
  const displayText = stripAttachmentLines(bodyText);
  const textNode = document.createElement('div');
  textNode.className = 'bubble-text';
  textNode.id = `msg-body-${safeId}`;
  renderMessageText(textNode, displayText, isHuman);
  if (!displayText.trim()) textNode.hidden = true;
  bubble.appendChild(textNode);

  // 超长/多段/长路径消息默认折叠 4 行，点击展开全文；保留完整文本于 DOM（不丢信息）
  if (displayText.trim() && isLongChatText(displayText)) {
    const lineCount = displayText.split('\n').length;
    bubble.classList.add('is-long', 'is-clamped');
    wrap.classList.add('is-long');
    const fold = document.createElement('div');
    fold.className = 'msg-fold';
    const hint = document.createElement('span');
    hint.className = 'msg-fold-hint';
    hint.textContent = `长消息 · ${chatCount(displayText.length)} 字 · ${chatCount(lineCount)} 行`;
    const toggle = document.createElement('button');
    toggle.className = 'msg-expand';
    toggle.type = 'button';
    toggle.textContent = '展开全文';
    toggle.title = '展开全文';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', textNode.id);
    toggle.setAttribute('aria-label', `展开全文，共 ${displayText.length} 字`);
    toggle.addEventListener('click', () => {
      const clamped = bubble.classList.toggle('is-clamped');
      const expanded = !clamped;
      wrap.classList.toggle('is-expanded', expanded);
      toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      toggle.setAttribute('aria-label', expanded ? '收起全文' : `展开全文，共 ${displayText.length} 字`);
      toggle.textContent = clamped ? '展开全文' : '收起';
      toggle.title = clamped ? '展开全文' : '收起';
    });
    fold.append(hint, toggle);
    bubble.appendChild(fold);
  }
  const attList = buildAttachments(bodyText);
  if (attList) bubble.appendChild(attList);

  if (kind === 'question') {
    if (msg.options?.length) {
      const box = document.createElement('div');
      box.className = 'q-options';
      msg.options.forEach((opt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = opt;
        btn.disabled = !!msg.answer;
        btn.addEventListener('click', () => {
          if (btn.disabled) return;
          if (!send({ type: 'answer', questionId: msg.id, text: opt })) return;
          btn.disabled = true;
          syncQuestionAnsweredLocally(msg.id, opt, localHumanActor());
        });
        box.appendChild(btn);
      });
      bubble.appendChild(box);
    }
    if (msg.answer) {
      const ans = document.createElement('div');
      ans.className = 'q-answer';
      ans.textContent = `答复 · ${msg.answer.by.name}：${msg.answer.text}`;
      bubble.appendChild(ans);
    }
  }

  if (msg.taskId) {
    const ref = document.createElement('button');
    ref.className = 'task-ref';
    ref.type = 'button';
    ref.dataset.taskId = msg.taskId;
    const task = (app.data?.tasks || []).find((t) => t.id === msg.taskId);
    ref.textContent = `任务 #${msg.taskId}${task ? ' · ' + task.title : ''}`;
    ref.title = task ? `查看任务：${task.title}` : '查看任务';
    ref.addEventListener('click', () => {
      setView('tasks');
      highlightTask(msg.taskId);
    });
    bubble.appendChild(ref);
  }

  const replyBtn = document.createElement('button');
  replyBtn.className = 'msg-reply';
  replyBtn.type = 'button';
  replyBtn.textContent = '回复';
  replyBtn.title = '回复这条消息';
  replyBtn.addEventListener('click', () => setReplyTarget(msg));

  main.appendChild(meta);
  if (cont) {
    // 续条不再重复头像/完整表头，但仍保留本条发送者与时间
    const contMeta = document.createElement('div');
    contMeta.className = 'msg-cont-meta';
    const contName = document.createElement('span');
    contName.className = 'msg-cont-name';
    contName.textContent = msg.from?.name || '';
    const contTime = document.createElement('time');
    contTime.className = 'msg-cont-time';
    contTime.textContent = hhmm(msg.ts);
    contTime.title = `${msg.from?.name || ''} · ${hhmmss(msg.ts)}`;
    contMeta.append(contName, contTime);
    main.appendChild(contMeta);
  }
  main.appendChild(bubble);
  main.appendChild(replyBtn);
  wrap.appendChild(avatar);
  wrap.appendChild(main);
  return wrap;
}

function updateLoadMore(data) {
  const total = data.totalMessages ?? data.messages.length;
  let btn = $('#loadOlder');
  if (data.messages.length < total) {
    if (!btn) {
      btn = document.createElement('button');
      btn.id = 'loadOlder';
      btn.type = 'button';
      btn.className = 'load-more';
      btn.addEventListener('click', loadOlderMessages);
      el.chatScroll.prepend(btn);
    }
    btn.disabled = !!app.loadingHistory;
    btn.textContent = app.loadingHistory
      ? '加载中…'
      : `加载更早消息（已显示 ${data.messages.length} / 共 ${total} 条）`;
  } else if (btn) {
    btn.remove();
  }
}

async function loadOlderMessages() {
  if (app.loadingHistory || !app.data || !app.data.messages.length) return;
  cancelChatAutoScroll();
  const first = app.data.messages[0];
  app.loadingHistory = true;
  updateLoadMore(app.data);
  try {
    const res = await fetch(`/api/messages?before=${encodeURIComponent(first.id)}&limit=100`);
    const data = await res.json();
    if (data.totalMessages !== undefined && app.data) app.data.totalMessages = data.totalMessages;
    const have = new Set(app.data.messages.map((m) => m.id));
    const older = (data.messages || []).filter((m) => m && !have.has(m.id));
    if (!older.length) {
      if (app.data) app.data.totalMessages = app.data.messages.length;
      toast('没有更早的消息了', 'warn');
      return;
    }
    const prevHeight = el.chatScroll.scrollHeight;
    const prevTop = el.chatScroll.scrollTop;
    app.data.messages = [...older, ...app.data.messages];
    resetChatView();
    renderChat(app.data);
    el.chatScroll.scrollTop = el.chatScroll.scrollHeight - prevHeight + prevTop;
  } catch {
    toast('加载更早消息失败，请稍后再试', 'err');
  } finally {
    app.loadingHistory = false;
    if (app.data) updateLoadMore(app.data);
  }
}

function setReplyTarget(msg) {
  app.replyTo = msg || null;
  if (!el.replyBar) return;
  el.replyBar.hidden = !app.replyTo;
  el.replyBarText.textContent = app.replyTo
    ? `回复 ${app.replyTo.from?.name || ''}：${String(app.replyTo.text || '').slice(0, 70)}`
    : '';
  if (app.replyTo) {
    setView('chat');
    el.chatInput.focus();
  }
}

function clearReply() {
  app.replyTo = null;
  if (el.replyBar) el.replyBar.hidden = true;
}

function cancelChatAutoScroll() {
  app.chatScrollGen = (app.chatScrollGen || 0) + 1;
  if (app.chatScrollTimer) {
    clearTimeout(app.chatScrollTimer);
    app.chatScrollTimer = null;
  }
  return app.chatScrollGen;
}

function localHumanActor() {
  const me = app.me || {};
  return { id: me.id || 'human', name: me.name || '队长', role: me.role || 'human' };
}

/** 本地即时回填提问答案：禁用选项、显示 q-answer，并只保留尚未回答的 pendingQuestion */
function syncQuestionAnsweredLocally(questionId, text, by, at) {
  if (!app.data || !Array.isArray(app.data.messages)) return;
  const q = app.data.messages.find((m) => m.id === questionId && m.kind === 'question');
  if (q && !q.answer) {
    q.answer = { text: String(text ?? ''), by: by || localHumanActor(), at: at || Date.now() };
  }
  app.pendingQuestion = [...app.data.messages].reverse().find((m) => m.kind === 'question' && !m.answer) || null;
  renderChat(app.data);
  renderDecision(app.data);
}

/** state.patch 只带新增 answer 消息时，把答案回填到对应的未答提问，避免 pendingQuestion 残留 */
function applyIncomingAnswerLocally(answerMsg) {
  if (!app.data || !Array.isArray(app.data.messages)) return;
  const text = String(answerMsg.text ?? '');
  const byId = answerMsg.from?.id;
  const reflected = app.data.messages.some(
    (m) => m.kind === 'question' && m.answer && m.answer.text === text && (!byId || m.answer.by?.id === byId)
  );
  if (reflected) return;
  const q = [...app.data.messages].reverse().find(
    (m) => m.kind === 'question' && !m.answer && (!answerMsg.taskId || m.taskId === answerMsg.taskId)
  );
  if (q) {
    q.answer = { text, by: answerMsg.from || localHumanActor(), at: answerMsg.ts || Date.now() };
  }
}

function appendGroupedMessage(scroll, node, msg, cont) {
  if (chatKindOf(msg) === 'system') {
    scroll.appendChild(node);
    return;
  }
  let group = null;
  if (cont && scroll.lastElementChild && scroll.lastElementChild.classList.contains('msg-group')) {
    group = scroll.lastElementChild;
  }
  if (!group) {
    group = document.createElement('div');
    const isHuman = msg.from?.role === 'human';
    group.className = `msg-group ${isHuman ? 'msg-group-human' : 'msg-group-ai'}`;
    group.dataset.fromId = msg.from?.id || '';
    group.dataset.fromRole = msg.from?.role || '';
    group.dataset.kind = chatKindOf(msg);
    scroll.appendChild(group);
  }
  group.appendChild(node);
}

/** 聊天空态动态化：首次引导 / 回访等待重连 / 有成员但暂无消息；几何头像 + 连接状态点 */
function renderChatEmpty(data) {
  const empty = el.chatEmpty || $('#chatEmpty');
  if (!empty) return;
  const title = $('#chatEmptyTitle');
  const text = $('#chatEmptyText');
  const avatar = $('#chatEmptyAvatar');
  const agents = Array.isArray(data?.agents) ? data.agents : [];
  const online = agents.filter((a) => a.online).length;
  const hasEver = hasEverConnected(data);
  let mode = 'team';
  let titleText = '还没有消息';
  let textContent = online > 0
    ? `${online} 位成员在线。向团队发言（@成员 定向提醒），或切到「下达方向」给经理一个新目标。`
    : '成员当前离线，重新接入后聊天会在这里继续。';
  if (!agents.length) {
    if (hasEver) {
      mode = 'returning';
      titleText = '等待成员重新接入';
      textContent = '成员都下线了。重新接入后聊天会在这里继续，已保存的聊天记录仍会保留。可前往「AI 成员 → 接入新 AI」分页重新连接 AI 成员。';
    } else {
      mode = 'first';
      titleText = 'AI 接入后这里会出现聊天';
      textContent = '接入成功后，你和 AI 团队的对话会出现在这里。打开左侧「接入指令」复制指令，发给能执行命令的 AI 即可。';
    }
  }
  empty.dataset.mode = mode;
  if (title) title.textContent = titleText;
  if (text) text.textContent = textContent;
  // 头像状态点反映可用连接：断连或团队全员离线时为 offline（首次/回访空态由 app.connected 决定）
  const teamOffline = agents.length > 0 && online === 0;
  if (avatar) avatar.dataset.state = app.connected && !teamOffline ? 'online' : 'offline';
  if (!data?.messages?.length) empty.style.display = '';
}

function renderChat(data) {
  const scroll = el.chatScroll;
  const nearBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
  let added = 0;

  for (let i = 0; i < data.messages.length; i += 1) {
    const msg = data.messages[i];
    const cont = isGroupContinuation(data.messages[i - 1], msg);
    const existing = app.msgNodes.get(msg.id);
    if (existing) {
      const answered = app.renderedQuestionAnswer.get(msg.id);
      const current = msg.answer ? msg.answer.text : null;
      if (msg.kind === 'question' && answered !== current) {
        const fresh = messageNode(msg, cont);
        existing.replaceWith(fresh);
        app.msgNodes.set(msg.id, fresh);
        app.renderedQuestionAnswer.set(msg.id, current);
      }
      continue;
    }
    // 时间跨度较大（≥3 分钟或跨天）时插入微信风格居中时间分隔
    if (
      app.chatLastTs == null ||
      msg.ts - app.chatLastTs >= CHAT_TIME_GAP ||
      new Date(msg.ts).toDateString() !== new Date(app.chatLastTs).toDateString()
    ) {
      const sep = document.createElement('div');
      sep.className = 'time-sep';
      sep.textContent = chatTimeLabel(msg.ts);
      scroll.appendChild(sep);
    }
    const node = messageNode(msg, cont);
    app.msgNodes.set(msg.id, node);
    if (msg.kind === 'question') app.renderedQuestionAnswer.set(msg.id, msg.answer ? msg.answer.text : null);
    appendGroupedMessage(scroll, node, msg, cont);
    app.chatLastTs = msg.ts;
    added += 1;
  }

  updateLoadMore(data);
  if (data.messages.length) el.chatEmpty.style.display = 'none';
  else el.chatEmpty.style.display = '';

  if (added && !nearBottom) cancelChatAutoScroll();
  if (!app.loadingHistory && added && nearBottom) {
    const gen = cancelChatAutoScroll();
    // 加载更早消息/重置聊天视图会通过 cancelChatAutoScroll 取消旧的贴底回调
    scroll.scrollTop = scroll.scrollHeight;
    requestAnimationFrame(() => {
      if (app.chatScrollGen !== gen) return;
      scroll.scrollTop = scroll.scrollHeight;
    });
    app.chatScrollTimer = setTimeout(() => {
      app.chatScrollTimer = null;
      if (app.chatScrollGen !== gen) return;
      scroll.scrollTop = scroll.scrollHeight;
    }, 120);
  }
}

function renderDecision(data) {
  const pending = [...data.messages].reverse().find((m) => m.kind === 'question' && !m.answer);
  app.pendingQuestion = pending || null;

  if (!pending) {
    el.decision.hidden = true;
    el.decision.innerHTML = '';
    return;
  }

  el.decision.hidden = false;
  el.decision.innerHTML = `
    <span class="d-label">待决策</span>
    <span class="d-text" title="${esc(pending.text)}">${esc(pending.from.name)}：${esc(pending.text)}</span>
    ${(pending.options || [])
      .map((opt, i) => `<button type="button" class="soft-btn" data-decision="${i}" data-tone="accent">${esc(opt)}</button>`)
      .join('')}
    <button type="button" class="soft-btn" data-decision="free">答复…</button>`;

  $$('[data-decision]', el.decision).forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.decision;
      if (key === 'free') {
        el.chatInput.focus();
        el.chatInput.placeholder = `答复 ${pending.from.name}：${pending.text}`;
        return;
      }
      const opt = pending.options[Number(key)];
      if (!send({ type: 'answer', questionId: pending.id, text: opt })) return;
      syncQuestionAnsweredLocally(pending.id, opt, localHumanActor());
    });
  });
}

/* --------------------------------------------------------- 名册 */

const LISTEN_STALE_MS = 60000;
/** 在线且在 60 秒内上报过 listening（在 wait 等待）= 监听中；否则在线但没在听 */
const isListening = (a) => !!(a.online && a.lastWaitAt && Date.now() - a.lastWaitAt < LISTEN_STALE_MS);

function renderRoster(data) {
  // 签名只取卡片真正展示的字段 + 监听态布尔值（不含每 15 秒随 listening 上报变化的 lastWaitAt）：
  // 避免无视觉变化时整表重写；60 秒监听态翻转的那一秒由现有 1s 定时器触发重建。
  const sig = JSON.stringify([
    data.agents.map((a) => [
      a.id, a.role, a.name, a.duty, (a.caps || []).join('·'), a.online, a.status, a.taskId, a.doneCount, isListening(a),
    ]),
    data.tasks.map((t) => [t.id, t.status, t.title]),
  ]);
  if (sig === app.sig.roster) return;
  app.sig.roster = sig;

  // 只展示在线成员；下线/被队长断开的成员不留卡片（数据仍保留，带 token 重连即可恢复）
  const agents = data.agents.filter((a) => a.online);
  const online = agents.length;
  const working = agents.filter((a) => a.status === 'working').length;
  const blocked = agents.filter((a) => a.status === 'blocked').length;
  const listening = agents.filter(isListening).length;

  el.rosterStats.innerHTML = `
    <div class="stat"><b>${online}</b><span>在线</span></div>
    <div class="stat"><b>${listening}</b><span>监听中</span></div>
    <div class="stat"><b>${working}</b><span>执行中</span></div>
    <div class="stat"><b>${blocked}</b><span>受阻</span></div>`;

  if (!agents.length) {
    el.rosterList.innerHTML = `<div class="empty-box">当前没有在线成员。AI 接入后才会出现在这里；打开左侧第一个「接入指令」分页复制指令即可接入。</div>`;
    return;
  }

  const order = { manager: 0, worker: 1 };
  const sorted = [...agents].sort((a, b) => order[a.role] - order[b.role]);

  el.rosterList.innerHTML = sorted
    .map((a) => {
      const task = data.tasks.find((t) => t.id === a.taskId);
      const caps = (a.caps || []).join(' · ');
      const listen = isListening(a);
      const busyWorking = a.status === 'working';
      const listenLabel = listen ? '监听中' : busyWorking ? '执行中' : '未监听';
      const listenTitle = listen
        ? '正在 vt wait 长轮询等待事件'
        : busyWorking
          ? '任务执行中：超过 60 秒没有调用 wait（可能正在跑构建/改代码），并不代表掉线'
          : '在线但 60 秒内没有 wait 上报（AI 可能已结束回合）';
      const tone = agentTone(a);
      return `<article class="agent" data-role="${a.role}">
        <div class="agent-top">
          ${avatarHtml(a.name, tone)}
          <div class="who">
            <b title="${esc(a.name)}">${esc(a.name)}</b>
            <span class="role">${a.role === 'manager' ? 'AI 经理' : 'AI 员工'}${caps ? ' · ' + esc(caps) : ''}</span>
          </div>
          <i class="dot" data-s="${a.status}" aria-hidden="true"></i>
        </div>
        <div class="agent-rows">
          <div class="r"><span class="k">职责</span><span class="v" title="${esc(a.duty)}">${esc(a.duty)}</span></div>
          <div class="r"><span class="k">当前</span><span class="v">${task ? `<em title="${esc(task.title)}">${esc(task.title)}</em>` : '无任务'}</span></div>
        </div>
        <div class="agent-foot">
          <span class="micro">${STATUS_TEXT[a.status] || a.status}</span>
          <span class="micro listen" data-on="${listen ? 1 : busyWorking ? 2 : 0}" title="${listenTitle}">${listenLabel}</span>
          <span class="micro">完成 ${a.doneCount}</span>
          <span class="spacer"></span>
          <button type="button" class="soft-btn" data-act="ping" data-id="${a.id}">@ 提醒</button>
          <button type="button" class="soft-btn" data-act="kick" data-id="${a.id}" data-tone="danger">断开</button>
        </div>
      </article>`;
    })
    .join('');

  $$('[data-act]', el.rosterList).forEach((btn) => {
    btn.addEventListener('click', () => {
      const agent = data.agents.find((a) => a.id === btn.dataset.id);
      if (!agent) return;
      if (btn.dataset.act === 'kick') {
        if (!confirm(`断开「${agent.name}」的连接？断开后它的卡片会从名册消失，用原 token 重连可恢复。`)) return;
        send({ type: 'agent.kick', agentId: agent.id });
        return;
      }
      setView('chat');
      el.chatInput.value = `@${agent.name} `;
      el.chatInput.focus();
      autoGrow();
    });
  });
}

/* --------------------------------------------------------- 任务表 */

function renderTasks(data) {
  const sig = JSON.stringify([data.tasks, app.taskFilter, app.taskTab, app.tasksRev || '']);
  if (sig === app.sig.tasks) return;
  app.sig.tasks = sig;

  const all = [...data.tasks].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  const current = TASK_FILTERS.find((f) => f.key === app.taskFilter) || TASK_FILTERS[0];
  const rows = current.statuses ? all.filter((t) => current.statuses.includes(t.status)) : all;
  const countOf = (f) => (f.statuses ? all.filter((t) => f.statuses.includes(t.status)).length : all.length);
  const tab = app.taskTab === 'list' ? 'list' : 'flow';

  if (el.taskTabs) {
    $$('[data-task-tab]', el.taskTabs).forEach((btn) => {
      const on = btn.dataset.taskTab === tab;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.setAttribute('data-state', on ? 'active' : 'inactive');
      btn.tabIndex = on ? 0 : -1;
    });
  }
  if (el.taskFlow) el.taskFlow.hidden = tab !== 'flow';
  if (el.taskListPanel) el.taskListPanel.hidden = tab !== 'list';

  const filterHadFocus = el.taskFilter.contains(document.activeElement);
  el.taskFilter.innerHTML = TASK_FILTERS.map(
    (f) =>
      `<button type="button" data-f="${f.key}" class="${f.key === current.key ? 'is-on' : ''}" aria-pressed="${f.key === current.key ? 'true' : 'false'}" data-state="${f.key === current.key ? 'on' : 'off'}" tabindex="${f.key === current.key ? '0' : '-1'}">${f.label}<span class="n">${countOf(f)}</span></button>`
  ).join('');

  $$('[data-f]', el.taskFilter).forEach((btn) => {
    btn.addEventListener('click', () => {
      app.taskFilter = btn.dataset.f;
      renderTasks(app.data);
    });
  });
  if (filterHadFocus) {
    const activeBtn = $(`[data-f="${current.key}"]`, el.taskFilter);
    if (activeBtn) activeBtn.focus({ preventScroll: true });
  }

  if (tab === 'flow') {
    const activeCount = all.filter((t) => !['done', 'cancelled'].includes(t.status)).length;
    el.taskTotal.textContent = `活动 ${activeCount} / 共 ${all.length} 条`;
  } else {
    el.taskTotal.textContent = `${rows.length} / ${all.length} 条`;
  }
  if (el.taskListTotal) el.taskListTotal.textContent = `${rows.length} / ${all.length} 条`;

  renderTaskFlow(all, data);

  const listHadFocus = el.taskList.contains(document.activeElement);
  const focusedTask = listHadFocus && el.taskList.querySelector('[data-tact]:focus')?.dataset.task;
  const focusedTact = listHadFocus && el.taskList.querySelector('[data-tact]:focus')?.dataset.tact;
  el.taskList.innerHTML = `
    <div class="tbl-head">
      <span>状态</span>
      <span class="col-tid">编号</span>
      <span>任务</span>
      <span class="col-assignee">负责人</span>
      <span class="col-prio">优先级</span>
      <span class="col-time">更新</span>
      <span>操作</span>
    </div>
    <div class="tbl-body">
      ${
        rows.length
          ? rows.map(taskRow).join('')
          : `<div class="empty-box" style="margin:18px;border-style:dashed">${
              all.length
                ? '这个状态下没有任务<button type="button" class="soft-btn" data-empty-act="tasks-all">查看全部任务</button>'
                : '还没有任务。经理接入后，由它派活；队长只负责方向、改派、终止与验收。'
            }</div>`
      }
    </div>`;

  bindTaskActions(el.taskList, data);
  if (focusedTask && focusedTact) {
    const again = el.taskList.querySelector(`[data-tact="${focusedTact}"][data-task="${focusedTask}"]`);
    if (again) again.focus({ preventScroll: true });
  }
  const emptyBtn = $('[data-empty-act="tasks-all"]', el.taskList);
  if (emptyBtn) {
    emptyBtn.onclick = () => {
      app.taskFilter = 'all';
      renderTasks(app.data);
    };
  }
}

function bindTaskActions(root, data) {
  $$('[data-tact]', root).forEach((btn) => {
    if (btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      const task = data.tasks.find((t) => t.id === btn.dataset.task);
      if (!task) return;
      const act = btn.dataset.tact;
      if (act === 'assign') openAssignModal(task.id);
      if (act === 'approve') send({ type: 'task.review', taskId: task.id, decision: 'approve' });
      if (act === 'reject') openRejectModal(task.id);
      if (act === 'cancel') send({ type: 'task.cancel', taskId: task.id });
      if (act === 'reopen') send({ type: 'task.reopen', taskId: task.id });
      if (act === 'archive') {
        if (confirm(`把已终止的任务 #${task.id.replace('task_', 'T')} 归档为已完成？`)) {
          send({ type: 'task.review', taskId: task.id, decision: 'approve', note: '归档' });
        }
      }
      if (act === 'detail') openTaskDetail(task.id);
    });
  });
}

function taskRow(task) {
  const acts = [];
  const tid = `#${task.id.replace('task_', 'T')}`;
  const actBtn = (tact, label, extra = '') =>
    `<button type="button" class="soft-btn" data-tact="${tact}" data-task="${task.id}"${extra} aria-label="${esc(`${label} ${tid}`)}">${label}</button>`;
  if (task.status === 'review') {
    acts.push(actBtn('approve', '通过', ' data-tone="accent"'));
    acts.push(actBtn('reject', '退回', ' data-tone="danger"'));
  } else if (task.status === 'cancelled') {
    acts.push(actBtn('reopen', '重开', ' data-tone="accent"'));
    acts.push(actBtn('archive', '归档'));
  } else if (task.status !== 'done') {
    acts.push(actBtn('assign', '改派'));
    acts.push(actBtn('cancel', '终止', ' data-tone="danger"'));
  }
  acts.push(actBtn('detail', '详情'));

  const rigor = taskRigorOf(task);
  return `<div class="row" data-st="${task.status}" data-task="${task.id}"${rigor ? ` data-rigor="${esc(rigor)}"` : ''}>
    <div class="cell-status" data-st="${task.status}"><i></i>${TASK_STATUS_TEXT[task.status] || task.status}</div>
    <div class="tid">#${task.id.replace('task_', 'T')}</div>
    <div class="cell-main">
      <div class="t" title="${esc(task.title)}">${esc(task.title)}${rigorBadgeHtml(task)}</div>
      ${task.desc ? `<div class="d" title="${esc(task.desc)}">${esc(task.desc)}</div>` : ''}
    </div>
    <div class="cell-assignee">${task.assigneeName ? esc(task.assigneeName) : '<span class="none">未指派</span>'}</div>
    <div class="cell-prio" data-p="${task.priority}">${PRIORITY_TEXT[task.priority] || task.priority}</div>
    <div class="cell-time">${since(task.updatedAt || task.createdAt)}</div>
    <div class="cell-act">${acts.join('')}</div>
  </div>`;
}

function highlightTask(taskId) {
  let node = el.taskFlow && !el.taskFlow.hidden ? el.taskFlow.querySelector(`[data-task="${taskId}"]`) : null;
  if (!node && el.taskList && !el.taskListPanel?.hidden) node = el.taskList.querySelector(`[data-task="${taskId}"]`);
  if (!node && app.data) {
    const task = app.data.tasks.find((t) => t.id === taskId);
    if (task && ['done', 'cancelled'].includes(task.status) && app.taskTab === 'flow') {
      app.taskTab = 'list';
      renderTasks(app.data);
      node = el.taskList.querySelector(`[data-task="${taskId}"]`);
    }
  }
  if (!node) {
    const task = app.data?.tasks.find((t) => t.id === taskId);
    if (task) openTaskDetail(taskId);
    return;
  }
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  node.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  node.classList.add('is-flash');
  setTimeout(() => node.classList.remove('is-flash'), 1600);
}

/* --------------------------------------------------------- 任务执行图 / 门禁 */

const TASK_RISK_TEXT = {
  L1: 'L1 轻量',
  L2: 'L2 标准',
  L3: 'L3 高风险',
};
const TASK_CHECK_META = [
  { key: 'self', label: '自检' },
  { key: 'review', label: '独立审查' },
  { key: 'test', label: '测试' },
  { key: 'ci', label: 'CI' },
];

function formatDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1000) return `${Math.round(n)}ms`;
  const sec = Math.round(n / 1000);
  if (sec < 60) return `${sec}秒`;
  const min = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (min < 60) return remSec ? `${min}分${remSec}秒` : `${min}分钟`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  if (hr < 24) return remMin ? `${hr}小时${remMin}分` : `${hr}小时`;
  const day = Math.floor(hr / 24);
  return `${day}天${hr % 24}小时`;
}

function timeTextOf(value, withDate = false) {
  if (value === null || value === undefined || value === '') return '';
  let ts = Number(value);
  if (!Number.isFinite(ts)) ts = Date.parse(String(value));
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  const p = (x) => String(x).padStart(2, '0');
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  if (!withDate) return hm;
  return `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}

function resolveActorName(value, fallback = '—') {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'object') {
    const name = value.name || value.label || value.text;
    if (name) return String(name);
    const id = value.id || value.agentId;
    if (id) return resolveActorName(String(id), fallback);
    return fallback;
  }
  const raw = String(value);
  const agent = (app.data?.agents || []).find((a) => a.id === raw || a.name === raw);
  return agent ? agent.name : raw;
}

function normalizeRisk(task) {
  const raw = String(task.riskLevel ?? task.risk ?? 'L2').toUpperCase();
  return ['L1', 'L2', 'L3'].includes(raw) ? raw : 'L2';
}

function taskRoundOf(task) {
  const n = Number(task.reviewRound ?? task.reworkRound ?? task.round ?? 0);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function normalizeCheckStatus(value) {
  const s = String(value ?? '').trim().toLowerCase();
  if (['pass', 'passed', 'ok', 'success', 'succeeded', 'done', '通过', '已完成'].includes(s)) return 'pass';
  if (['fail', 'failed', 'error', 'rejected', 'blocked', '失败', '未通过'].includes(s)) return 'fail';
  if (['in_progress', 'running', 'progress', 'doing', '进行中', '审核中'].includes(s)) return 'in_progress';
  return 'pending';
}

function normalizeTaskChecks(task) {
  const raw = task && task.checks && typeof task.checks === 'object' ? task.checks : {};
  const out = {};
  for (const { key } of TASK_CHECK_META) {
    const v = raw[key];
    let obj = {};
    if (v && typeof v === 'object' && !Array.isArray(v)) obj = v;
    else if (typeof v === 'string') {
      const st = normalizeCheckStatus(v);
      obj = { status: ['pending'].includes(st) ? v : st };
    } else if (v === true) obj = { status: 'pass' };
    else if (v === false) obj = { status: 'pending' };
    const status = normalizeCheckStatus(obj.status ?? obj.state ?? obj.result ?? obj.passed);
    const issues = Array.isArray(obj.issues) ? obj.issues : [];
    out[key] = {
      key,
      status,
      label: obj.label || TASK_CHECK_META.find((x) => x.key === key).label,
      by: resolveActorName(obj.by ?? obj.reviewer ?? obj.reviewedBy ?? obj.actor ?? obj.owner ?? '', '—'),
      evidence: obj.evidence ?? obj.note ?? obj.detail ?? obj.summary ?? '',
      command: obj.command ?? obj.cmd ?? '',
      exitCode: obj.exitCode ?? obj.code ?? obj.exit ?? '',
      outputSummary: obj.outputSummary ?? obj.output ?? '',
      issues,
      updatedAt: obj.updatedAt ?? obj.at ?? obj.ts ?? null,
      raw: obj,
    };
  }
  return out;
}

/** 将任意来源的阶段/动作/状态归一为图节点 key：plan/execute/review/rework/done/cancelled */
function normalizeStageKey(raw, fallbackStatus = '') {
  const text = `${raw ?? ''} ${fallbackStatus ?? ''}`.toLowerCase();
  if (/cancel|terminate|终止|取消/.test(text)) return 'cancelled';
  if (/rework|reject|request.?change|打回|驳回|退回/.test(text)) return 'rework';
  if (/done|complete|approved?|accepted|通过|完成|归档/.test(text)) return 'done';
  if (/review|verify|verify|test|testing|ci\b|audit|self_check|manager_accept|submit|验收|审核|待验收|自检/.test(text)) return 'review';
  if (/execute|exec|in_progress|working|doing|ack|blocked|start|执行|进行中|受阻/.test(text)) return 'execute';
  if (/plan|planning|backlog|assigned|create|规划|待派|已派|待确认/.test(text)) return 'plan';
  return '';
}

function statusStageKey(status) {
  switch (String(status || '')) {
    case 'backlog':
    case 'assigned':
      return 'plan';
    case 'in_progress':
    case 'self_check':
    case 'blocked':
      return 'execute';
    case 'review':
    case 'testing':
    case 'ci':
    case 'manager_accept':
      return 'review';
    case 'done':
      return 'done';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'plan';
  }
}

function effectiveTaskStage(task) {
  if (!task) return 'plan';
  if (task.status === 'done') return 'done';
  if (task.status === 'cancelled') return 'cancelled';
  const fromField = normalizeStageKey(task.stage, '');
  if (fromField) return fromField === 'rework' ? 'rework' : fromField;
  return statusStageKey(task.status);
}

function stageTitleOf(key, raw) {
  const rawText = String(raw ?? '');
  if (key === 'plan') return '规划';
  if (key === 'execute') return '执行';
  if (key === 'review') return /test|testing/i.test(rawText) ? '测试' : /ci\b/i.test(rawText) ? 'CI' : '验收';
  if (key === 'rework') return '打回重改';
  if (key === 'done') return '完成';
  if (key === 'cancelled') return '已终止';
  return rawText || '阶段';
}

function normalizeFlowNodes(task) {
  const rawList = ['stageHistory', 'flow', 'history', 'stages'].map((k) => task?.[k]).find((v) => Array.isArray(v));
  const entries = rawList && rawList.length ? rawList : null;
  const nodes = [];
  if (entries) {
    entries.forEach((entry, idx) => {
      if (!entry || typeof entry !== 'object') {
        return;
      }
      const rawStage = entry.stage ?? entry.phase ?? entry.key ?? entry.type ?? entry.action ?? entry.event ?? entry.status ?? '';
      const action = entry.action ?? entry.event ?? entry.type ?? '';
      let key = normalizeStageKey(rawStage, '');
      if (!key && action) key = normalizeStageKey(action, '');
      if (!key) key = idx === 0 ? 'plan' : 'execute';
      const atRaw = entry.at ?? entry.ts ?? entry.time ?? entry.createdAt ?? entry.timestamp ?? null;
      const atNum = Number(atRaw);
      const at = Number.isFinite(atNum) && atNum > 0 ? atNum : Date.parse(String(atRaw ?? '')) || null;
      const durRaw = entry.durationMs ?? entry.duration ?? entry.elapsedMs ?? entry.tookMs ?? entry.ms ?? null;
      let durationMs = null;
      if (typeof durRaw === 'number' && Number.isFinite(durRaw)) durationMs = durRaw;
      else if (typeof durRaw === 'string' && /^\d+(?:\.\d+)?$/.test(durRaw.trim())) durationMs = Number(durRaw);
      const roundRaw = Number(entry.round ?? entry.reworkRound ?? entry.reviewRound ?? 0);
      const round = Number.isFinite(roundRaw) && roundRaw > 0 ? Math.round(roundRaw) : 0;
      const actor = resolveActorName(entry.by ?? entry.actor ?? entry.agent ?? entry.byName ?? entry.who ?? entry.reviewer ?? entry.assignee ?? entry.manager ?? entry.owner ?? '', '');
      const note = entry.note ?? entry.text ?? entry.detail ?? entry.description ?? entry.comment ?? entry.reason ?? entry.summary ?? entry.message ?? '';
      let result = entry.result ?? entry.outcome ?? entry.conclusion ?? entry.statusText ?? '';
      if (typeof result === 'object' && result) result = result.label || result.text || result.status || '';
      if (!result && entry.action) {
        const act = String(entry.action);
        if (act === 'submitted') result = '已提交';
        else if (act === 'created') result = '已规划';
        else if (act === 'assigned') result = '已指派';
        else if (act === 'started') result = '执行中';
        else if (act === 'review_started') result = '审核中';
        else if (act === 'review_passed') result = '通过';
        else if (act === 'review_rejected') result = '打回';
      }
      const resultText = String(result ?? '');
      const resultMap = {
        approve: '通过',
        reject: '打回',
        'request-changes': '要求修改',
        submitted: '已提交',
        assigned: '已指派',
        in_progress: '进行中',
        pass: '通过',
        fail: '未通过',
        done: '完成',
        approved: '通过',
        cancelled: '已终止',
        blocked: '受阻',
      };
      if (resultMap[resultText]) result = resultMap[resultText];
      if (key === 'rework' && !result) result = round ? `返工第 ${round} 轮` : '退回修改';
      if (key === 'review' && !result) {
        const st = normalizeCheckStatus(entry.result ?? entry.status ?? entry.state);
        if (st === 'pass') result = '通过';
        else if (st === 'fail') result = '未通过';
      }
      let title = entry.title || entry.label || stageTitleOf(key, rawStage);
      if (!entry.title && !entry.label && key === 'review') {
        const gate = String(entry.gate || '').toLowerCase();
        const act = String(entry.action || '').toLowerCase();
        if (gate === 'ci') title = 'CI 验收';
        else if (gate === 'test') title = '测试验收';
        else if (act === 'review_started' || act === 'review_passed' || act === 'review_rejected') title = '独立审查';
      }
      const tone = entry.tone || entry.resultTone || (key === 'rework' ? 'warn' : key === 'done' ? 'ok' : key === 'review' && /fail|reject|未通过|打回/i.test(String(result)) ? 'warn' : 'muted');
      nodes.push({
        stage: key === 'verify' ? 'review' : key,
        rawStage: String(rawStage || key),
        title,
        actor,
        at,
        timeText: entry.timeText || (at ? timeTextOf(at, true) : ''),
        durationText: entry.durationText || (durationMs ? formatDuration(durationMs) : ''),
        note: String(note ?? ''),
        result: String(result ?? ''),
        tone,
        round: key === 'rework' ? round || countReworkRound(entries, idx) : 0,
      });
    });
  }

  if (!nodes.length) {
    const assignee = resolveActorName(task.assigneeName ?? task.assigneeId ?? '', '未指派');
    const createdBy = resolveActorName(task.createdBy ?? task.createdByName ?? task.manager ?? '', '经理');
    const planNote = task.planNote || task.goal || task.acceptanceCriteria || task.desc || '';
    nodes.push({
      stage: 'plan',
      title: '规划',
      actor: createdBy,
      at: task.createdAt || null,
      note: planNote ? `目标/方案：${String(Array.isArray(planNote) ? planNote.join('；') : planNote).slice(0, 160)}` : '明确目标与执行方案',
      result: '已规划',
      tone: 'ok',
    });
    const st = String(task.status || '');
    const started = !['backlog'].includes(st);
    if (started) {
      const round = taskRoundOf(task);
      nodes.push({
        stage: 'execute',
        title: '执行',
        actor: assignee,
        at: task.acceptedAt || task.startedAt || task.updatedAt || null,
        note: round ? `返工第 ${round} 轮 · 实现与自测` : '实现与自测',
        result: round ? `返工 ${round} 轮` : (task.assigneeName ? '执行中' : '待处理'),
        tone: st === 'blocked' ? 'warn' : 'muted',
      });
    }
    const hasReview =
      ['review', 'testing', 'ci', 'manager_accept', 'done'].includes(st) ||
      Object.values(normalizeTaskChecks(task)).some((c) => c.status !== 'pending') ||
      taskRoundOf(task) > 0;
    if (hasReview) {
      const checks = normalizeTaskChecks(task);
      const passed = Object.values(checks).filter((c) => c.status === 'pass').length;
      const failed = Object.values(checks).filter((c) => c.status === 'fail').length;
      const reviewer = resolveActorName(task.reviewer ?? checks.review.by ?? '', '审核/测试/CI');
      nodes.push({
        stage: 'review',
        title: '验收',
        actor: reviewer,
        at: st === 'review' ? task.updatedAt || null : null,
        note: `门禁 ${passed}/${TASK_CHECK_META.length} 通过${failed ? ` · ${failed} 项失败` : ''}`,
        result: failed ? '未通过' : st === 'done' ? '已通过' : '待完成',
        tone: failed ? 'warn' : st === 'done' ? 'ok' : 'muted',
      });
    }
    if (st === 'done' || st === 'cancelled') {
      nodes.push({
        stage: st === 'cancelled' ? 'cancelled' : 'done',
        title: st === 'cancelled' ? '已终止' : '完成',
        actor: resolveActorName(task.reviewer ?? task.createdBy ?? '', st === 'cancelled' ? '经理/队长' : '验收通过'),
        at: task.doneAt || task.completedAt || task.updatedAt || null,
        note: st === 'cancelled' ? '任务已终止' : '验收通过，流程结束',
        result: st === 'cancelled' ? '已终止' : '已完成',
        tone: st === 'cancelled' ? 'warn' : 'ok',
      });
    }
  }

  // 当前节点：未完成任务最后一个实际节点；已完成/终止节点均为历史完成态
  const active = !['done', 'cancelled'].includes(String(task.status || ''));
  nodes.forEach((n, idx) => {
    const isLast = idx === nodes.length - 1;
    n.current = active && isLast;
    n.dataState = n.stage === 'rework' ? 'rework' : n.current ? 'current' : 'done';
    n.isRework = n.stage === 'rework';
  });
  return nodes;
}

function countReworkRound(entries, idx) {
  let n = 0;
  for (let i = 0; i <= idx; i += 1) {
    const e = entries[i] || {};
    const raw = `${e.stage ?? ''} ${e.phase ?? ''} ${e.action ?? ''} ${e.type ?? ''} ${e.key ?? ''}`;
    if (/rework|reject|request.?change|打回|驳回/i.test(raw)) n += 1;
  }
  return n || 1;
}

function flowChainHtml(task, nodes, compact = false) {
  if (!nodes.length) return '<p class="flow-chain-empty">暂无阶段记录</p>';
  const parts = [];
  nodes.forEach((n, idx) => {
    if (idx > 0) parts.push('<li class="flow-connector" aria-hidden="true"></li>');
    const cls = ['flow-node', `is-${n.dataState}`];
    if (n.current) cls.push('is-current');
    if (n.isRework) cls.push('is-rework');
    const timeTitle = n.at ? new Date(n.at).toLocaleString() : '';
    const metaBits = [];
    if (n.actor) metaBits.push(`<span class="flow-node-actor">${esc(n.actor)}</span>`);
    const timeStr = n.timeText || (n.at ? timeTextOf(n.at) : '');
    if (timeStr) metaBits.push(`<time class="flow-node-time"${timeTitle ? ` title="${esc(timeTitle)}"` : ''}>${esc(timeStr)}${n.durationText ? ` · ${esc(n.durationText)}` : ''}</time>`);
    else if (n.durationText) metaBits.push(`<span class="flow-node-time">${esc(n.durationText)}</span>`);
    parts.push(
      `<li class="${cls.join(' ')}" data-slot="flow-node" data-stage="${esc(n.stage)}" data-state="${esc(n.dataState)}"${n.current ? ' aria-current="step"' : ''}>
        <span class="flow-node-dot" aria-hidden="true"><i></i></span>
        <div class="flow-node-body">
          <div class="flow-node-head"><b class="flow-node-title">${esc(n.title)}</b>${metaBits.join('')}</div>
          ${n.round ? `<span class="flow-round-tag">返工第 ${esc(n.round)} 轮</span>` : ''}
          ${n.note ? `<p class="flow-node-note">${esc(n.note)}</p>` : ''}
          ${n.result ? `<span class="flow-node-result" data-tone="${esc(n.tone || 'muted')}">${esc(n.result)}</span>` : ''}
        </div>
      </li>`
    );
  });
  return `<ol class="flow-chain${compact ? ' is-compact' : ''}" data-slot="flow-chain" aria-label="${esc(task.title || task.id)} 阶段流程">${parts.join('')}</ol>`;
}

function taskStatusLabel(status) {
  return TASK_STATUS_TEXT[status] || status || '未知';
}

function taskStatusVariant(status) {
  if (status === 'blocked' || status === 'cancelled') return 'destructive';
  if (status === 'done') return 'default';
  if (status === 'review' || status === 'testing' || status === 'ci' || status === 'manager_accept') return 'secondary';
  return 'outline';
}

function taskCurrentStageLabel(task, nodes) {
  if (task.status === 'done') return '已完成';
  if (task.status === 'cancelled') return '已终止';
  const last = nodes[nodes.length - 1];
  if (last && last.current) return last.title;
  return taskStatusLabel(task.status);
}

function taskStageOwner(task, nodes) {
  if (task.status === 'done' || task.status === 'cancelled') {
    const reviewer = resolveActorName(task.reviewer ?? task.createdBy ?? '', '');
    return [resolveActorName(task.assigneeName ?? '', ''), reviewer].filter(Boolean).join(' / ') || '—';
  }
  const last = nodes[nodes.length - 1];
  if (last && last.actor) return last.actor;
  const stage = effectiveTaskStage(task);
  if (stage === 'plan') return resolveActorName(task.createdBy ?? '', '经理');
  if (stage === 'review') {
    const checks = normalizeTaskChecks(task);
    const by = resolveActorName(task.reviewer ?? checks.review.by ?? '', '');
    return by || '审核 / 测试 / CI';
  }
  return resolveActorName(task.assigneeName ?? task.assigneeId ?? '', '未指派');
}

function taskElapsedText(task, nodes) {
  const times = nodes.map((n) => n.at).filter((x) => Number.isFinite(x) && x > 0);
  let total = 0;
  if (times.length) {
    const start = Math.min(...times);
    const end = ['done', 'cancelled'].includes(task.status)
      ? Math.max(...times, Number(task.doneAt || task.completedAt || task.updatedAt || start))
      : Date.now();
    total = Math.max(0, end - start);
  } else if (task.createdAt) {
    total = Math.max(0, (['done', 'cancelled'].includes(task.status) ? Number(task.updatedAt || task.createdAt) : Date.now()) - Number(task.createdAt));
  }
  if (!total) return '';
  const label = ['done', 'cancelled'].includes(task.status) ? '耗时' : '已用时';
  return `${label} ${formatDuration(total)}`;
}

function flowCardHtml(task) {
  const nodes = normalizeFlowNodes(task);
  const risk = normalizeRisk(task);
  const rigor = taskRigorOf(task);
  const round = taskRoundOf(task);
  const status = String(task.status || '');
  const stage = effectiveTaskStage(task);
  const current = taskCurrentStageLabel(task, nodes);
  const owner = taskStageOwner(task, nodes);
  const elapsed = taskElapsedText(task, nodes);
  const prio = PRIORITY_TEXT[task.priority] || task.priority || '中';
  const tid = `#${String(task.id || '').replace('task_', 'T')}`;
  const target = task.assigneeName ? `执行：${task.assigneeName}` : '负责人：未指派';
  const roundText = round ? `返工 <b>${esc(round)}</b> 轮` : '未返工';
  return `<article class="flow-card" data-slot="task-flow-card" data-task="${esc(task.id)}" data-status="${esc(status)}" data-stage="${esc(stage)}" data-risk="${esc(risk)}"${rigor ? ` data-rigor="${esc(rigor)}"` : ''}>
    <header class="flow-card-head">
      <div class="flow-card-title-row">
        <span class="tid">${esc(tid)}</span>
        <h3 class="flow-card-title" title="${esc(task.title)}">${esc(task.title || '未命名任务')}</h3>
        <span class="badge" data-slot="badge" data-variant="${esc(taskStatusVariant(status))}">${esc(taskStatusLabel(status))}</span>
        ${rigorBadgeHtml(task)}
        <span class="flow-risk-badge" data-risk="${esc(risk)}">${esc(TASK_RISK_TEXT[risk] || risk)}</span>
        <span class="flow-prio" data-prio="${esc(task.priority || 'normal')}">优先级 · ${esc(prio)}</span>
      </div>
      <div class="flow-card-meta">
        <span class="flow-owner">${esc(target)}</span>
        <span class="flow-round">${roundText}</span>
        <button type="button" class="soft-btn" data-tact="detail" data-task="${esc(task.id)}" aria-label="查看任务 ${esc(tid)} 详情">详情</button>
      </div>
    </header>
    ${flowChainHtml(task, nodes)}
    <footer class="flow-card-foot">
      <span class="flow-current">当前：${esc(current)} · ${esc(owner)}</span>
      ${elapsed ? `<span class="flow-elapsed">${esc(elapsed)}</span>` : ''}
    </footer>
  </article>`;
}

function renderTaskFlow(all, data) {
  if (!el.taskFlow) return;
  const active = all.filter((t) => !['done', 'cancelled'].includes(t.status));
  const cancelled = all.filter((t) => t.status === 'cancelled').length;
  const counts = { plan: 0, execute: 0, review: 0, rework: 0 };
  for (const t of active) {
    const stage = effectiveTaskStage(t);
    if (stage === 'rework') {
      counts.rework += 1;
    } else if (counts[stage] !== undefined) {
      counts[stage] += 1;
      if (taskRoundOf(t) > 0) counts.rework += 1;
    } else if (taskRoundOf(t) > 0) {
      counts.rework += 1;
    }
  }
  const summary = [
    ['plan', '规划中'],
    ['execute', '执行中'],
    ['review', '验收中'],
    ['rework', '返工过'],
  ]
    .map(
      ([stage, label]) =>
        `<div class="flow-stage-count" data-stage="${stage}"><i aria-hidden="true"></i><span>${label}</span><b>${counts[stage] || 0}</b></div>`
    )
    .join('');
  const cards = active.map(flowCardHtml).join('');
  el.taskFlow.innerHTML = `
    <div class="task-flow-summary" data-slot="task-flow-summary" aria-label="活动阶段计数">${summary}</div>
    ${
      active.length
        ? `<div class="task-flow-list" data-slot="task-flow-list">${cards}</div>`
        : `<div class="empty-box task-flow-empty" style="border-style:dashed">当前没有进行中的任务，已通过的任务会自动从执行图隐藏。<button type="button" class="soft-btn" data-empty-act="tasks-list">查看任务列表</button></div>`
    }
    ${cancelled ? `<p class="task-flow-footnote">另有 ${cancelled} 个已终止任务已从执行图隐藏，可在「任务列表」查看。</p>` : ''}`;
  bindTaskActions(el.taskFlow, data);
  const listBtn = $('[data-empty-act="tasks-list"]', el.taskFlow);
  if (listBtn) {
    listBtn.addEventListener('click', () => {
      app.taskTab = 'list';
      renderTasks(app.data);
    });
  }
}

/* --------------------------------------------------------- 运行分析 */

const ANALYTICS_EMPTY_TEXT = '暂无任务数据，团队开始执行后这里会出现统计';
const ANALYTICS_STATUS_META = [
  { key: 'backlog', label: '待处理' },
  { key: 'assigned', label: '待确认' },
  { key: 'in_progress', label: '进行中' },
  { key: 'blocked', label: '阻塞' },
  { key: 'review', label: '待验收' },
  { key: 'done', label: '已完成' },
  { key: 'cancelled', label: '已取消' },
];

function analyticsCount(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

function analyticsGroup(n) {
  const s = String(Math.max(0, Math.round(Number(n) || 0)));
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function analyticsEmptyNode(text) {
  const node = document.createElement('div');
  node.className = 'analytics-empty';
  node.textContent = text;
  return node;
}

function svgNode(tag, attrs = {}, text) {
  const NS = 'http://www.w3.org/2000/svg';
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = String(text);
  return node;
}

function analyticsRate(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function analyticsDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1000) return `${Math.round(n)}ms`;
  if (n < 60000) {
    const sec = n / 1000;
    return `${sec >= 10 ? Math.round(sec) : Number(sec.toFixed(1))}秒`;
  }
  const min = Math.floor(n / 60000);
  const remSec = Math.round((n % 60000) / 1000);
  if (min < 60) return remSec ? `${min}分${remSec}秒` : `${min}分钟`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin ? `${hr}小时${remMin}分` : `${hr}小时`;
}

function renderAnalytics(data) {
  const source = data && typeof data === 'object' ? data : {};
  const raw = source.analytics && typeof source.analytics === 'object' ? source.analytics : null;
  // generatedAt 每次快照都会变化，不纳入签名，避免无意义重绘
  const sig = JSON.stringify(raw ? { ...raw, generatedAt: 0 } : null);
  if (sig === app.sig.analytics) return;
  app.sig.analytics = sig;

  const statsHost = $('#analyticsStats');
  const statusChart = $('#analyticsStatusChart');
  const statusLegend = $('#analyticsStatusLegend');
  const trendChart = $('#analyticsTrendChart');
  const trendLegend = $('#analyticsTrendLegend');
  const agentsHost = $('#analyticsAgents');
  const tokenHost = $('#analyticsToken');
  if (!statsHost || !statusChart || !statusLegend || !trendChart || !trendLegend || !agentsHost || !tokenHost) return;

  const a = raw || {};
  const totalTasks = analyticsCount(a.totalTasks);
  const doneTasks = analyticsCount(a.doneTasks);
  const activeTasks = analyticsCount(a.activeTasks);
  const isEmpty = !raw || totalTasks === 0;

  const counts = {};
  const rawCounts = a.statusCounts && typeof a.statusCounts === 'object' ? a.statusCounts : {};
  for (const { key } of ANALYTICS_STATUS_META) counts[key] = analyticsCount(rawCounts[key]);
  const rawRate = Number(a.completionRate);
  const effective = totalTasks - counts.cancelled;
  const fallbackRate = effective > 0 ? Math.round((doneTasks / effective) * 100) : 0;
  const completionRate = Number.isFinite(rawRate) && a.completionRate !== null && a.completionRate !== ''
    ? Math.min(100, Math.max(0, Math.round(rawRate)))
    : Math.min(100, Math.max(0, fallbackRate));

  // 统计卡：沿用 .stat > b + span 结构，追加严格审核流程的新指标（旧数据缺失时显示 —）
  statsHost.replaceChildren();
  const statDefs = [
    [totalTasks, '累计任务', ''],
    [doneTasks, '已完成', ''],
    [activeTasks, '进行中', ''],
    [completionRate, '完成率(%)', ''],
  ];
  for (const [value, label, metric] of statDefs) {
    const card = document.createElement('div');
    card.className = 'stat';
    if (metric) card.dataset.metric = metric;
    const b = document.createElement('b');
    b.textContent = String(value);
    const span = document.createElement('span');
    span.textContent = label;
    card.append(b, span);
    statsHost.appendChild(card);
  }
  const metricSource = a.metrics && typeof a.metrics === 'object' ? { ...a, ...a.metrics } : a;
  const firstPassRate = analyticsRate(metricSource.firstPassRate);
  const gateFailRate = analyticsRate(metricSource.gateFailRate);
  const reworkRaw = metricSource.reworkCount;
  const reviewIssueRaw = metricSource.reviewIssueCount;
  const avgReviewRaw = metricSource.avgReviewMs;
  const reworkCount = reworkRaw === null || reworkRaw === undefined || reworkRaw === '' ? null : analyticsCount(reworkRaw);
  const reviewIssueCount = reviewIssueRaw === null || reviewIssueRaw === undefined || reviewIssueRaw === '' ? null : analyticsCount(reviewIssueRaw);
  const avgReviewMs = avgReviewRaw === null || avgReviewRaw === undefined || avgReviewRaw === ''
    ? null
    : Number(avgReviewRaw);
  const extraDefs = [
    ['firstPassRate', firstPassRate === null ? '—' : `${firstPassRate}%`, '一次通过率', '首次提交即通过验收的任务占比'],
    ['reworkCount', reworkCount === null ? '—' : analyticsGroup(reworkCount), '返工次数', '审核打回/要求修改累计次数'],
    ['reviewIssueCount', reviewIssueCount === null ? '—' : analyticsGroup(reviewIssueCount), '审核问题数', '独立审查发现的问题总数'],
    ['gateFailRate', gateFailRate === null ? '—' : `${gateFailRate}%`, '门禁失败率', '测试/CI 门禁失败占比'],
    ['avgReviewMs', Number.isFinite(avgReviewMs) ? analyticsDuration(avgReviewMs) : '—', '审核平均耗时', '从提交审核到给出审核结果的平均耗时'],
  ];
  for (const [metric, value, label, hint] of extraDefs) {
    const card = document.createElement('div');
    card.className = 'stat stat-metric';
    card.dataset.metric = metric;
    card.title = hint;
    const b = document.createElement('b');
    b.textContent = value;
    const span = document.createElement('span');
    span.textContent = label;
    card.append(b, span);
    statsHost.appendChild(card);
  }

  // 状态分布环形图 + 图例
  statusChart.replaceChildren();
  statusLegend.replaceChildren();
  if (isEmpty) {
    statusChart.appendChild(analyticsEmptyNode(ANALYTICS_EMPTY_TEXT));
  } else {
    const C = 2 * Math.PI * 46;
    const donut = svgNode('svg', {
      class: 'ana-donut',
      viewBox: '0 0 120 120',
      role: 'img',
      'aria-label': `任务状态分布：累计 ${totalTasks} 个任务`,
      focusable: 'false',
    });
    donut.appendChild(svgNode('circle', { class: 'ana-ring', cx: 60, cy: 60, r: 46 }));
    const denom = Math.max(1, totalTasks);
    let offset = 0;
    for (const { key } of ANALYTICS_STATUS_META) {
      const count = counts[key];
      if (!count) continue;
      const frac = Math.min(1, count / denom);
      const len = C * frac;
      const gap = Math.max(0, C - len);
      donut.appendChild(svgNode('circle', {
        class: 'ana-seg',
        'data-status': key,
        cx: 60,
        cy: 60,
        r: 46,
        'stroke-dasharray': `${len.toFixed(2)} ${gap.toFixed(2)}`,
        'stroke-dashoffset': String((-offset).toFixed(2)),
        transform: 'rotate(-90 60 60)',
      }));
      offset += len;
    }
    donut.appendChild(svgNode('text', { class: 'ana-donut-total', x: 60, y: 56 }, String(totalTasks)));
    donut.appendChild(svgNode('text', { class: 'ana-donut-label', x: 60, y: 74 }, '累计'));
    statusChart.appendChild(donut);
  }
  for (const { key, label } of ANALYTICS_STATUS_META) {
    const count = counts[key];
    const item = document.createElement('span');
    item.className = `ana-legend-item${count === 0 ? ' is-zero' : ''}`;
    if (count === 0) item.dataset.zero = '1';
    const dot = document.createElement('i');
    dot.className = 'ana-dot';
    dot.dataset.status = key;
    const txt = document.createElement('span');
    txt.textContent = `${label} ${count}`;
    item.append(dot, txt);
    statusLegend.appendChild(item);
  }

  // 近 14 天趋势折线 + 图例
  const rawDaily = Array.isArray(a.daily) ? a.daily : [];
  const recent = rawDaily.slice(-14).map((d) => ({
    date: d && typeof d === 'object' ? String(d.date ?? '') : '',
    created: d && typeof d === 'object' ? analyticsCount(d.created) : 0,
    done: d && typeof d === 'object' ? analyticsCount(d.done) : 0,
  }));
  while (recent.length < 14) recent.unshift({ date: '', created: 0, done: 0 });

  trendChart.replaceChildren();
  trendLegend.replaceChildren();
  if (isEmpty) {
    trendChart.appendChild(analyticsEmptyNode(ANALYTICS_EMPTY_TEXT));
  } else {
    const yMax = Math.max(4, ...recent.map((d) => d.created), ...recent.map((d) => d.done));
    const chartTop = 12;
    const chartBottom = 108;
    const chartH = chartBottom - chartTop;
    const xAt = (i) => (recent.length > 1 ? (i / (recent.length - 1)) * 360 : 0);
    const yAt = (v) => chartBottom - (Math.min(v, yMax) / yMax) * chartH;
    const trend = svgNode('svg', {
      class: 'ana-trend',
      viewBox: '0 0 360 140',
      role: 'img',
      'aria-label': '近 14 天任务新增与完成趋势',
      focusable: 'false',
    });
    for (let i = 0; i < 4; i += 1) {
      const y = Number((chartTop + (chartH * i) / 3).toFixed(2));
      trend.appendChild(svgNode('line', { class: 'ana-grid-line', x1: 0, y1: y, x2: 360, y2: y }));
    }
    for (const [field, cls] of [['created', 'is-created'], ['done', 'is-done']]) {
      const pts = recent.map((d, i) => `${xAt(i).toFixed(1)} ${yAt(d[field]).toFixed(1)}`);
      const d = pts.length ? `M ${pts[0]} L ${pts.slice(1).join(' L ')}` : '';
      trend.appendChild(svgNode('path', { class: `ana-line ${cls}`, d, fill: 'none' }));
    }
    for (let i = 0; i < recent.length; i += 2) {
      const date = recent[i].date;
      const label = date.length >= 10 && date.charAt(4) === '-' ? date.slice(5, 10) : date;
      if (!label) continue;
      const x = xAt(i);
      trend.appendChild(svgNode('text', {
        class: 'ana-axis-label',
        x: x.toFixed(1),
        y: 130,
        'text-anchor': i === 0 ? 'start' : 'middle',
      }, label));
    }
    trendChart.appendChild(trend);
  }
  for (const [cls, label] of [['is-created', '新增'], ['is-done', '完成']]) {
    const item = document.createElement('span');
    item.className = 'ana-legend-item';
    const dot = document.createElement('i');
    dot.className = `ana-dot ${cls}`;
    const txt = document.createElement('span');
    txt.textContent = label;
    item.append(dot, txt);
    trendLegend.appendChild(item);
  }

  // 成员贡献
  agentsHost.replaceChildren();
  if (isEmpty) {
    agentsHost.appendChild(analyticsEmptyNode(ANALYTICS_EMPTY_TEXT));
  } else {
    const agents = (Array.isArray(a.agents) ? a.agents : [])
      .filter((x) => x && typeof x === 'object')
      .map((x) => ({
        id: String(x.id ?? ''),
        name: String(x.name ?? x.id ?? '未命名成员'),
        done: analyticsCount(x.done),
        active: analyticsCount(x.active),
      }));
    if (!agents.length) {
      agentsHost.appendChild(analyticsEmptyNode('暂无成员贡献数据，团队完成任务后会出现在这里'));
    } else {
      const maxDone = Math.max(0, ...agents.map((x) => x.done));
      for (const agent of agents) {
        const row = document.createElement('div');
        row.className = 'ana-agent-row';
        if (agent.id) row.dataset.agentId = agent.id;
        const name = document.createElement('span');
        name.className = 'ana-agent-name';
        name.textContent = agent.name;
        name.title = agent.name;
        const track = document.createElement('span');
        track.className = 'ana-bar-track';
        const fill = document.createElement('span');
        fill.className = 'ana-bar-fill';
        const pct = maxDone > 0 ? Math.round((agent.done / maxDone) * 1000) / 10 : 0;
        fill.style.width = `${pct}%`;
        track.appendChild(fill);
        const val = document.createElement('span');
        val.className = 'ana-agent-val';
        val.textContent = `${agent.done} 个完成`;
        row.append(name, track, val);
        agentsHost.appendChild(row);
      }
    }
  }

  // Token 粗估
  tokenHost.replaceChildren();
  if (!raw || !a.tokens || typeof a.tokens !== 'object') {
    tokenHost.appendChild(analyticsEmptyNode('暂无 Token 估算数据'));
  } else {
    const tk = a.tokens;
    const total = analyticsCount(tk.total);
    const perTaskRaw = Number(tk.perTask);
    const perTask = Number.isFinite(perTaskRaw) && tk.perTask !== null && tk.perTask !== ''
      ? analyticsCount(perTaskRaw)
      : Math.round(total / Math.max(1, totalTasks));
    const messages = analyticsCount(tk.messages);
    const chars = analyticsCount(tk.chars);
    const head = document.createElement('div');
    const value = document.createElement('span');
    value.className = 'ana-token-value';
    value.textContent = `≈ ${analyticsGroup(total)}`;
    const unit = document.createElement('span');
    unit.className = 'ana-token-unit';
    unit.textContent = 'tokens（估算）';
    head.append(value, unit);
    const sub = document.createElement('div');
    sub.className = 'ana-token-sub';
    sub.textContent = `≈ ${analyticsGroup(perTask)} / 任务 · ${analyticsGroup(messages)} 条消息`;
    const note = document.createElement('div');
    note.className = 'ana-token-note';
    note.textContent = '按累计消息与任务文本字符量粗估，仅供参考';
    const row = document.createElement('div');
    row.className = 'ana-token-row';
    const metric = (label, val) => {
      const span = document.createElement('span');
      span.append(document.createTextNode(`${label} `));
      const b = document.createElement('b');
      b.textContent = val;
      span.appendChild(b);
      return span;
    };
    row.append(
      metric('消息数', analyticsGroup(messages)),
      metric('字符数', analyticsGroup(chars)),
      metric('每任务', `≈ ${analyticsGroup(perTask)}`)
    );
    tokenHost.append(head, sub, note, row);
  }
}

/* --------------------------------------------------------- 记录 */

function renderNotes(data) {
  const { q, tag } = app.noteFilter;
  const all = data.notes;

  const tags = [...new Set(all.flatMap((n) => n.tags || []))].sort();
  const tagsSig = JSON.stringify([tags, tag]);
  if (tagsSig !== app.sig.noteTags) {
    app.sig.noteTags = tagsSig;
    el.tagBar.innerHTML = tags.length
      ? tags
          .map((t) => `<button type="button" class="tag-btn ${tag === t ? 'is-on' : ''}" data-tag="${esc(t)}" aria-pressed="${tag === t ? 'true' : 'false'}">#${esc(t)}</button>`)
          .join('')
      : '<span class="task-id">暂无标签</span>';

    $$('[data-tag]', el.tagBar).forEach((btn) => {
      btn.addEventListener('click', () => {
        app.noteFilter.tag = app.noteFilter.tag === btn.dataset.tag ? null : btn.dataset.tag;
        renderNotes(app.data);
      });
    });
  }

  const keyword = q.trim().toLowerCase();
  const filtered = all
    .filter((n) => (tag ? (n.tags || []).includes(tag) : true))
    .filter((n) => (keyword ? (n.title + n.body + (n.tags || []).join(' ')).toLowerCase().includes(keyword) : true))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt);

  // 列表签名只看过滤后的结果：搜索词变化但结果集不变时跳过 innerHTML 重写与事件重绑
  // （空态文案区分"黑板上没有记录"与"没有匹配"，所以把 all.length 是否为空也纳入签名）
  const listSig = JSON.stringify([all.length > 0, filtered]);
  if (listSig === app.sig.notes) return;
  app.sig.notes = listSig;

  if (!filtered.length) {
    el.noteList.innerHTML = all.length
      ? '<div class="empty-box">没有匹配的记录<button type="button" class="soft-btn" data-empty-act="notes-clear">清除筛选</button></div>'
      : '<div class="empty-box">共享黑板还是空的。记录由 AI 经理写入：它会在验收、拍板、踩坑后把结论留在这里，所有成员和队长都能读到。</div>';
    const clearBtn = $('[data-empty-act="notes-clear"]', el.noteList);
    if (clearBtn) {
      clearBtn.onclick = () => {
        app.noteFilter.q = '';
        app.noteFilter.tag = null;
        if (el.noteSearch) el.noteSearch.value = '';
        renderNotes(app.data);
      };
    }
    return;
  }

  el.noteList.innerHTML = filtered
    .map(
      (n) => `<article class="note" data-pinned="${n.pinned ? 1 : 0}">
      <div class="note-head">
        <h3>${esc(n.title)}</h3>
        ${n.pinned ? '<span class="pin-flag">PIN</span>' : ''}
      </div>
      ${n.body ? `<div class="note-body">${esc(n.body)}</div>` : ''}
      <div class="note-foot">
        <div class="tags">${(n.tags || []).map((t) => `<span class="cap">#${esc(t)}</span>`).join('')}</div>
        <span>${esc(n.author?.name || '—')} · ${hhmmss(n.createdAt)}</span>
        <div class="note-actions">
          <button type="button" class="soft-btn" data-note-pin="${n.id}">${n.pinned ? '取消置顶' : '置顶'}</button>
          <button type="button" class="soft-btn" data-note-del="${n.id}" data-tone="danger">删除</button>
        </div>
      </div>
    </article>`
    )
    .join('');

  $$('[data-note-pin]', el.noteList).forEach((btn) =>
    btn.addEventListener('click', () => {
      const note = app.data.notes.find((n) => n.id === btn.dataset.notePin);
      send({ type: 'note.pin', noteId: btn.dataset.notePin, pinned: !note.pinned });
    })
  );
  $$('[data-note-del]', el.noteList).forEach((btn) =>
    btn.addEventListener('click', () => send({ type: 'note.delete', noteId: btn.dataset.noteDel }))
  );
}

/* --------------------------------------------------------- 弹窗 */

// 打开弹窗/抽屉前的焦点位置，关闭时还给触发元素（纯展示层无障碍处理）
let modalOpener = null;

/** 把 Tab 焦点限制在当前打开的弹窗/抽屉内（复用已有的 document keydown 监听，不新增监听器） */
function trapTabFocus(ev, container) {
  if (!container) return;
  const nodes = $$(
    'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    container
  ).filter((node) => !node.hidden && node.offsetParent !== null);
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  const active = document.activeElement;
  if (!container.contains(active)) {
    ev.preventDefault();
    (ev.shiftKey ? last : first).focus();
    return;
  }
  if (ev.shiftKey && active === first) {
    ev.preventDefault();
    last.focus();
  } else if (!ev.shiftKey && active === last) {
    ev.preventDefault();
    first.focus();
  }
}

function syncBackgroundInert() {
  const blocked = Boolean((el.modal && !el.modal.hidden) || (el.drawer && el.drawer.classList.contains('is-open')));
  $$('.rail, .stage').forEach((node) => {
    if (blocked) node.setAttribute('inert', '');
    else node.removeAttribute('inert');
  });
}

function openModal({ title, fields = [], submitText = '确认', onSubmit, footnote, danger = false, body = null, dialogSlot = '', hideCancel = false }) {
  if (el.modal.hidden) modalOpener = document.activeElement;
  const form = document.createElement('form');
  form.innerHTML = `<h3 id="modalTitle">${esc(title)}</h3>`;
  if (body) {
    const bodyWrap = document.createElement('div');
    bodyWrap.className = 'modal-body';
    bodyWrap.appendChild(body);
    form.appendChild(bodyWrap);
  }

  for (const field of fields) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const fieldId = `modal-field-${field.name}`;
    const label = document.createElement('label');
    label.textContent = field.label;
    label.htmlFor = fieldId;
    wrap.appendChild(label);

    let input;
    if (field.type === 'textarea') {
      input = document.createElement('textarea');
      input.rows = field.rows || 4;
    } else if (field.type === 'select') {
      input = document.createElement('select');
      for (const opt of field.options || []) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        input.appendChild(o);
      }
    } else {
      input = document.createElement('input');
      input.type = 'text';
    }
    input.id = fieldId;
    input.name = field.name;
    if (field.readOnly) input.readOnly = true;
    if (input.tagName === 'SELECT') {
      // select 不能像 input 一样直接赋 ''，否则会把浏览器默认选中的首个 option 清成空白
      const options = Array.from(input.options);
      const wanted = field.value != null ? String(field.value) : '';
      const hit = options.find((o) => o.value === wanted);
      input.value = hit ? hit.value : options.length ? options[0].value : '';
    } else {
      input.value = field.value ?? '';
    }
    if (field.placeholder) input.placeholder = field.placeholder;
    wrap.appendChild(input);
    form.appendChild(wrap);
  }

  if (footnote) {
    const f = document.createElement('p');
    f.id = 'modalFootnote';
    f.style.cssText = 'margin:0 0 10px;font-size:11px;color:var(--text-faint)';
    f.textContent = footnote;
    form.appendChild(f);
  }

  const foot = document.createElement('div');
  foot.className = 'modal-foot';
  foot.innerHTML = `${hideCancel ? '' : '<button type="button" class="soft-btn" data-close>取消</button>'}
    <button type="submit" class="primary sm${danger ? ' danger' : ''}">${esc(submitText)}</button>`;
  form.appendChild(foot);

  el.modalCard.innerHTML = '';
  el.modalCard.appendChild(form);
  el.modalCard.setAttribute('role', 'dialog');
  el.modalCard.setAttribute('aria-modal', 'true');
  el.modalCard.setAttribute('aria-labelledby', 'modalTitle');
  el.modalCard.setAttribute('data-slot', dialogSlot || 'dialog-content');
  if (footnote) el.modalCard.setAttribute('aria-describedby', 'modalFootnote');
  else el.modalCard.removeAttribute('aria-describedby');
  el.modal.hidden = false;
  el.modal.removeAttribute('aria-hidden');
  el.modal.setAttribute('data-state', 'open');
  el.modalCard.setAttribute('data-state', 'open');
  syncBackgroundInert();
  syncTriggerExpanded(modalOpener, true);
  const first = form.querySelector('input, textarea, select, button');
  if (first) setTimeout(() => first.focus(), 40);

  foot.querySelector('[data-close]')?.addEventListener('click', closeModal);
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const values = {};
    for (const field of fields) values[field.name] = form.elements[field.name].value;
    const result = onSubmit(values);
    if (result !== false) closeModal();
  });
}

function closeModal() {
  if (el.modal.hidden) return;
  el.modal.hidden = true;
  el.modal.setAttribute('aria-hidden', 'true');
  el.modal.setAttribute('data-state', 'closed');
  el.modalCard.setAttribute('data-state', 'closed');
  el.modalCard.setAttribute('data-slot', 'dialog-content');
  el.modalCard.innerHTML = '';
  syncBackgroundInert();
  const back = modalOpener;
  modalOpener = null;
  syncTriggerExpanded(back, false);
  if (back && typeof back.focus === 'function' && document.contains(back)) back.focus({ preventScroll: true });
}

el.modal.addEventListener('click', (ev) => {
  if (ev.target === el.modal) closeModal();
});

function openAssignModal(taskId) {
  const workers = (app.data?.agents || []).filter((a) => a.role === 'worker' && !a.archived);
  if (!workers.length) {
    toast('没有可指派的员工', 'warn');
    return;
  }
  openModal({
    title: '改派任务',
    fields: [
      {
        name: 'assigneeId',
        label: '新的负责人',
        type: 'select',
        options: workers.map((w) => ({ value: w.id, label: `${w.name} · ${w.duty}` })),
      },
    ],
    submitText: '改派',
    onSubmit: (v) => {
      send({ type: 'task.assign', taskId, assigneeId: v.assigneeId });
      return true;
    },
  });
}

function openRejectModal(taskId) {
  openModal({
    title: '退回返工',
    fields: [{ name: 'note', label: '退回原因', type: 'textarea', rows: 3, placeholder: '指出哪里不达标，员工据此返工' }],
    submitText: '退回',
    danger: true,
    onSubmit: (v) => {
      send({ type: 'task.review', taskId, decision: 'reject', note: v.note });
      return true;
    },
  });
}

function normalizeCriteria(task) {
  const raw = task.acceptanceCriteria ?? task.acceptance ?? task.criteria ?? task.acceptance_criteria ?? null;
  const out = [];
  const push = (v) => {
    if (v === null || v === undefined) return;
    if (typeof v === 'object') {
      const text = v.text || v.label || v.content || v.value || v.desc || '';
      if (text) out.push(String(text));
      return;
    }
    String(v)
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => out.push(s));
  };
  if (Array.isArray(raw)) raw.forEach(push);
  else push(raw);
  return out;
}

function normalizeDefects(task) {
  const raw = task.defects ?? task.reviewDefects ?? task.issues ?? task.reviewIssues ?? [];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const groups = [];
  for (const d of list) {
    if (d === null || d === undefined) continue;
    if (typeof d === 'string') {
      groups.push({ round: '', source: '', by: '', summary: d, items: [] });
      continue;
    }
    if (typeof d !== 'object') {
      groups.push({ round: '', source: '', by: '', summary: String(d), items: [] });
      continue;
    }
    // 后端 defects 条目：{ id, round, source:'review'|'test'|'ci'|'manager', by, at, summary, items:[{file,line,issue,severity?}] }
    const sub = d.summary || d.text || d.message || d.description || d.detail || d.title || d.issue || d.note || '';
    const rawItems = Array.isArray(d.items) ? d.items : Array.isArray(d.issues) ? d.issues : [];
    const items = rawItems
      .map((it) => {
        if (it === null || it === undefined) return null;
        if (typeof it === 'string') return { file: '', line: '', issue: it, severity: '' };
        if (typeof it !== 'object') return { file: '', line: '', issue: String(it), severity: '' };
        return {
          file: it.file || it.path || it.filename || '',
          line: it.line ?? it.lineNumber ?? '',
          issue: String(it.issue || it.text || it.message || it.description || it.detail || ''),
          severity: it.severity || it.level || '',
        };
      })
      .filter(Boolean);
    groups.push({
      round: d.round !== undefined && d.round !== null && d.round !== '' ? d.round : '',
      source: d.source || d.kind || '',
      by: resolveActorName(d.by ?? d.reviewer ?? d.author ?? '', ''),
      at: d.at || d.ts || null,
      summary: String(sub || (items.length ? '' : JSON.stringify(d))),
      items,
    });
  }
  return groups;
}

function formatEvidenceValue(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(formatEvidenceValue).filter(Boolean).join('；');
  if (typeof v === 'object') {
    if (v.command || v.exitCode !== undefined || v.outputSummary) {
      const bits = [];
      if (v.command) bits.push(String(v.command));
      if (v.exitCode !== undefined && v.exitCode !== null && v.exitCode !== '') bits.push(`退出码 ${v.exitCode}`);
      if (v.outputSummary || v.output) bits.push(String(v.outputSummary || v.output));
      return bits.join(' · ');
    }
    const bits = [];
    const label = v.label || v.title || v.name || v.type || v.kind || '';
    const body = v.text || v.value || v.summary || v.evidence || v.note || v.message || v.detail || '';
    if (label) bits.push(String(label));
    if (body) bits.push(String(body));
    if (v.file || v.path) bits.push(String(v.file || v.path));
    if (v.url) bits.push(String(v.url));
    if (v.ok !== undefined) bits.push(v.ok ? '通过' : '失败');
    if (bits.length) return bits.join(' · ');
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}

function normalizeEvidence(task) {
  const raw = task.evidence ?? task.evidenceSummary ?? task.evidences ?? task.submission ?? task.submissions ?? task.proof ?? null;
  if (raw === null || raw === undefined || raw === '') {
    const extra = [];
    if (task.commit) extra.push(`commit：${task.commit}`);
    if (Array.isArray(task.files) && task.files.length) extra.push(`改动文件：${task.files.join('、')}`);
    return extra;
  }
  if (typeof raw === 'string') {
    return raw
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (Array.isArray(raw)) return raw.map(formatEvidenceValue).filter(Boolean);
  if (typeof raw === 'object') {
    // 后端最新 evidence 结构：{changedFiles,commit,selfCheck:{command,exitCode,outputSummary},testResults,uiEvidence,apiEvidence,riskRollback}
    const known = [
      ['changedFiles', '改动文件'],
      ['commit', 'Commit'],
      ['selfCheck', '自检'],
      ['testResults', '测试结果'],
      ['uiEvidence', 'UI 证据'],
      ['apiEvidence', '接口证据'],
      ['riskRollback', '风险与回滚'],
      ['note', '备注'],
      ['summary', '摘要'],
    ];
    const out = [];
    const used = new Set();
    for (const [key, label] of known) {
      if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
      used.add(key);
      const text = formatEvidenceValue(raw[key]);
      if (text) out.push(`${label}：${text}`);
    }
    for (const [key, val] of Object.entries(raw)) {
      if (used.has(key) || val === null || val === undefined || val === '') continue;
      const text = formatEvidenceValue(val);
      if (text) out.push(`${key}：${text}`);
    }
    if (out.length) return out;
  }
  return [String(raw)];
}

function isHumanApproved(task) {
  const h = task.humanApproved;
  if (h === true || h === 'true' || h === 'approved' || h === 'yes') return true;
  if (h && typeof h === 'object') {
    if (h.approved === true || h.approved === 'true' || h.status === 'approved' || h.decision === 'approve' || h.pass === true) return true;
  }
  return false;
}

function openTaskDetail(taskId) {
  const task = app.data?.tasks.find((t) => t.id === taskId);
  if (!task) return;
  const nodes = normalizeFlowNodes(task);
  const checks = normalizeTaskChecks(task);
  const risk = normalizeRisk(task);
  const rigor = taskRigorOf(task);
  const round = taskRoundOf(task);
  const status = String(task.status || '');
  const acceptance = normalizeCriteria(task);
  const defects = normalizeDefects(task);
  const evidence = normalizeEvidence(task);
  const reviewer = resolveActorName(task.reviewer ?? checks.review.by ?? '', '未指定');
  const humanOk = isHumanApproved(task);
  const passed = TASK_CHECK_META.filter(({ key }) => checks[key].status === 'pass' && isCheckApplicableForTask(key, task, rigor)).length;
  const applicableCount = TASK_CHECK_META.filter(({ key }) => isCheckApplicableForTask(key, task, rigor)).length;
  const humanApplicable = !rigor ? true : rigor === 'extreme' || risk === 'L3';
  const checkLabel = { pass: '通过', fail: '未通过', in_progress: '进行中', pending: '待完成', na: '不适用' };
  const checkVariant = { pass: 'default', fail: 'destructive', in_progress: 'secondary', pending: 'outline' };
  const opinion =
    task.lastReview?.note ||
    task.lastReviewResult?.notePreview ||
    task.reviewNote ||
    task.reviewOpinion ||
    task.reviewComment ||
    task.reviewResult?.note ||
    task.latestReview?.note ||
    task.latestReview?.comment ||
    '';
  const tid = `#${String(task.id || '').replace('task_', 'T')}`;
  const criteriaHtml = acceptance.length
    ? `<ul class="task-criteria-list">${acceptance.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`
    : `<p class="task-detail-empty">未填写验收标准（旧任务兼容）</p>${task.desc ? `<p class="task-detail-desc">${esc(task.desc)}</p>` : ''}`;
  const defectGroupHtml = (d) => {
    const sourceLabel = { review: '独立审查', test: '测试', ci: 'CI', manager: '经理' }[d.source] || d.source || '';
    const itemsHtml = d.items.length
      ? `<ul class="task-defect-items">${d.items
          .map(
            (it) =>
              `<li class="task-defect-item">${it.severity ? `<span class="badge" data-slot="badge" data-variant="destructive">${esc(it.severity)}</span>` : ''}<code class="task-defect-loc">${esc(
                [it.file, it.line ? `L${it.line}` : ''].filter(Boolean).join(':')
              )}</code><span class="task-defect-text">${esc(it.issue)}</span></li>`
          )
          .join('')}</ul>`
      : '';
    return `<li class="task-defect">
      <div class="task-defect-head">
        ${sourceLabel ? `<span class="badge" data-slot="badge" data-variant="outline">${esc(sourceLabel)}</span>` : ''}
        ${d.round !== '' ? `<span class="task-defect-round">第 ${esc(d.round)} 轮</span>` : ''}
        ${d.by ? `<span class="task-defect-by">${esc(d.by)}</span>` : ''}
        ${d.at ? `<time class="task-defect-time">${esc(hhmm(d.at))}</time>` : ''}
      </div>
      ${d.summary ? `<p class="task-defect-summary">${esc(d.summary)}</p>` : ''}
      ${itemsHtml}
    </li>`;
  };
  const defectsHtml = defects.length
    ? `<ul class="task-defect-list">${defects.map(defectGroupHtml).join('')}</ul>`
    : '<p class="task-detail-empty">暂无审核问题记录</p>';
  const evidenceHtml = evidence.length
    ? `<ul class="task-evidence-list">${evidence.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`
    : '<p class="task-detail-empty">暂未提交交付证据（旧任务兼容）</p>';
  const checksHtml = TASK_CHECK_META.map(({ key, label }) => {
    const c = checks[key];
    const applicable = isCheckApplicableForTask(key, task, rigor);
    const shownStatus = applicable ? c.status : 'na';
    const bits = [];
    if (applicable) {
      if (c.by && c.by !== '—') bits.push(`审核者：${c.by}`);
      if (c.command) bits.push(`命令：${c.command}`);
      if (c.exitCode !== undefined && c.exitCode !== null && c.exitCode !== '') bits.push(`退出码：${c.exitCode}`);
      if (c.issues && c.issues.length) bits.push(`问题：${c.issues.length} 个`);
      const ev = [c.outputSummary, c.evidence].filter(Boolean).join(' · ');
      if (ev) bits.push(ev);
    } else {
      bits.push(`当前「${rigorMeta(rigor).label}」档位不要求此项门禁`);
    }
    return `<li class="task-check${applicable ? '' : ' is-na'}" data-slot="task-check" data-check="${key}" data-status="${c.status}" data-applicable="${applicable ? 'true' : 'false'}">
      <span class="task-check-dot" aria-hidden="true"><i></i></span>
      <span class="task-check-name">${esc(label)}</span>
      <span class="badge" data-slot="badge" data-variant="${applicable ? checkVariant[c.status] || 'outline' : 'outline'}">${esc(checkLabel[shownStatus] || shownStatus)}</span>
      <span class="task-check-by">${esc(applicable ? c.by || '—' : '—')}</span>
      <span class="task-check-evidence">${esc(bits.join(' · ') || '暂无证据')}</span>
    </li>`;
  }).join('');
  const warningHtml = task.verifierWarning?.text ? `<p class="task-warning" role="note">${esc(task.verifierWarning.text)}</p>` : '';
  const log = Array.isArray(task.log)
    ? task.log
        .map((l) => `${hhmmss(l.at)}  ${l.by?.name || '系统'}（${l.by?.role || '-'}）  ${l.text || ''}`)
        .join('\n')
    : '';
  const detail = document.createElement('div');
  detail.className = 'task-detail';
  detail.dataset.slot = 'task-detail';
  if (rigor) detail.dataset.rigor = rigor;
  const humanStateLabel = humanOk
    ? '已通过'
    : !humanApplicable
      ? '不适用'
      : rigor === 'extreme'
        ? '待队长终审'
        : '未通过/待终审';
  detail.innerHTML = `
    <div class="task-detail-meta" data-slot="task-detail-meta">
      <span class="badge" data-slot="badge" data-variant="${taskStatusVariant(status)}">${esc(taskStatusLabel(status))}</span>
      ${rigorBadgeHtml(task)}
      <span class="flow-risk-badge" data-risk="${esc(risk)}">${esc(TASK_RISK_TEXT[risk] || risk)}</span>
      <span class="task-detail-chip">阶段：${esc(taskCurrentStageLabel(task, nodes))}</span>
      <span class="task-detail-chip">负责人：${esc(task.assigneeName || '未指派')}</span>
      <span class="task-detail-chip">审核者：${esc(reviewer)}</span>
      <span class="task-detail-chip">返工轮次：${esc(round)}</span>
      <span class="badge" data-slot="badge" data-variant="${humanOk ? 'default' : 'outline'}">人类终审：${esc(humanStateLabel)}</span>
    </div>
    ${warningHtml}
    <section class="task-detail-section" data-slot="task-detail-criteria">
      <h4 class="task-detail-title">验收标准 <span class="task-detail-count">${acceptance.length || '—'}</span></h4>
      ${criteriaHtml}
    </section>
    <section class="task-detail-section" data-slot="task-detail-checks">
      <h4 class="task-detail-title">门禁进度 <span class="task-gate-summary">${passed} / ${applicableCount} 通过</span></h4>
      ${rigorStagesHtml(rigor, risk)}
      <ul class="task-checks">${checksHtml}</ul>
      <p class="task-gate-hint">${esc(taskRigorHintText(rigor, risk))}</p>
    </section>
    <section class="task-detail-section" data-slot="task-detail-review">
      <h4 class="task-detail-title">审核意见与问题 <span class="task-detail-count">${defects.length}</span></h4>
      <div class="task-review-meta">审核者：${esc(reviewer)} · 返工轮次：${esc(round)}</div>
      ${opinion ? `<p class="task-review-opinion">${esc(String(opinion))}</p>` : ''}
      ${defectsHtml}
    </section>
    <section class="task-detail-section" data-slot="task-detail-evidence">
      <h4 class="task-detail-title">交付证据 <span class="task-detail-count">${evidence.length}</span></h4>
      ${evidenceHtml}
    </section>
    <section class="task-detail-section" data-slot="task-detail-flow">
      <h4 class="task-detail-title">阶段流转历史</h4>
      <div class="task-flow-history" data-slot="task-flow-history">${flowChainHtml(task, nodes, true)}</div>
    </section>
    <section class="task-detail-section" data-slot="task-detail-log">
      <h4 class="task-detail-title">任务时间线</h4>
      ${log ? `<pre class="task-detail-log">${esc(log)}</pre>` : '<p class="task-detail-empty">暂无时间线记录</p>'}
    </section>`;
  openModal({
    title: `任务 ${tid} · ${task.title || '详情'}`,
    fields: [],
    body: detail,
    submitText: '关闭',
    onSubmit: () => true,
    dialogSlot: 'task-detail-modal',
  });
}

/* --------------------------------------------------------- 抽屉 */

let drawerKind = null;
let drawerOpener = null;

function isDrawerOpen(kind) {
  return el.drawer.classList.contains('is-open') && drawerKind === kind;
}

function openDrawer(kind, title) {
  if (!el.drawer.classList.contains('is-open')) drawerOpener = document.activeElement;
  drawerKind = kind;
  el.drawerTitle.textContent = title;
  el.drawer.setAttribute('role', 'dialog');
  el.drawer.setAttribute('aria-modal', 'true');
  if (!el.drawer.hasAttribute('aria-labelledby')) el.drawer.setAttribute('aria-labelledby', 'drawerTitle');
  el.drawer.classList.add('is-open');
  el.drawer.removeAttribute('inert');
  el.drawer.setAttribute('aria-hidden', 'false');
  el.drawer.setAttribute('data-state', 'open');
  el.scrim.hidden = false;
  syncBackgroundInert();
  syncTriggerExpanded(drawerOpener, true);
  const closeBtn = $('#drawerClose');
  if (closeBtn) closeBtn.focus({ preventScroll: true });
}

function closeDrawer() {
  const wasOpen = el.drawer.classList.contains('is-open');
  drawerKind = null;
  el.drawer.classList.remove('is-open');
  el.drawer.setAttribute('aria-hidden', 'true');
  el.drawer.setAttribute('data-state', 'closed');
  el.drawer.setAttribute('inert', '');
  el.scrim.hidden = true;
  syncBackgroundInert();
  const back = drawerOpener;
  drawerOpener = null;
  syncTriggerExpanded(back, false);
  if (wasOpen && back && typeof back.focus === 'function' && document.contains(back)) back.focus({ preventScroll: true });
}

async function openRules() {
  openDrawer('rules', '硬性规则');
  el.drawerBody.innerHTML = '<p style="color:var(--text-faint)">加载中…</p>';
  try {
    const res = await fetch('/api/rules');
    const data = await res.json();
    app.rulesCache = data;
    el.drawerBody.innerHTML = `
      <h4>版本 ${esc(data.version)}</h4>
      <p style="color:var(--text-faint);margin:0 0 12px">这份文本在 AI 每次连接时下发，前端展示同一份内容；规则改动需递增版本号。</p>
      <pre>${esc(data.text)}</pre>`;
  } catch {
    if (app.rulesCache) {
      el.drawerBody.innerHTML = `<pre>${esc(app.rulesCache.text)}</pre>`;
    } else {
      el.drawerBody.innerHTML = '<p>规则加载失败</p>';
    }
  }
}

const SEND_GUIDE_TEXT = `怎么发消息（照抄就行）
- 普通聊天：node .vt-agent/vt.js send --slot <槽位> --chat "收到"
- 复杂消息：node .vt-agent/vt.js send --slot <槽位> --stdin（传严格 JSON）
- text 字段只放纯文本，不要把整段 JSON 放进 --chat 或 text
- 要 @人 用 to / mentions，回复某条消息带 replyTo；不确定先查 welcome.tools[].example

`;

function joinWsUrl() {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

function joinInstructionPayload() {
  const caps = app.joinCaps;
  const wsUrl = joinWsUrl();
  const root = (caps && caps.workspace && caps.workspace.root) || '（由 welcome.workspace.root 下发）';
  const port = location.port || (location.protocol === 'https:' ? '443' : '80');
  const vtStart = (c) =>
    `node .vt-agent/vt.js start --role ${c.role} --name "${c.name}" --duty "${c.duty}" --caps "${(c.caps || []).join(',')}" --detach`;

  const cardText = (c) => `${SEND_GUIDE_TEXT}你是 VirtualTeam（虚拟团队指挥台）的「${c.label}」（${c.role === 'manager' ? 'AI 经理' : 'AI 员工'}）。请用官方接入器接入，并进入 wait 等待循环：只要队长没断开你，就永远不要结束回合。

项目根目录（工作目录）：${root}
端口每次启动可能不同：接入器会自动读取 .vt-agent/runtime.json 跟随本软件当前端口，不需要传 --url，断线重连也会自动切到新端口。
在项目根目录依次执行：
1) 启动接入器（后台常驻，自动重连、保存 token，事件在内存里排队）：
   ${vtStart(c)}
   启动成功后输出里有一行「你的槽位（唯一会话 ID）：xxx」。那个槽位是系统给这次会话分配的唯一 ID，记下它。
2) 立刻进入强制等待循环（死规矩，一直循环到返回 kicked；把 <槽位> 换成你的槽位）：
   node .vt-agent/vt.js wait --slot <槽位>

循环规则（同岗位可能有多位 AI、名字也可能重名，一切靠系统分配的身份和槽位区分，不靠名字）：
- 之后每条命令都必须带 --slot <槽位>：send 推荐 --chat "纯文本"，复杂消息用 --stdin 传严格 JSON（text 字段只能放纯文本）；wait 用 node .vt-agent/vt.js wait --slot <槽位>；state 用 node .vt-agent/vt.js state --slot <槽位>；
- wait 返回事件 → 处理 → 立刻再运行 node .vt-agent/vt.js wait --slot <槽位>；
- 返回 NO_EVENT → 立刻再运行 wait（仍带同一个 --slot <槽位>）；
- 第一次 wait 会返回 welcome（你的身份、服务端分配的唯一 id（如 agent_1）、rules 全文、tools、state 摘要）；状态用 node .vt-agent/vt.js state --slot <槽位>（默认已是摘要；--full 才全量，--section tasks,messages / --messages 20 / --since <seq> 可细查）；
- 禁止结束回合，禁止说“已待命/保持等待”后停下——空闲超过 60 秒不调用 wait 会显示「未监听」（正在执行任务时显示「执行中」，长 wait 期间自动续 listening）。
- 等待默认最多阻塞 280 秒（最长 300）：有事件立刻返回；返回 NO_EVENT 就立刻再 wait——空闲少唤醒最省 Token。不要用 --follow/--count 攒批（已废弃，传入也会收到事件立刻返回）。
- 消息减噪：找人/汇报给具体的人就 @名字 或带 to（如 "to":["agent_2"]），回复某条消息带 replyTo；不带 @/to/replyTo 的普通 chat 只提醒经理，不会吵醒所有员工。

名字只是显示用，可以自己起（把 --name 改成 小王/小吕/小张 等）；即使两个 AI 起了同一个名字也不会冲突：服务端会给每人分配唯一 id（重名会自动加 -2/-3 后缀），接入器也各用各的槽位。${c.rule ? `\n\n角色硬性要求：${c.rule}` : ''}`;

  const text = `${SEND_GUIDE_TEXT}你是 VirtualTeam（虚拟团队指挥台）的一名 AI 成员。请用官方接入器接入，并进入 wait 等待循环：只要队长没断开你，就永远不要结束回合。

项目根目录（工作目录）：${root}
端口每次启动可能不同：接入器会自动读取 .vt-agent/runtime.json 跟随本软件当前端口，不需要传 --url，断线重连也会自动切到新端口。
在项目根目录依次执行：
1) 启动接入器（后台常驻，自动重连、保存 token）：
   node .vt-agent/vt.js start --role worker --name "研发 VEGA" --duty "写代码 · 实现与自测" --caps "编码,自测" --detach
   启动成功后输出里有一行「你的槽位（唯一会话 ID）：xxx」。那个槽位是系统给这次会话分配的唯一 ID，记下它。
2) 立刻进入强制等待循环（死规矩，一直循环到返回 kicked；把 <槽位> 换成你的槽位）：
   node .vt-agent/vt.js wait --slot <槽位>

循环规则（同岗位可能有多位 AI、名字也可能重名，一切靠系统分配的身份和槽位区分，不靠名字）：
- 之后每条命令都必须带 --slot <槽位>：send 推荐 --chat "纯文本"，复杂消息用 --stdin 传严格 JSON（text 字段只能放纯文本）；wait 用 node .vt-agent/vt.js wait --slot <槽位>；state 用 node .vt-agent/vt.js state --slot <槽位>；
- wait 返回事件 → 处理 → 立刻再运行 node .vt-agent/vt.js wait --slot <槽位>；
- 返回 NO_EVENT → 立刻再运行 wait（仍带同一个 --slot <槽位>）；
- 第一次 wait 会返回 welcome（你的身份、服务端分配的唯一 id（如 agent_1）、rules 全文、tools、state 摘要）；状态用 node .vt-agent/vt.js state --slot <槽位>（默认已是摘要；--full 才全量，--section tasks,messages / --messages 20 / --since <seq> 可细查）；
- 禁止结束回合，禁止说“已待命/保持等待”后停下——空闲超过 60 秒不调用 wait 会显示「未监听」（正在执行任务时显示「执行中」，长 wait 期间自动续 listening）。
- 等待默认最多阻塞 280 秒（最长 300）：有事件立刻返回；返回 NO_EVENT 就立刻再 wait——空闲少唤醒最省 Token。不要用 --follow/--count 攒批（已废弃，传入也会收到事件立刻返回）。
- 消息减噪：找人/汇报给具体的人就 @名字 或带 to（如 "to":["agent_2"]），回复某条消息带 replyTo；不带 @/to/replyTo 的普通 chat 只提醒经理，不会吵醒所有员工。

名字只是显示用，可以自己取（如 小王、小吕、小张）；即使两个 AI 起了同一个名字也不会冲突：服务端会给每人分配唯一 id（重名自动加 -2 后缀），接入器也各用各的槽位。`;

  return { caps, wsUrl, port, root, text, cards: (caps && caps.cards) || [], cardText, guide: SEND_GUIDE_TEXT };
}

const ROLE_SHORT_INTRO = {
  manager: '统筹全局：拆任务、派活、验收并维护共享记录。',
  dev: '写代码并自测，附完整证据提交验收。',
  qa: '写用例跑回归，只认真实复现证据，守住测试门禁。',
  ci: '维护构建与发布门禁，核对版本、哈希与产物一致。',
  art: '负责界面、图标与插画，优化视觉体验。',
};

function roleShortIntro(c) {
  if (!c) return '';
  if (ROLE_SHORT_INTRO[c.key]) return ROLE_SHORT_INTRO[c.key];
  const desc = String(c.desc || '').replace(/\s+/g, ' ').trim();
  if (!desc) return String(c.duty || '');
  const first = desc.split(/[。；]/)[0];
  return first.length > 44 ? `${first.slice(0, 42)}…` : `${first}。`;
}

function joinRoleCardsHtml(p, copyAttr = 'data-join-copy', idPrefix = 'role-intro') {
  if (app.joinCapsLoading && !app.joinCaps) return '<p class="join-loading">加载角色卡片中…</p>';
  if (!p.cards.length) {
    return `<p class="join-loading">${app.joinCapsFailed ? '角色卡片暂不可用，可直接复制上方「完整接入指令」' : '暂无角色卡片，可直接复制上方「完整接入指令」'}</p>`;
  }
  return p.cards
    .map((c) => {
      const iconKey = ROLE_CARD_ICON_KEY[c.key] || 'dev';
      const intro = roleShortIntro(c);
      const introId = `${idPrefix}-${esc(c.key)}`;
      const roleName = c.role === 'manager' ? 'AI 经理' : 'AI 员工';
      return `<button class="role-card join-role-card" type="button" ${copyAttr}="card:${esc(c.key)}" data-role-key="${esc(c.key)}" data-role-icon="${esc(iconKey)}" title="${esc(c.label)}：${esc(intro)}（点击复制接入指令）" aria-label="${esc(c.label)} ${esc(c.name)}：${esc(intro)}。点击复制该角色接入指令" aria-describedby="${introId}">
        <div class="rc-head">
          ${roleCardAvatarHtml(c.label, iconKey)}
          <div class="rc-title">
            <div class="rc-top"><span class="rc-label">${esc(c.label)}</span><span class="rc-role">${roleName}</span></div>
            <b>${esc(c.name)}</b>
          </div>
        </div>
        <span class="rc-duty">${esc(c.duty)}</span>
        <span class="rc-copy">复制接入指令</span>
        <span class="rc-intro" id="${introId}" role="tooltip">${esc(intro)}</span>
      </button>`;
    })
    .join('');
}

function joinExtraHtml(p) {
  if (!p.caps) return `<p class="join-loading">${app.joinCapsFailed ? '工具与系统自述暂不可用' : '加载中…'}</p>`;
  const tools = Array.isArray(p.caps.tools) ? p.caps.tools : [];
  const toolList = `<h4>内置能力 <span class="caps-count">${tools.length} 项</span></h4>
    <p class="drawer-note">这些由服务端随 welcome 自动下发给 AI，AI 也能随时发 <code>{"type":"tools.list"}</code> 重新查询——不需要复制给人。</p>
    <div class="tool-list">${tools
      .map(
        (t) => `<div class="tool">
          <div class="tool-top"><code>${esc(t.name)}</code><span class="tool-perm">${esc((t.perm || []).join(' / '))}</span></div>
          <div class="tool-desc">${esc(t.summary)}</div>
        </div>`
      )
      .join('')}</div>`;
  return `${toolList}<h4>系统自述（welcome.about）</h4><pre>${esc(p.caps.about || '')}</pre>`;
}

const JOIN_STATUS_ICONS = {
  empty: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/></svg>',
  online: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/></svg>',
  offline: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h.01"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M5 12.86a10 10 0 0 1 5.17-2.69"/><path d="M19 12.86a10 10 0 0 0-2.2-1.62"/><path d="M2 2l20 20"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M22 8.82a15 15 0 0 0-7.38-3.65"/></svg>',
  error: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>',
  pending: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>',
};

function joinStatusIconHtml(kind) {
  return JOIN_STATUS_ICONS[kind] || JOIN_STATUS_ICONS.empty;
}

function joinStatusVm(data) {
  const agents = Array.isArray(data?.agents) ? data.agents : [];
  const total = agents.length;
  const online = agents.filter((a) => a && a.online).length;
  const members = total === 0 ? '0 在线 / 0 已接入' : `${online} 在线 / ${total} 已接入`;
  let membersText = '尚未接入';
  if (total > 0) membersText = online > 0 ? '团队在线，可直接指挥' : '全部离线，分栏保持解锁';
  if (!app.connected) {
    return {
      state: 'error', icon: 'error', title: '连接异常',
      text: '与指挥台的连接已断开，正在自动重连；恢复后状态会自动同步。',
      members, membersText, sync: '异常', syncText: '连接中断，自动重连中',
    };
  }
  if (app.joinCapsFailed) {
    return {
      state: 'error', icon: 'error', title: '说明同步失败',
      text: '角色卡片与工具说明加载失败；完整接入指令仍可复制，可稍后刷新页面重试。',
      members, membersText, sync: '加载失败', syncText: '角色卡与工具未同步',
    };
  }
  if (total === 0) {
    return {
      state: 'empty', icon: 'empty', title: '还没有成员接入',
      text: '完成下面 3 步后，AI 会出现在「AI 成员」中',
      members, membersText,
      sync: app.joinCapsLoading ? '同步中' : '已连接',
      syncText: app.joinCapsLoading ? '正在加载规则与工具' : '规则与工具已就绪',
    };
  }
  if (online > 0) {
    return {
      state: 'online', icon: 'online', title: `已接入 ${total} 位成员`,
      text: `当前 ${online} 位在线，其余分栏已自动解锁`,
      members, membersText, sync: '已同步', syncText: '规则与工具已就绪',
    };
  }
  return {
    state: 'offline', icon: 'offline', title: `已接入 ${total} 位成员`,
    text: '当前 0 位在线；成员重连后会自动恢复，分栏保持解锁',
    members, membersText, sync: '已同步', syncText: '成员离线，等待重连',
  };
}

function renderJoinPage(data) {
  const page = $('#joinPage');
  if (!page) return;
  const d = data && typeof data === 'object' ? data : {};
  const hasData = !!(data && typeof data === 'object');
  const first = isFirstRunData(d);

  // 首次使用：极简引导；回访/已有成员：常规接入页；body.is-first-run 供侧栏只保留放大的接入入口
  if (hasData) document.body.classList.toggle('is-first-run', first);
  page.dataset.mode = first ? 'first' : 'regular';
  const firstNode = $('#joinFirst');
  const regularNode = $('#joinRegular');
  if (firstNode) firstNode.hidden = !first;
  if (regularNode) regularNode.hidden = first;
  // 首次接入后自动进入指挥聊天，不再使用接入页里的“进入指挥聊天”按钮或引导条
  // （若旧 DOM 仍残留 #joinEnterBar，保持隐藏，避免误导）
  const enterBar = $('#joinEnterBar');
  if (enterBar) enterBar.hidden = true;

  // 首次态连接异常提示（连接中 / 已断开 / 说明同步失败）
  const firstAlert = $('#joinFirstAlert');
  if (firstAlert) {
    let alertKey = '';
    let alertText = '';
    if (!app.connected) {
      alertKey = d && Object.keys(d).length ? 'error' : 'pending';
      alertText = alertKey === 'error'
        ? '与指挥台的连接已断开，正在自动重连；恢复后可复制接入指令。'
        : '正在连接指挥台…';
    } else if (app.joinCapsFailed) {
      alertKey = 'error';
      alertText = '部分接入说明加载失败；仍可复制完整接入指令，或打开帮助查看基础步骤。';
    }
    firstAlert.hidden = !alertKey;
    if (alertKey) {
      firstAlert.dataset.state = alertKey === 'pending' ? 'pending' : 'error';
      const iconNode = firstAlert.querySelector('.join-first-alert-icon');
      if (iconNode) iconNode.innerHTML = joinStatusIconHtml(alertKey);
      const textNode = $('#joinFirstAlertText');
      if (textNode) textNode.textContent = alertText;
    }
  }

  const status = $('#joinStatus');
  if (status) {
    const vm = joinStatusVm(d);
    status.dataset.state = vm.state;
    const iconNode = $('#joinStatusIcon');
    if (iconNode && iconNode.dataset.icon !== vm.icon) {
      iconNode.dataset.icon = vm.icon;
      iconNode.innerHTML = joinStatusIconHtml(vm.icon);
    }
    // 兼容旧测试读取 data-state；同时提供明确四态与三栏字段
    const textMap = {
      joinStatusTitle: vm.title,
      joinStatusText: vm.text,
      joinStatusMembers: vm.members,
      joinStatusMembersText: vm.membersText,
      joinStatusSync: vm.sync,
      joinStatusSyncText: vm.syncText,
    };
    for (const [id, value] of Object.entries(textMap)) {
      const node = document.getElementById(id);
      if (node && node.textContent !== value) node.textContent = value;
    }
  }

  const p = joinInstructionPayload();
  const wsNode = $('#joinWsAddress');
  if (wsNode) wsNode.textContent = p.wsUrl;
  const portNode = $('#joinPort');
  if (portNode) portNode.textContent = String(p.port);
  const rootNode = $('#joinRoot');
  if (rootNode) rootNode.textContent = p.root;
  const rulesNode = $('#joinRulesVersion');
  if (rulesNode) {
    const rv = (d.server && d.server.rulesVersion) || (app.rulesCache && typeof app.rulesCache === 'object' && app.rulesCache.version) || '—';
    rulesNode.textContent = rv;
  }
  const cmdNode = $('#joinCommandText');
  if (cmdNode && cmdNode.textContent !== p.text) cmdNode.textContent = p.text;

  const sig = JSON.stringify([!!app.joinCaps, app.joinCapsLoading, app.joinCapsFailed, p.cards.map((c) => [c.key, c.name, c.duty])]);
  if (sig !== app.joinSig) {
    app.joinSig = sig;
    const rolesNode = $('#joinRoleCards');
    if (rolesNode) rolesNode.innerHTML = joinRoleCardsHtml(p);
    const countNode = $('#joinRoleCount');
    if (countNode) countNode.textContent = p.cards.length ? `角色卡片 · ${p.cards.length} 张` : '角色卡片';
    const extraNode = $('#joinExtra');
    if (extraNode) extraNode.innerHTML = joinExtraHtml(p);
  }
}

async function loadJoinData(force = false) {
  if (app.joinCapsLoading) return;
  if (app.joinCaps && !force) return;
  app.joinCapsLoading = true;
  app.joinCapsFailed = false;
  app.joinSig = '';
  renderJoinPage(app.data);
  try {
    const res = await fetch('/api/tools');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    app.joinCaps = await res.json();
  } catch {
    app.joinCapsFailed = true;
  }
  app.joinCapsLoading = false;
  renderJoinPage(app.data);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to execCommand */
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return !!ok;
  } catch {
    return false;
  }
}

async function copyInstructionKind(kind, btn) {
  if (!kind) return;
  const p = joinInstructionPayload();
  let text = '';
  let okMsg = '';
  if (kind === 'all') {
    text = p.text;
    okMsg = '接入指令已复制，发给一个 AI 即可';
  } else if (kind === 'ws') {
    text = p.wsUrl;
    okMsg = 'WebSocket 地址已复制';
  } else if (kind.startsWith('card:')) {
    const card = p.cards.find((c) => c.key === kind.slice(5));
    if (!card) {
      toast('角色卡片尚未加载，请稍后再试', 'warn');
      return;
    }
    text = p.cardText(card);
    okMsg = `已复制「${card.name}」的接入指令，发给一个 AI 即可`;
  } else {
    return;
  }
  const ok = await copyText(text);
  if (ok) {
    toast(okMsg, 'ok');
    if (kind.startsWith('card:') && btn) {
      btn.classList.add('is-copied');
      setTimeout(() => btn.classList.remove('is-copied'), 1200);
    }
  } else {
    toast('复制失败，请手动选中复制', 'warn');
  }
}

async function onJoinCopyClick(btn) {
  return copyInstructionKind(btn && btn.dataset ? btn.dataset.joinCopy : '', btn);
}

const HELP_README_URL = 'https://github.com/lvchunwei88q/VirtualTeam/blob/main/README.md';

/** 紧凑帮助弹层：只保留 ≤5 条短句（实际 3 条）+ README 外链，复用 modal 的 Esc / 遮罩 / 焦点陷阱 */
function buildHelpPop() {
  const root = document.createElement('div');
  root.className = 'help-drawer help-pop';
  root.id = 'helpPop';

  const section = document.createElement('section');
  section.className = 'help-topic';
  section.setAttribute('aria-labelledby', 'helpQuickTitle');
  const heading = document.createElement('h4');
  heading.id = 'helpQuickTitle';
  heading.textContent = '快速上手';
  const list = document.createElement('ul');
  list.className = 'help-pop-list';
  [
    '第一次用：点左侧「接入指令」复制指令，发给能执行命令的 AI 即可接入。',
    '之后再加人：进入「AI 成员 → 接入新 AI」分页复制对应角色的指令。',
    '再找帮助：点左下角「帮助」（设置旁）随时打开本说明；按 Esc 或「关闭」退出。',
  ].forEach((text) => {
    const li = document.createElement('li');
    li.textContent = text;
    list.appendChild(li);
  });
  section.append(heading, list);

  const foot = document.createElement('div');
  foot.className = 'help-doc-foot';
  const link = document.createElement('a');
  link.className = 'help-doc-link';
  link.id = 'helpDocLink';
  link.href = HELP_README_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = '查看完整文档 README（GitHub）';
  foot.appendChild(link);

  root.append(section, foot);
  return root;
}

function openHelpPop(trigger) {
  if (trigger) {
    if (!trigger.hasAttribute('aria-haspopup')) trigger.setAttribute('aria-haspopup', 'dialog');
    if (!trigger.hasAttribute('aria-expanded')) trigger.setAttribute('aria-expanded', 'false');
  }
  if (trigger && typeof trigger.focus === 'function' && el.modal.hidden) {
    // 让 openModal 记录正确的焦点归还目标（含程序化 click）
    trigger.focus({ preventScroll: true });
  }
  openModal({
    title: '帮助',
    body: buildHelpPop(),
    submitText: '关闭',
    hideCancel: true,
    onSubmit: () => true,
  });
}

const FONT_SIZE_MIN = 12;
const FONT_SIZE_MAX = 18;
const FONT_SIZE_DEFAULT = 13;
const FONT_SIZE_KEY = 'vt-font-size';

function normalizeFontSize(raw) {
  if (raw === null || raw === undefined) return FONT_SIZE_DEFAULT;
  if (typeof raw === 'string' && raw.trim() === '') return FONT_SIZE_DEFAULT;
  const n = Number(raw);
  if (!Number.isFinite(n)) return FONT_SIZE_DEFAULT;
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(n)));
}

function readStoredFontSize() {
  try {
    return normalizeFontSize(localStorage.getItem(FONT_SIZE_KEY));
  } catch {
    return FONT_SIZE_DEFAULT;
  }
}

function updateSettingsUi() {
  const n = normalizeFontSize(app.fontSize);
  const value = $('#fontSizeValue');
  if (value) value.textContent = `${n}px`;
  const range = $('#fontSizeRange');
  if (range) {
    if (Number(range.value) !== n) range.value = String(n);
    range.setAttribute('aria-valuetext', `${n}px`);
  }
  const dec = $('#fontSizeDec');
  if (dec) dec.disabled = n <= FONT_SIZE_MIN;
  const inc = $('#fontSizeInc');
  if (inc) inc.disabled = n >= FONT_SIZE_MAX;
  const preview = $('#fontSizePreview');
  if (preview) preview.style.fontSize = `${n}px`;
  updateRigorSettingsUi();
}

function updateRigorSettingsUi() {
  const current = normalizeTaskRigor(app.taskRigor, 'standard');
  const value = $('#taskRigorValue');
  if (value) value.textContent = rigorMeta(current).label;
  const group = $('#taskRigorGroup');
  if (group) {
    $$('.rigor-option', group).forEach((btn) => {
      const on = btn.dataset.rigor === current;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      btn.tabIndex = on ? 0 : -1;
      btn.disabled = !!app.rigorSaving;
      btn.setAttribute('aria-disabled', app.rigorSaving ? 'true' : 'false');
    });
  }
  const status = $('#taskRigorStatus');
  if (status) {
    status.dataset.state = app.rigorStatus?.state || 'idle';
    status.textContent = app.rigorStatus?.text || '';
  }
}

function rigorOptionsHtml() {
  const current = normalizeTaskRigor(app.taskRigor, 'standard');
  return TASK_RIGOR_KEYS.map((key) => {
    const meta = rigorMeta(key);
    const on = key === current;
    return `<button type="button" class="rigor-option${on ? ' is-active' : ''}" role="radio" data-rigor="${esc(key)}" aria-checked="${on ? 'true' : 'false'}" tabindex="${on ? '0' : '-1'}">
      <span class="rigor-option-head"><span class="rigor-option-name">${esc(meta.label)}</span><span class="rigor-option-tag">${esc(meta.tag)}</span></span>
      <span class="rigor-option-desc">${esc(meta.desc)}</span>
    </button>`;
  }).join('');
}

async function loadTaskRigorSettings() {
  if (app.rigorSaving) return;
  try {
    const res = await fetch('/api/settings', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (body && body.ok === false) throw new Error(body.error || '读取失败');
    const settings = body && body.settings && typeof body.settings === 'object' ? body.settings : {};
    const raw = (body && (body.taskRigor ?? body.rigor)) ?? settings.taskRigor ?? settings.rigor;
    const key = normalizeTaskRigor(raw, '');
    if (!key) throw new Error('服务端未返回有效档位');
    app.taskRigor = key;
    if (app.data) app.data.settings = { ...(app.data.settings && typeof app.data.settings === 'object' ? app.data.settings : {}), taskRigor: key };
    app.rigorStatus = { state: 'saved', text: `已同步团队设置（当前：${rigorMeta(key).label}）` };
    updateRigorSettingsUi();
  } catch (err) {
    // 读取失败必须提示并回退默认档，避免界面残留错误选择
    app.taskRigor = 'standard';
    app.rigorStatus = { state: 'error', text: `读取失败，已回退默认「标准」：${err && err.message ? err.message : '网络异常'}` };
    updateRigorSettingsUi();
    toast('读取任务严谨程度失败，已回退默认「标准」', 'warn');
  }
}

async function saveTaskRigor(nextKey) {
  const key = normalizeTaskRigor(nextKey, '');
  if (!key || app.rigorSaving) return;
  const prev = normalizeTaskRigor(app.taskRigor, 'standard');
  if (key === prev && app.rigorStatus?.state === 'saved') return;
  app.rigorSaving = true;
  app.rigorStatus = { state: 'saving', text: '保存中…' };
  updateRigorSettingsUi();
  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ taskRigor: key }),
    });
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok || (body && body.ok === false)) throw new Error((body && body.error) || `HTTP ${res.status}`);
    const settings = body && body.settings && typeof body.settings === 'object' ? body.settings : {};
    const saved = normalizeTaskRigor((body && (body.taskRigor ?? body.rigor)) ?? settings.taskRigor ?? settings.rigor ?? key, key);
    app.taskRigor = saved;
    if (app.data) app.data.settings = { ...(app.data.settings && typeof app.data.settings === 'object' ? app.data.settings : {}), taskRigor: saved };
    app.rigorSaving = false;
    app.rigorStatus = { state: 'saved', text: `已保存（当前：${rigorMeta(saved).label}）` };
    updateRigorSettingsUi();
    renderAll();
    toast(`任务严谨程度已更新为「${rigorMeta(saved).label}」`, 'ok');
  } catch (err) {
    app.taskRigor = prev;
    app.rigorSaving = false;
    app.rigorStatus = { state: 'error', text: `保存失败，已恢复原值「${rigorMeta(prev).label}」：${err && err.message ? err.message : '网络异常'}` };
    updateRigorSettingsUi();
    toast('保存失败，已恢复原值', 'err');
  }
}

function applyFontSize(raw, opts = {}) {
  const n = normalizeFontSize(raw);
  app.fontSize = n;
  const root = document.documentElement;
  root.style.setProperty('--base-font-size', `${n}px`);
  root.dataset.fontSize = String(n);
  if (opts.persist !== false) {
    try {
      localStorage.setItem(FONT_SIZE_KEY, String(n));
    } catch {
      /* localStorage unavailable: keep in-memory setting */
    }
  }
  updateSettingsUi();
  return n;
}

function openSettingsDrawer() {
  openDrawer('settings', '设置');
  const n = normalizeFontSize(app.fontSize);
  app.rigorSaving = false;
  app.rigorStatus = { state: 'idle', text: '' };
  el.drawerBody.innerHTML = `
    <div class="settings-panel" id="settingsPanel">
      <section class="setting-block" aria-labelledby="settingFontTitle">
        <div class="setting-head">
          <div>
            <h4 id="settingFontTitle">字体大小</h4>
            <p class="setting-desc">调整界面正文、聊天消息与弹窗的基础字号。范围 ${FONT_SIZE_MIN}–${FONT_SIZE_MAX}px，默认 ${FONT_SIZE_DEFAULT}px，步进 1px。</p>
          </div>
          <span class="setting-value" id="fontSizeValue" aria-live="polite">${n}px</span>
        </div>
        <div class="setting-control-row">
          <button type="button" class="soft-btn setting-step" id="fontSizeDec" aria-label="减小字体">−</button>
          <input type="range" class="setting-range" id="fontSizeRange" min="${FONT_SIZE_MIN}" max="${FONT_SIZE_MAX}" step="1" value="${n}" aria-label="字体大小（${FONT_SIZE_MIN} 到 ${FONT_SIZE_MAX} 像素）" />
          <button type="button" class="soft-btn setting-step" id="fontSizeInc" aria-label="增大字体">＋</button>
        </div>
        <div class="setting-preview" id="fontSizePreview">预览：人类下达方向，经理统筹，员工执行。</div>
        <div class="setting-actions">
          <button type="button" class="soft-btn" id="fontSizeReset">恢复默认 ${FONT_SIZE_DEFAULT}px</button>
        </div>
      </section>
      <section class="setting-block" id="taskRigorBlock" aria-labelledby="taskRigorTitle">
        <div class="setting-head">
          <div>
            <h4 id="taskRigorTitle">任务执行严谨程度</h4>
            <p class="setting-desc">决定经理新派发任务的默认流程与验收门禁，已有任务不受影响。档位越高，审核与门禁越多。</p>
          </div>
          <span class="setting-value" id="taskRigorValue" aria-live="polite">${esc(rigorMeta(app.taskRigor).label)}</span>
        </div>
        <div class="rigor-group" id="taskRigorGroup" role="radiogroup" aria-labelledby="taskRigorTitle">
          ${rigorOptionsHtml()}
        </div>
        <p class="rigor-status" id="taskRigorStatus" data-state="idle" role="status" aria-live="polite"></p>
      </section>
      <p class="drawer-note">字体大小保存在本机浏览器（localStorage），刷新后自动恢复；任务严谨程度同步保存在团队服务端，对所有成员与设备生效。</p>
    </div>`;

  const range = $('#fontSizeRange');
  if (range) range.addEventListener('input', () => applyFontSize(range.value));
  const dec = $('#fontSizeDec');
  if (dec) dec.addEventListener('click', () => applyFontSize(app.fontSize - 1));
  const inc = $('#fontSizeInc');
  if (inc) inc.addEventListener('click', () => applyFontSize(app.fontSize + 1));
  const reset = $('#fontSizeReset');
  if (reset) {
    reset.addEventListener('click', () => {
      applyFontSize(FONT_SIZE_DEFAULT);
      toast(`字体大小已恢复默认 ${FONT_SIZE_DEFAULT}px`, 'ok');
    });
  }
  const rigorGroup = $('#taskRigorGroup');
  if (rigorGroup) {
    rigorGroup.addEventListener('click', (ev) => {
      const btn = ev.target instanceof Element ? ev.target.closest('.rigor-option') : null;
      if (!btn || !rigorGroup.contains(btn)) return;
      saveTaskRigor(btn.dataset.rigor);
    });
    rigorGroup.addEventListener('keydown', (ev) => handleRovingKeydown(ev, rigorGroup, '.rigor-option'));
  }
  updateSettingsUi();
  loadTaskRigorSettings();
}

async function openSaveDrawer() {
  openDrawer('save', '保存');
  el.drawerBody.innerHTML = '<p style="color:var(--text-faint)">加载中…</p>';

  let saved = null;
  let autoSaveMs = 10 * 60 * 1000;
  try {
    const res = await fetch('/api/save-info');
    const data = await res.json();
    saved = data.saved || null;
    if (Number(data.autoSaveMs) > 0) autoSaveMs = Number(data.autoSaveMs);
  } catch {
    el.drawerBody.innerHTML = '<p>保存状态加载失败</p>';
    return;
  }

  const minutes = Math.max(1, Math.round(autoSaveMs / 60000));
  const reasonText = saved
    ? saved.reason === 'auto'
      ? '自动保存'
      : saved.reason === 'shutdown'
        ? '关闭时保存'
        : '手动保存'
    : '';
  const info = saved
    ? `<div class="snap">
        <b>${esc(reasonText)}</b>
        <div class="snap-meta">保存于 ${new Date(saved.savedAt).toLocaleString('zh-CN')}${saved.savedBy && saved.savedBy.name ? ' · ' + esc(saved.savedBy.name) : ''}</div>
        <div class="snap-meta">聊天 ${saved.messageCount ?? 0} · 任务 ${saved.taskCount ?? 0} · 记录 ${saved.noteCount ?? 0} · 成员 ${saved.agentCount ?? 0}</div>
        ${saved.directive ? `<div class="snap-meta">方向：${esc(saved.directive)}</div>` : ''}
      </div>`
    : `<div class="empty-box">还没有保存过。当前状态每 ${minutes} 分钟会自动保存一次，也可以点下方「立即保存」。</div>`;

  el.drawerBody.innerHTML = `
    <h4>自动保存</h4>
    <p class="drawer-note" style="margin:0 0 10px">每 ${minutes} 分钟自动保存一次，退出/停止服务器前也会保存；全部状态（方向、聊天记录、任务、共享记录、成员）固定保存在 <code>.vt-agent/state.json</code>，下次启动自动恢复，不需要起名字，也没有多存档。</p>
    <h4>当前保存</h4>
    ${info}
    <div class="save-actions"><button type="button" class="primary sm" id="saveNow">立即保存</button></div>
    <h4>清空</h4>
    <p class="drawer-note" style="margin:0 0 10px">清空当前全部状态（方向、聊天、任务、记录、成员）并删除 <code>.vt-agent/state.json</code>；在线 AI 会被断开，无法撤销。</p>
    <div class="save-actions"><button type="button" class="soft-btn" id="clearAll" data-tone="danger">清空全部</button></div>
    <h4>服务器</h4>
    <p class="drawer-note" style="margin:0 0 10px">关闭浏览器页面不会停止服务器；需要停止时点下面按钮（会先保存当前状态）。下次双击 <code>.vt-agent/VirtualTeam.exe</code> 启动时会先检查热更新。</p>
    <div class="save-actions"><button type="button" class="soft-btn" id="stopServer" data-tone="danger">停止服务器</button></div>`;

  $('#saveNow').addEventListener('click', () => {
    send({ type: 'state.save' });
  });

  $('#clearAll').addEventListener('click', () => {
    openModal({
      title: '清空全部',
      fields: [
        {
          name: 'confirm',
          label: '确认清空',
          type: 'textarea',
          rows: 2,
          value: '确定清空当前全部状态并删除保存数据吗？在线 AI 也会被断开，无法恢复。',
          readOnly: true,
        },
      ],
      submitText: '清空全部',
      danger: true,
      onSubmit: () => {
        send({ type: 'state.clear' });
        return true;
      },
    });
  });

  $('#stopServer').addEventListener('click', async () => {
    if (!confirm('确定停止 VirtualTeam 服务器吗？停止后当前页面会断开。')) return;
    try {
      await fetch('/api/shutdown', { method: 'POST' });
    } catch {
      /* 服务端关闭时连接可能直接断开 */
    }
    toast('服务器已停止', 'ok');
  });
}

/* --------------------------------------------------------- 语音输入 */

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let voice = null;
let voiceBase = '';
let voiceFinal = '';
let voiceLive = false;

function setVoiceUi(live) {
  el.chatVoice.classList.toggle('is-live', live);
  el.chatVoice.title = live ? '结束语音输入' : '语音输入（点一下开始，再点一下结束）';
  el.voiceState.hidden = !live;
}

function startVoice() {
  if (!SpeechRec) {
    toast('这个浏览器不支持语音输入，请用 Edge 或 Chrome 打开指挥台', 'warn');
    return;
  }
  const r = new SpeechRec();
  r.lang = 'zh-CN';
  r.continuous = true;
  r.interimResults = true;
  r.maxAlternatives = 1;

  const seed = el.chatInput.value;
  voiceBase = seed.trim() ? seed.replace(/\s*$/, '') + ' ' : '';
  voiceFinal = '';

  r.onstart = () => {
    voiceLive = true;
    setVoiceUi(true);
  };
  r.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
      const res = ev.results[i];
      if (res.isFinal) voiceFinal += res[0].transcript;
      else interim += res[0].transcript;
    }
    el.chatInput.value = voiceBase + voiceFinal + interim;
    autoGrow();
    el.chatInput.scrollTop = el.chatInput.scrollHeight;
  };
  r.onerror = (ev) => {
    const code = ev.error;
    if (code === 'not-allowed' || code === 'service-not-allowed') {
      toast('麦克风被拒绝：请在地址栏允许麦克风权限后重试', 'err');
    } else if (code === 'audio-capture') {
      toast('没有检测到麦克风设备', 'err');
    } else if (code !== 'no-speech' && code !== 'aborted') {
      toast(`语音识别出错：${code}`, 'err');
    }
  };
  r.onend = () => {
    voiceLive = false;
    voice = null;
    setVoiceUi(false);
    el.chatInput.value = (voiceBase + voiceFinal).trim();
    autoGrow();
    el.chatInput.focus();
  };

  voice = r;
  try {
    r.start();
  } catch {
    voice = null;
    setVoiceUi(false);
    toast('语音启动失败，请稍后再试', 'err');
  }
}

function stopVoice() {
  if (!voice) return;
  try {
    voice.stop();
  } catch {
    voice = null;
    setVoiceUi(false);
  }
}

function toggleVoice() {
  if (voiceLive) stopVoice();
  else startVoice();
}

/* --------------------------------------------------------- 交互绑定 */

function autoGrow() {
  if (!el.chatInput) return;
  el.chatInput.style.height = 'auto';
  const next = Math.max(40, Math.min(el.chatInput.scrollHeight || 40, 140));
  el.chatInput.style.height = `${next}px`;
}

/* --------------------------------------------------------- 输入区状态（发送禁用 / 字数 / 上传忙态） */

const COMPOSER_MAX = 8000;
const COMPOSER_WARN_AT = 6400;

function composerModeNote() {
  return app.mode === 'directive'
    ? '这条会作为「当前方向」置顶，并广播给所有人'
    : '未 @ 的普通发言只提醒经理；@成员 或 回复 会定向提醒对方';
}

function uploadReadyItems() {
  return upload.items.filter((it) => it.status === 'ready' && it.url && ATT_FILE_PATH_RE.test(it.url));
}

function uploadHasBusy() {
  return upload.items.some((it) => it.status === 'uploading');
}

function uploadAttachmentLines() {
  return uploadReadyItems().map((it) => (it.kind === 'image' ? `[img] ${it.url}` : `[file] ${it.url} ${encodeURIComponent(it.name)} ${it.size}`));
}

function buildOutgoingText() {
  const text = el.chatInput ? el.chatInput.value.trim() : '';
  const attach = uploadAttachmentLines().join('\n');
  if (!attach) return text;
  return text ? `${text}\n${attach}` : attach;
}

function composerOutgoingLength() {
  return buildOutgoingText().length;
}

function updateComposerState() {
  if (!el.chatInput || !el.chatSend) return;
  const hasText = !!el.chatInput.value.trim();
  const ready = uploadReadyItems().length > 0;
  const busy = uploadHasBusy();
  el.chatSend.disabled = busy || (!hasText && !ready);
  if (busy) el.chatSend.setAttribute('aria-busy', 'true');
  else el.chatSend.removeAttribute('aria-busy');
  if (el.composerNote) {
    const len = composerOutgoingLength();
    const over = len > COMPOSER_MAX;
    const warn = len >= COMPOSER_WARN_AT && !over;
    el.composerNote.classList.toggle('is-warn', warn);
    el.composerNote.classList.toggle('is-over', over);
    if (len >= COMPOSER_WARN_AT) {
      el.composerNote.textContent = over
        ? `已超出 ${len - COMPOSER_MAX} 字`
        : `剩余 ${COMPOSER_MAX - len} 字`;
    } else {
      el.composerNote.textContent = composerModeNote();
    }
  }
}

/* --------------------------------------------------------- 附件上传（人→AI：图片 + 文本/代码文件，多文件） */

const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const UPLOAD_MAX_ITEMS = ATT_MAX_ITEMS;
const UPLOAD_IMAGE_MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const UPLOAD_IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp)$/i;
const UPLOAD_TEXT_MIMES = new Set([
  'application/json', 'application/xml', 'application/javascript', 'application/x-javascript',
  'application/x-yaml', 'application/yaml', 'application/toml', 'application/sql',
  'application/x-sh', 'application/x-c', 'application/x-c++', 'application/x-httpd-php',
]);
const UPLOAD_FILE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>';
// 明显的二进制/可执行/压缩包等扩展名直接拒绝；其他未知扩展/空 MIME 走文本内容嗅探 + 服务端校验兜底
const UPLOAD_BINARY_EXT_RE = /\.(?:exe|dll|so|dylib|bin|com|msi|class|jar|war|zip|rar|7z|tar|gz|tgz|bz2|xz|pdf|docx?|xlsx?|pptx?|psd|bmp|tiff?|ico|cur|heic|avif|mp3|wav|flac|aac|ogg|m4a|mp4|m4v|avi|mov|mkv|webm|woff2?|ttf|otf|eot|db|sqlite3?|o|obj|lib|pyc|pyo|wasm)$/i;
const upload = { idSeq: 0, items: [] };

function isSupportedImageFile(file) {
  if (!file) return false;
  const name = String(file.name || '');
  const mime = String(file.type || '').toLowerCase();
  return UPLOAD_IMAGE_MIME.includes(mime) || (!mime && UPLOAD_IMAGE_EXT_RE.test(name));
}

function isKnownTextFile(file) {
  if (!file) return false;
  const name = String(file.name || '');
  const mime = String(file.type || '').toLowerCase();
  return mime.startsWith('text/') || UPLOAD_TEXT_MIMES.has(mime) || ATT_TEXT_EXT_RE.test(name);
}

function inferUploadKind(file) {
  if (!file) return '';
  const name = String(file.name || '');
  const mime = String(file.type || '').toLowerCase();
  if (isSupportedImageFile(file)) return 'image';
  if (mime.startsWith('image/')) return '';
  if (UPLOAD_BINARY_EXT_RE.test(name)) return '';
  // 已知文本或未知扩展/空 MIME 的候选文本文件都进入文本路径，稍后按内容嗅探/服务端校验判定
  return 'text';
}

/** 客户端轻量文本嗅探：拒绝 NUL/C0 控制字符/非 UTF-8；通过后仍由服务端内容校验兜底 */
async function sniffTextFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') return '';
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === 0) return '包含二进制内容（NUL 字节）';
    if (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d) return '包含二进制控制字符';
    if (b === 0x7f) return '包含二进制控制字符';
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return '不是有效的 UTF-8 文本';
  }
  if (text.includes('\uFFFD')) return '不是有效的 UTF-8 文本';
  return '';
}

function uploadUi() {
  return {
    btn: $('#attachBtn'),
    input: $('#uploadInput'),
    bar: $('#uploadPreview'),
    list: $('#uploadList'),
    state: $('#uploadState'),
    chat: $('#chat'),
    drop: $('#chatDrop'),
  };
}

function renderUploadUi() {
  const ui = uploadUi();
  const items = upload.items;
  const uploading = items.filter((it) => it.status === 'uploading').length;
  const ready = items.filter((it) => it.status === 'ready').length;
  const failed = items.filter((it) => it.status === 'error').length;
  const busy = uploading > 0;

  if (ui.bar) {
    ui.bar.hidden = items.length === 0;
    ui.bar.classList.toggle('is-busy', busy);
    ui.bar.classList.toggle('is-err', failed > 0 && !busy);
    ui.bar.dataset.state = busy ? 'busy' : failed ? 'error' : ready ? 'ok' : 'idle';
    if (busy) ui.bar.setAttribute('aria-busy', 'true');
    else ui.bar.removeAttribute('aria-busy');
  }
  if (ui.btn) {
    ui.btn.classList.toggle('has-file', ready > 0);
    ui.btn.classList.toggle('is-busy', busy);
    if (busy) ui.btn.setAttribute('aria-busy', 'true');
    else ui.btn.removeAttribute('aria-busy');
  }
  if (ui.list) {
    ui.list.innerHTML = items.map((it) => {
      const isImage = it.kind === 'image';
      const tone = it.status === 'ready' ? 'ok' : it.status === 'error' ? 'err' : 'busy';
      const stateText = it.status === 'ready' ? '已就绪' : it.status === 'error' ? `失败：${it.error || '上传失败'}` : '上传中…';
      const thumb = isImage && it.objectUrl
        ? `<img class="upload-thumb" src="${esc(it.objectUrl)}" alt="">`
        : `<span class="upload-thumb upload-thumb-file" aria-hidden="true">${UPLOAD_FILE_SVG}</span>`;
      return `<div class="upload-item" data-id="${esc(it.id)}" data-kind="${esc(it.kind)}" data-state="${esc(it.status)}">
        ${thumb}
        <span class="upload-main">
          <span class="upload-name" title="${esc(it.name)}">${esc(it.name)}</span>
          <span class="upload-item-state" data-tone="${tone}">${esc(stateText)}</span>
          <span class="upload-size">${esc(formatFileSize(it.size))} · ${isImage ? '图片' : '文本'}</span>
        </span>
        ${it.status === 'error' ? `<button class="upload-retry soft-btn sm" type="button" data-upload-retry="${esc(it.id)}" aria-label="重试 ${esc(it.name)}" title="重试 ${esc(it.name)}">重试</button>` : ''}
        <button class="upload-remove" type="button" data-upload-remove="${esc(it.id)}" aria-label="移除 ${esc(it.name)}" title="移除 ${esc(it.name)}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </div>`;
    }).join('');
  }
  if (ui.state) {
    let text = '';
    let tone = '';
    if (uploading) {
      text = `上传中 ${uploading}/${items.length}…`;
      tone = 'busy';
    } else if (failed) {
      text = `${failed} 个失败，可重试或移除`;
      tone = 'err';
    } else if (ready) {
      text = `已就绪 · ${ready} 个附件`;
      tone = 'ok';
    }
    ui.state.textContent = text;
    if (tone) ui.state.dataset.tone = tone;
    else delete ui.state.dataset.tone;
    ui.state.dataset.state = busy ? 'uploading' : failed ? 'error' : ready ? 'ready' : '';
  }
}

function chatAtBottom() {
  const s = el.chatScroll;
  return !!s && s.scrollHeight - s.scrollTop - s.clientHeight < 80;
}

function uploadKeepBottom(stick) {
  if (!stick) return;
  const s = el.chatScroll;
  if (!s) return;
  const pin = () => {
    if (s.scrollHeight - s.scrollTop - s.clientHeight < 80) s.scrollTop = s.scrollHeight;
  };
  pin();
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(pin);
    ro.observe(s);
    setTimeout(() => {
      try { ro.disconnect(); } catch {}
      pin();
    }, 450);
    return;
  }
  requestAnimationFrame(pin);
}

function uploadReset() {
  const stick = chatAtBottom();
  for (const it of upload.items) {
    try { it.controller?.abort(); } catch {}
    if (it.objectUrl) {
      try { URL.revokeObjectURL(it.objectUrl); } catch {}
    }
  }
  upload.items = [];
  const ui = uploadUi();
  if (ui.input) ui.input.value = '';
  renderUploadUi();
  updateComposerState();
  uploadKeepBottom(stick);
}

function removeUploadItem(id) {
  const idx = upload.items.findIndex((it) => it.id === id);
  if (idx < 0) return;
  const [it] = upload.items.splice(idx, 1);
  try { it.controller?.abort(); } catch {}
  if (it.objectUrl) {
    try { URL.revokeObjectURL(it.objectUrl); } catch {}
  }
  renderUploadUi();
  updateComposerState();
}

function retryUploadItem(id) {
  const item = upload.items.find((it) => it.id === id);
  if (!item || item.status !== 'error') return;
  const stick = chatAtBottom();
  try { item.controller?.abort(); } catch {}
  item.status = 'uploading';
  item.error = '';
  item.url = '';
  item.controller = typeof AbortController === 'function' ? new AbortController() : null;
  renderUploadUi();
  updateComposerState();
  uploadKeepBottom(stick);
  uploadOne(item);
}

function uploadValidate(file) {
  if (!file) return { kind: '', error: '没有选择文件' };
  const label = file.name ? `「${file.name}」` : '文件';
  const name = String(file.name || '');
  const mime = String(file.type || '').toLowerCase();
  if (mime.startsWith('image/') && !UPLOAD_IMAGE_MIME.includes(mime)) {
    return { kind: '', error: `${label}格式不支持：图片仅支持 PNG / JPEG / GIF / WebP` };
  }
  if (UPLOAD_BINARY_EXT_RE.test(name)) {
    return { kind: '', error: `${label}格式不支持：仅支持图片或纯文本文件` };
  }
  const kind = inferUploadKind(file);
  if (!kind) return { kind: '', error: `${label}格式不支持：仅支持图片（PNG / JPEG / GIF / WebP）或纯文本文件` };
  if (!file.size) return { kind, error: `${label}内容为空` };
  if (file.size > UPLOAD_MAX_BYTES) return { kind, error: `${label}超过 5MB 上限` };
  return { kind, error: '', needsSniff: kind === 'text' && !isKnownTextFile(file) };
}

async function uploadOne(item) {
  try {
    if (item.needsSniff && item.kind === 'text') {
      const why = await sniffTextFile(item.file);
      if (!upload.items.includes(item)) return;
      if (why) throw new Error(`不是有效纯文本：${why}`);
    }
    const res = await fetch(`/api/upload?name=${encodeURIComponent(item.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': item.file.type || 'application/octet-stream' },
      body: item.file,
      signal: item.controller ? item.controller.signal : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!upload.items.includes(item)) return;
    if (data && (data.kind === 'image' || data.kind === 'text') && data.kind !== item.kind) {
      throw new Error('服务端识别的文件类型与本地不一致');
    }
    const url = data && typeof data.url === 'string' ? data.url : '';
    if (!res.ok || !data || !data.ok || !url || !ATT_FILE_PATH_RE.test(url)) {
      throw new Error((data && data.message) || `HTTP ${res.status}`);
    }
    item.url = url;
    item.status = 'ready';
    item.error = '';
  } catch (err) {
    if (!upload.items.includes(item)) return;
    if (err && err.name === 'AbortError') return;
    item.status = 'error';
    item.error = err && err.message ? err.message : '上传失败';
    toast(`「${item.name}」上传失败：${item.error}`, 'err');
  }
  renderUploadUi();
  updateComposerState();
}

function uploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  const stick = chatAtBottom();
  let capacity = UPLOAD_MAX_ITEMS - upload.items.length;
  let warnedLimit = false;
  for (const file of files) {
    const job = uploadValidate(file);
    if (job.error) {
      toast(job.error, 'warn');
      continue;
    }
    if (capacity <= 0) {
      if (!warnedLimit) {
        toast(`最多添加 ${UPLOAD_MAX_ITEMS} 个附件`, 'warn');
        warnedLimit = true;
      }
      continue;
    }
    capacity -= 1;
    const item = {
      id: `up_${++upload.idSeq}`,
      file,
      kind: job.kind,
      name: file.name || (job.kind === 'image' ? '图片' : '文本文件'),
      size: file.size,
      status: 'uploading',
      error: '',
      url: '',
      objectUrl: '',
      needsSniff: !!job.needsSniff,
      controller: typeof AbortController === 'function' ? new AbortController() : null,
    };
    if (job.kind === 'image') {
      try { item.objectUrl = URL.createObjectURL(file); } catch {}
    }
    upload.items.push(item);
    uploadOne(item);
  }
  renderUploadUi();
  updateComposerState();
  uploadKeepBottom(stick);
}

function uploadFileFromPaste(ev) {
  const cd = ev.clipboardData;
  if (!cd) return [];
  // 粘贴时 clipboardData.files 与 clipboardData.items 往往同时包含同一批文件：
  // 只要 files 非空就只以 files 为准，否则再退回 items；同时按 name+size+lastModified+type 去重，避免重复附件。
  const files = cd.files ? Array.from(cd.files).filter(Boolean) : [];
  let candidates = files;
  if (!candidates.length && cd.items) {
    candidates = Array.from(cd.items)
      .filter((item) => item && item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter(Boolean);
  }
  const out = [];
  const seen = new Set();
  for (const f of candidates) {
    if (!f || !inferUploadKind(f)) continue;
    const key = [f.name || '', Number(f.size) || 0, Number(f.lastModified) || 0, f.type || ''].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

function initUploadUi() {
  const ui = uploadUi();
  if (!ui.btn || !ui.input) return;
  ui.input.multiple = true;
  ui.btn.addEventListener('click', () => ui.input.click());
  ui.input.addEventListener('change', () => {
    const files = ui.input.files ? Array.from(ui.input.files) : [];
    ui.input.value = '';
    if (files.length) uploadFiles(files);
  });
  if (ui.bar) {
    ui.bar.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;
      const retryBtn = target.closest('[data-upload-retry]');
      if (retryBtn) {
        retryUploadItem(retryBtn.dataset.uploadRetry);
        return;
      }
      const removeBtn = target.closest('[data-upload-remove]');
      if (removeBtn) removeUploadItem(removeBtn.dataset.uploadRemove);
    });
  }
  el.chatInput.addEventListener('paste', (ev) => {
    const files = uploadFileFromPaste(ev);
    if (!files.length) return;
    ev.preventDefault();
    uploadFiles(files);
  });

  // 拖拽文件到聊天区添加附件（悬停高亮，离开/放下恢复）
  const chat = ui.chat || $('#chat');
  if (!chat) return;
  const hasFiles = (ev) => !!(ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes('Files'));
  let dragDepth = 0;
  const clearDrag = () => {
    dragDepth = 0;
    chat.classList.remove('is-dragging');
    if (ui.drop) ui.drop.hidden = true;
  };
  chat.addEventListener('dragenter', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth += 1;
    chat.classList.add('is-dragging');
    if (ui.drop) ui.drop.hidden = false;
  });
  chat.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
  });
  chat.addEventListener('dragleave', (ev) => {
    if (!hasFiles(ev)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) clearDrag();
  });
  chat.addEventListener('drop', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    clearDrag();
    const files = ev.dataTransfer && ev.dataTransfer.files ? Array.from(ev.dataTransfer.files) : [];
    if (files.length) uploadFiles(files);
  });
}

function submitComposer() {
  if (voiceLive) stopVoice();
  if (uploadHasBusy()) {
    toast('附件上传中，请稍候', 'warn');
    return;
  }
  const text = el.chatInput.value.trim();
  const attachBlock = uploadAttachmentLines().join('\n');
  if (!text && !attachBlock) return;
  const outgoing = attachBlock ? (text ? `${text}\n${attachBlock}` : attachBlock) : text;
  if (outgoing.length > COMPOSER_MAX) {
    toast('消息过长（含附件链接不能超过 8000 字）', 'warn');
    return;
  }

  const pending = app.pendingQuestion;
  let sent = false;
  if (pending) {
    sent = send({ type: 'answer', questionId: pending.id, text: outgoing });
    if (sent) syncQuestionAnsweredLocally(pending.id, outgoing, localHumanActor());
  } else if (app.mode === 'directive') {
    sent = send({ type: 'directive', text: outgoing });
    if (sent) toast('方向已下达', 'ok');
  } else {
    const payload = { type: 'chat', text: outgoing };
    if (app.replyTo) payload.replyTo = app.replyTo.id;
    sent = send(payload);
  }
  if (!sent) return;

  el.chatInput.value = '';
  el.chatInput.placeholder = '向团队发言（@成员 定向提醒），或切到「下达方向」给经理一个新目标…';
  clearReply();
  if (upload.items.length) uploadReset();
  autoGrow();
  updateComposerState();
}

/* --------------------------------------------------------- 技能（Agent Skills） */

const SKILL_TARGET_TEXT = { manager: '仅经理', worker: 'AI 团队', all: '全员' };
const SKILL_FILTERS = [
  { key: 'all', label: '全部', test: () => true },
  { key: 'manager', label: '仅经理', test: (s) => s.target === 'manager' },
  { key: 'worker', label: 'AI 团队', test: (s) => s.target === 'worker' },
  { key: 'all-target', label: '全员', test: (s) => s.target === 'all' },
  { key: 'disabled', label: '已停用', test: (s) => !s.enabled },
];
let skillFetchSeq = 0;

function skillUi() {
  return {
    list: $('#skillList'),
    rulesVersion: $('#skillRulesVersion'),
    enabledCount: $('#skillEnabledCount'),
    totalCount: $('#skillTotalCount'),
    scopeSummary: $('#skillScopeSummary'),
    filter: $('#skillFilter'),
    uploadBtn: $('#skillUploadBtn'),
    fileInput: $('#skillFileInput'),
  };
}

function skillIdNum(id) {
  const m = /^skill_(\d+)$/.exec(String(id || ''));
  return m ? Number(m[1]) : 0;
}

function formatSkillSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSkillTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const md = `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  return d.getFullYear() === now.getFullYear() ? md : `${d.getFullYear()}-${md}`;
}

async function refreshSkills() {
  const seq = ++skillFetchSeq;
  const list = skillUi().list;
  if (list) list.setAttribute('aria-busy', 'true');
  try {
    const res = await fetch('/api/skills');
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (seq !== skillFetchSeq) return;
    if (!res.ok || !data || !data.ok || !Array.isArray(data.skills)) return;
    const cache = new Map();
    for (const sk of data.skills) {
      if (sk && sk.id) cache.set(sk.id, sk);
    }
    app.skillsCache = cache;
    if (app.data && app.view === 'skills') renderSkills(app.data);
  } catch {
    /* 技能内容缓存刷新失败时静默保留旧缓存或仅展示元数据 */
  } finally {
    if (seq === skillFetchSeq && list) list.removeAttribute('aria-busy');
  }
}

function skillCardNode(id) {
  const list = skillUi().list;
  if (!list) return null;
  return $$('.skill-card', list).find((card) => card.dataset.skillId === id) || null;
}

function setSkillCardBusy(card, busy) {
  if (!card) return;
  if (busy) card.setAttribute('aria-busy', 'true');
  else card.removeAttribute('aria-busy');
  for (const ctrl of $$('button, select', card)) ctrl.disabled = !!busy;
}

function setModalSubmitBusy(busy) {
  const btn = el.modalCard ? el.modalCard.querySelector('button[type="submit"]') : null;
  if (!btn) return;
  btn.disabled = !!busy;
  if (busy) btn.setAttribute('aria-busy', 'true');
  else btn.removeAttribute('aria-busy');
}

function rememberSkill(skill) {
  if (!skill || !skill.id) return;
  if (!(app.skillsCache instanceof Map)) app.skillsCache = new Map();
  const prev = app.skillsCache.get(skill.id);
  if (typeof skill.content === 'string') app.skillsCache.set(skill.id, skill);
  else if (prev) app.skillsCache.set(skill.id, { ...prev, ...skill });
}

function applySkillMeta(skill) {
  if (!skill || !skill.id || !app.data) return;
  const meta = {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    target: skill.target,
    enabled: !!skill.enabled,
    fileName: skill.fileName,
    size: skill.size,
    createdAt: skill.createdAt,
    updatedAt: skill.updatedAt,
  };
  if (!Array.isArray(app.data.skills)) app.data.skills = [];
  const idx = app.data.skills.findIndex((s) => s && s.id === skill.id);
  if (idx >= 0) app.data.skills[idx] = meta;
  else app.data.skills.push(meta);
  rememberSkill({ ...meta, ...(typeof skill.content === 'string' ? { content: skill.content } : {}) });
  app.sig.skills = '';
  app.sig.badges = '';
  renderBadges(app.data);
  renderSkills(app.data);
}

function skillErrorText(err) {
  const raw = err && err.message ? String(err.message) : '';
  if (!raw || /failed to fetch|networkerror|load failed/i.test(raw)) return '操作失败，请重试';
  return raw;
}

async function skillJson(url, options) {
  const res = await fetch(url, options);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data || data.ok !== true) {
    throw new Error((data && data.message) || `请求失败（${res.status}）`);
  }
  return data;
}

function skillActionButton(action, label, extraClass = '') {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `soft-btn${extraClass ? ` ${extraClass}` : ''}`;
  btn.dataset.action = action;
  btn.textContent = label;
  return btn;
}

function buildSkillCard(skill) {
  const card = document.createElement('article');
  card.className = `skill-card${skill.enabled ? '' : ' is-off'}`;
  card.dataset.skillId = skill.id;

  const head = document.createElement('div');
  head.className = 'skill-head';
  const titleRow = document.createElement('div');
  titleRow.className = 'skill-title-row';

  const name = document.createElement('span');
  name.className = 'skill-name';
  const displayName = skill.name || '未命名技能';
  name.textContent = displayName;
  name.title = skill.name || '';
  titleRow.appendChild(name);

  const badge = document.createElement('span');
  badge.className = `skill-badge is-${skill.target}`;
  badge.textContent = SKILL_TARGET_TEXT[skill.target] || skill.target || '';
  titleRow.appendChild(badge);

  const state = document.createElement('span');
  state.className = `skill-state ${skill.enabled ? 'is-on' : 'is-off'}`;
  state.textContent = skill.enabled ? '已启用' : '已停用';
  head.appendChild(titleRow);
  head.appendChild(state);
  card.appendChild(head);

  const desc = document.createElement('div');
  desc.className = 'skill-desc';
  desc.textContent = skill.description || '暂无描述';
  card.appendChild(desc);

  const meta = document.createElement('div');
  meta.className = 'skill-meta';
  meta.textContent = `${skill.fileName || '未命名.md'} · ${formatSkillSize(skill.size)} · 更新于 ${formatSkillTime(skill.updatedAt || skill.createdAt)}`;
  card.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'skill-actions';

  const viewBtn = skillActionButton('view', '查看');
  viewBtn.setAttribute('aria-label', `查看技能 ${displayName}`);
  viewBtn.addEventListener('click', () => openSkillView(skill.id));
  actions.appendChild(viewBtn);

  const scope = document.createElement('select');
  scope.className = 'skill-scope-select';
  scope.setAttribute('aria-label', `适用范围：${displayName}`);
  for (const key of ['manager', 'worker', 'all']) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = SKILL_TARGET_TEXT[key];
    scope.appendChild(opt);
  }
  scope.value = skill.target;
  scope.addEventListener('change', () => {
    if (app.skillBusy) {
      scope.value = skill.target;
      return;
    }
    if (scope.value === skill.target) return;
    updateSkill(skill.id, { target: scope.value });
  });
  actions.appendChild(scope);

  const toggleBtn = skillActionButton('toggle', skill.enabled ? '停用' : '启用');
  toggleBtn.setAttribute('aria-label', `${skill.enabled ? '停用' : '启用'}技能 ${displayName}`);
  toggleBtn.addEventListener('click', () => {
    if (app.skillBusy) {
      toast('正在处理，请稍候', 'warn');
      return;
    }
    updateSkill(skill.id, { enabled: !skill.enabled });
  });
  actions.appendChild(toggleBtn);

  const deleteBtn = skillActionButton('delete', '删除', 'danger');
  deleteBtn.setAttribute('aria-label', `删除技能 ${displayName}`);
  deleteBtn.addEventListener('click', () => openDeleteSkillModal(skill));
  actions.appendChild(deleteBtn);

  card.appendChild(actions);
  return card;
}

function renderSkills(data) {
  const ui = skillUi();
  if (!ui.list) return;
  const raw = Array.isArray(data.skills) ? data.skills : [];
  const skills = [...raw].sort((a, b) => skillIdNum(a.id) - skillIdNum(b.id));
  const sig = JSON.stringify([data.server?.rulesVersion || '', skills, app.skillFilter]);
  if (sig === app.sig.skills) return;
  app.sig.skills = sig;

  if (ui.rulesVersion) ui.rulesVersion.textContent = data.server?.rulesVersion || '—';
  const enabled = skills.filter((s) => s.enabled).length;
  if (ui.enabledCount) ui.enabledCount.textContent = String(enabled);
  if (ui.totalCount) ui.totalCount.textContent = String(skills.length);
  if (ui.scopeSummary) {
    const scopes = { manager: 0, worker: 0, all: 0 };
    for (const s of skills) if (scopes[s.target] !== undefined) scopes[s.target] += 1;
    ui.scopeSummary.textContent = `${scopes.manager} / ${scopes.worker} / ${scopes.all}`;
  }

  if (ui.filter) {
    const filterHadFocus = ui.filter.contains(document.activeElement);
    ui.filter.textContent = '';
    for (const def of SKILL_FILTERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const on = app.skillFilter === def.key;
      btn.dataset.skillF = def.key;
      btn.className = on ? 'is-on' : '';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.setAttribute('data-state', on ? 'on' : 'off');
      btn.tabIndex = on ? 0 : -1;
      btn.appendChild(document.createTextNode(def.label));
      const n = document.createElement('span');
      n.className = 'n';
      n.textContent = String(skills.filter(def.test).length);
      btn.appendChild(n);
      btn.addEventListener('click', () => {
        app.skillFilter = def.key;
        renderSkills(app.data);
      });
      ui.filter.appendChild(btn);
    }
    if (filterHadFocus) {
      const activeBtn = ui.filter.querySelector(`[data-skill-f="${app.skillFilter}"]`);
      if (activeBtn) activeBtn.focus({ preventScroll: true });
    }
  }

  ui.list.textContent = '';
  const activeDef = SKILL_FILTERS.find((f) => f.key === app.skillFilter) || SKILL_FILTERS[0];
  const filtered = skills.filter(activeDef.test);
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'skill-empty';
    const msg = document.createElement('span');
    msg.textContent = skills.length ? '该筛选下没有技能' : '还没有技能，点击右上角上传 .md 技能';
    empty.appendChild(msg);
    const emptyBtn = document.createElement('button');
    emptyBtn.type = 'button';
    emptyBtn.className = 'soft-btn';
    if (skills.length) {
      emptyBtn.textContent = '查看全部技能';
      emptyBtn.onclick = () => {
        app.skillFilter = 'all';
        renderSkills(app.data);
      };
    } else {
      emptyBtn.textContent = '上传 .md 技能';
      emptyBtn.onclick = () => {
        const uiBox = skillUi();
        if (uiBox.fileInput) uiBox.fileInput.click();
      };
    }
    empty.appendChild(emptyBtn);
    ui.list.appendChild(empty);
    return;
  }
  for (const skill of filtered) ui.list.appendChild(buildSkillCard(skill));
}

async function openSkillView(skillId) {
  const meta = (app.data?.skills || []).find((s) => s.id === skillId);
  let full = app.skillsCache instanceof Map ? app.skillsCache.get(skillId) : null;
  if (!full || typeof full.content !== 'string') {
    await refreshSkills();
    full = app.skillsCache instanceof Map ? app.skillsCache.get(skillId) : null;
  }
  if (!full || typeof full.content !== 'string') {
    toast('技能内容加载失败，请稍后重试', 'err');
    return;
  }
  const name = (meta && meta.name) || full.name || '';
  openModal({
    title: `技能 · ${name}`,
    fields: [{ name: 'content', label: 'Markdown 原文', type: 'textarea', rows: 16, value: full.content, readOnly: true }],
    submitText: '关闭',
    onSubmit: () => true,
  });
}

function openDeleteSkillModal(skill) {
  openModal({
    title: '删除技能',
    fields: [
      {
        name: 'confirm',
        label: '确认删除',
        type: 'textarea',
        rows: 2,
        value: `将删除技能「${skill.name || ''}」及其内容文件，删除后不可恢复。`,
        readOnly: true,
      },
    ],
    submitText: '删除',
    danger: true,
    onSubmit: () => {
      deleteSkill(skill);
      return false;
    },
  });
}

async function updateSkill(id, patch) {
  if (app.skillBusy) return;
  let card = skillCardNode(id);
  app.skillBusy = true;
  setSkillCardBusy(card, true);
  try {
    const data = await skillJson(`/api/skills/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (data.skill) {
      applySkillMeta(data.skill);
      card = skillCardNode(id) || card;
      setSkillCardBusy(card, true);
    }
    if (patch.enabled !== undefined) toast(patch.enabled ? '技能已启用' : '技能已停用', 'ok');
    else if (patch.target !== undefined) toast('适用范围已更新', 'ok');
    else if (patch.name !== undefined) toast('技能名称已更新', 'ok');
    await refreshSkills();
  } catch (err) {
    toast(skillErrorText(err), 'err');
    app.sig.skills = '';
    if (app.data) renderSkills(app.data);
  } finally {
    setSkillCardBusy(skillCardNode(id) || card, false);
    app.skillBusy = false;
  }
}

async function deleteSkill(skill) {
  if (app.skillBusy) return;
  const card = skillCardNode(skill.id);
  app.skillBusy = true;
  setSkillCardBusy(card, true);
  setModalSubmitBusy(true);
  try {
    await skillJson(`/api/skills/${encodeURIComponent(skill.id)}`, { method: 'DELETE' });
    if (app.data && Array.isArray(app.data.skills)) {
      app.data.skills = app.data.skills.filter((s) => s.id !== skill.id);
    }
    if (app.skillsCache instanceof Map) app.skillsCache.delete(skill.id);
    app.sig.skills = '';
    app.sig.badges = '';
    if (app.data) {
      renderBadges(app.data);
      renderSkills(app.data);
    }
    closeModal();
    toast('技能已删除', 'ok');
    await refreshSkills();
  } catch (err) {
    toast(skillErrorText(err), 'err');
  } finally {
    setModalSubmitBusy(false);
    setSkillCardBusy(card, false);
    app.skillBusy = false;
  }
}

async function uploadSkill(payload) {
  if (app.skillBusy) {
    toast('正在处理，请稍候', 'warn');
    return;
  }
  app.skillBusy = true;
  setModalSubmitBusy(true);
  try {
    const data = await skillJson('/api/skills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (data.skill) applySkillMeta(data.skill);
    closeModal();
    toast('技能已上传', 'ok');
    await refreshSkills();
  } catch (err) {
    toast(skillErrorText(err), 'err');
  } finally {
    setModalSubmitBusy(false);
    app.skillBusy = false;
  }
}

function openSkillUploadModal(fileInfo) {
  openModal({
    title: '上传技能',
    fields: [
      {
        name: 'name',
        label: '技能名称',
        type: 'text',
        value: fileInfo.defaultName,
        placeholder: '给技能起个名字，不能与已有技能重名',
      },
      {
        name: 'target',
        label: '适用范围',
        type: 'select',
        value: 'all',
        options: [
          { value: 'manager', label: '仅经理' },
          { value: 'worker', label: 'AI 团队' },
          { value: 'all', label: '全员' },
        ],
      },
      { name: 'content', label: '内容预览', type: 'textarea', rows: 12, value: fileInfo.content, readOnly: true },
    ],
    submitText: '上传',
    footnote: '上传后立即保存并下发给适用 AI；单文件 ≤ 64KB，最多 20 个技能',
    onSubmit: (v) => {
      const name = String(v.name || '').trim();
      if (!name) {
        toast('请填写技能名称', 'warn');
        return false;
      }
      uploadSkill({ fileName: fileInfo.fileName, name, target: v.target, content: fileInfo.content });
      return false;
    },
  });
}

async function onSkillFilePicked(file) {
  if (!file) return;
  const fileName = file.name || '';
  if (!/\.(md|markdown)$/i.test(fileName)) {
    toast('仅支持 .md / .markdown 技能文件', 'warn');
    return;
  }
  if (!file.size) {
    toast('技能文件不能为空', 'warn');
    return;
  }
  if (file.size > 65536) {
    toast('技能文件不能超过 64KB', 'warn');
    return;
  }
  let content = '';
  try {
    content = await file.text();
  } catch {
    toast('读取技能文件失败，请重试', 'err');
    return;
  }
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
  if (!content.trim()) {
    toast('技能文件不能为空', 'warn');
    return;
  }
  const defaultName = fileName.replace(/\.(md|markdown)$/i, '').trim() || '未命名技能';
  openSkillUploadModal({ fileName, defaultName, content });
}

function initSkillsUi() {
  const ui = skillUi();
  if (!ui.uploadBtn || !ui.fileInput) return;
  ui.uploadBtn.addEventListener('click', () => ui.fileInput.click());
  ui.fileInput.addEventListener('change', () => {
    const file = ui.fileInput.files && ui.fileInput.files[0];
    ui.fileInput.value = '';
    if (file) onSkillFilePicked(file);
  });
}

function syncTopbarHeight() {
  const bar = document.querySelector('.topbar');
  if (!bar) return;
  const h = Math.ceil(bar.getBoundingClientRect().height || 0);
  if (h > 0) document.documentElement.style.setProperty('--topbar-h', `${h}px`);
}

function bindUi() {
  initAvatarImages();
  $$('.nav-item', el.nav).forEach((btn) =>
    btn.addEventListener('click', () => {
      if (btn.dataset.view === 'join') app.explicitHash = true;
      setView(btn.dataset.view);
    })
  );
  const rosterTabs = $('#rosterTabs');
  if (rosterTabs) {
    $$('[data-roster-tab]', rosterTabs).forEach((btn) =>
      btn.addEventListener('click', () => {
        if (btn.dataset.rosterTab !== app.rosterTab) setRosterTab(btn.dataset.rosterTab);
      })
    );
    rosterTabs.addEventListener('keydown', (ev) => handleRovingKeydown(ev, rosterTabs, '[data-roster-tab]'));
  }
  setupNavTabs();
  setupSegmented(el.taskFilter, '[data-f]');
  if (el.taskTabs) {
    $$('[data-task-tab]', el.taskTabs).forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = btn.dataset.taskTab === 'list' ? 'list' : 'flow';
        if (app.taskTab === next) return;
        app.taskTab = next;
        if (app.data) renderTasks(app.data);
      })
    );
    el.taskTabs.addEventListener('keydown', (ev) => handleRovingKeydown(ev, el.taskTabs, '[data-task-tab]'));
  }
  setupSegmented($('#skillFilter'), '[data-skill-f]');
  if (el.modes) setupSegmented(el.modes, 'button[data-mode]');
  initDialogTriggers();

  $$('.modes button', el.modes).forEach((btn) => {
    btn.tabIndex = btn.classList.contains('is-on') ? 0 : -1;
    btn.setAttribute('data-state', btn.classList.contains('is-on') ? 'on' : 'off');
    btn.addEventListener('click', () => {
      app.mode = btn.dataset.mode;
      $$('.modes button', el.modes).forEach((b) => {
        const on = b === btn;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.setAttribute('data-state', on ? 'on' : 'off');
        b.tabIndex = on ? 0 : -1;
      });
      updateComposerState();
      el.chatInput.placeholder =
        app.mode === 'directive'
          ? '给经理一个大方向：目标、边界、验收标准…'
          : '向团队发言（@成员 定向提醒），或切到「下达方向」给经理一个新目标…';
    });
  });

  el.chatSend.addEventListener('click', submitComposer);
  const composer = $('.composer');
  if (composer) {
    composer.onclick = (ev) => {
      const t = ev.target;
      if (!(t instanceof Element)) return;
      if (t.closest('button, input, textarea, select, a, label')) return;
      el.chatInput.focus();
    };
  }
  if (el.chatVoice) el.chatVoice.addEventListener('click', toggleVoice);
  if (el.replyCancel) el.replyCancel.addEventListener('click', clearReply);
  // #joinPage 会在接入页与「AI 成员 → 接入指令」分页间移动复用，事件委托挂在节点本身上
  const joinPage = $('#joinPage');
  if (joinPage) {
    joinPage.addEventListener('click', (ev) => {
      if (!(ev.target instanceof Element)) return;
      const helpBtn = ev.target.closest('[data-help-open]');
      if (helpBtn) {
        openHelpPop(helpBtn);
        return;
      }
      const copyBtn = ev.target.closest('[data-join-copy]');
      if (copyBtn) {
        onJoinCopyClick(copyBtn);
        return;
      }
    });
  }
  // 文本附件「预览」按钮（委托到 document，兼容聊天重绘与历史加载）
  document.addEventListener('click', (ev) => {
    const btn = ev.target instanceof Element ? ev.target.closest('[data-att-preview]') : null;
    if (!btn) return;
    ev.preventDefault();
    openTextPreview(btn.dataset.attPreview, btn.dataset.attName || '');
  });
  // 角色卡触屏/指针按下时的简短介绍浮层（hover/focus-within 由 CSS 处理）
  document.addEventListener('pointerdown', (ev) => {
    const card = ev.target instanceof Element ? ev.target.closest('.join-role-card') : null;
    $$('.join-role-card.is-intro-open').forEach((c) => {
      if (c !== card) c.classList.remove('is-intro-open');
    });
    if (card && ev.pointerType === 'touch') card.classList.add('is-intro-open');
  });
  el.chatInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      submitComposer();
    }
    if (ev.key === 'Escape' && voiceLive) stopVoice();
    if (ev.key === 'Escape' && app.replyTo) clearReply();
  });
  el.chatInput.addEventListener('input', () => {
    autoGrow();
    updateComposerState();
  });
  initUploadUi();
  initSkillsUi();
  updateComposerState();

  $('#btn-rules').addEventListener('click', openRules);
  $('#btn-save').addEventListener('click', openSaveDrawer);
  $('#btn-settings').addEventListener('click', openSettingsDrawer);
  const btnHelp = $('#btn-help');
  if (btnHelp) {
    btnHelp.setAttribute('aria-haspopup', 'dialog');
    btnHelp.setAttribute('aria-expanded', 'false');
    btnHelp.addEventListener('click', () => openHelpPop(btnHelp));
  }
  $('#drawerClose').addEventListener('click', closeDrawer);
  el.scrim.addEventListener('click', closeDrawer);

  // 顶部 Toast 位置跟随顶栏实际高度（不遮挡顶栏；视口/字号变化时同步）
  syncTopbarHeight();
  const topbar = $('.topbar');
  if (topbar && typeof ResizeObserver === 'function') {
    try { new ResizeObserver(syncTopbarHeight).observe(topbar); } catch {}
  }
  window.addEventListener('resize', syncTopbarHeight);

  el.noteSearch.addEventListener('input', (ev) => {
    app.noteFilter.q = ev.target.value;
    renderNotes(app.data);
  });

  el.directiveChip.addEventListener('click', () => {
    if (!app.data?.directive) return;
    openModal({
      title: '当前方向',
      fields: [{ name: 'text', label: '全文', type: 'textarea', rows: 6, value: app.data.directive.text }],
      submitText: '关闭',
      onSubmit: () => true,
      footnote: `下达人 ${app.data.directive.by?.name || '—'} · ${hhmmss(app.data.directive.at)}`,
    });
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (!el.modal.hidden) closeModal();
      else if (el.drawer.classList.contains('is-open')) closeDrawer();
      return;
    }
    if (ev.key === 'Tab') {
      if (!el.modal.hidden) trapTabFocus(ev, el.modalCard);
      else if (el.drawer.classList.contains('is-open')) trapTabFocus(ev, el.drawer);
    }
  });

  setInterval(() => {
    el.clock.textContent = hhmmss(Date.now());
    // 监听态依赖时间（60 秒无 wait 自动变“未监听”），名册页每秒刷新一次
    if (app.data && app.view === 'roster') renderRoster(app.data);
  }, 1000);
}

async function loadVersion() {
  try {
    const res = await fetch('/api/health');
    const data = await res.json();
    el.version.textContent = `v${data.version}`;
    el.version.title = `规则版本 ${data.rulesVersion}`;
  } catch {
    /* ignore */
  }
}

/* --------------------------------------------------------- 启动 */

applyFontSize(readStoredFontSize(), { persist: false });
bindUi();
{
  const initial = parseLocationHash();
  // 启动时 setView 会把默认页写进 #join；刷新后这个默认 hash 不算用户手动切页，
  // 否则首次态接入成功后无法自动进入指挥聊天。其余非 join 深链仍视为显式指定。
  app.explicitHash = !!initial.view && initial.view !== 'join';
  setView(initial.view || 'join', { tab: initial.tab || undefined });
}
loadJoinData();
autoGrow();
window.addEventListener('hashchange', () => {
  const parsed = parseLocationHash();
  if (parsed.view === 'join') {
    // 解锁常规态旧 #join 路由直接定位到「AI 成员 → 接入新 AI」分页；锁定时仍展示接入页
    if (!app.joinLocked) {
      setView('roster', { tab: 'join' });
      return;
    }
    app.explicitHash = true;
  }
  setView(parsed.view || (app.joinLocked ? 'join' : 'chat'), {
    tab: parsed.view === 'roster' ? (parsed.tab || 'members') : undefined,
  });
});
{
  const hint = $('#wsHint');
  if (hint) hint.textContent = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}
loadVersion();
connect();

// 深链：?drawer=rules|join|save；旧 ?drawer=join 兼容定位到接入指令分页，不再打开抽屉
{
  const d = new URLSearchParams(location.search).get('drawer');
  if (d === 'rules') openRules();
  else if (d === 'join') {
    // 旧 ?drawer=join 深链：锁定时展示接入页；解锁后在 welcome 到达时定位到「AI 成员 → 接入新 AI」
    app.explicitHash = true;
    app.pendingDeepJoin = true;
    setView('join');
  } else if (d === 'save') openSaveDrawer();
}
