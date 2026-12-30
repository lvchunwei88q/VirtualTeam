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
  taskFilter: $('#taskFilter'),
  taskTotal: $('#taskTotal'),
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
  blocked: '受阻',
  review: '待验收',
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
  view: 'chat',
  mode: 'chat', // chat | directive
  taskFilter: 'all',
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

function roleTag(from) {
  if (!from) return '';
  if (from.role === 'human') return '队长';
  if (from.role === 'system') return '系统';
  if (from.role === 'manager') return '经理';
  const agent = (app.data?.agents || []).find((a) => a.id === from.id);
  return agent ? `员工 · ${agent.duty}` : '员工';
}

function toast(text, tone = 'ok') {
  const node = document.createElement('div');
  node.className = 'toast';
  node.dataset.tone = tone;
  node.textContent = text;
  el.toasts.appendChild(node);
  setTimeout(() => {
    node.style.transition = 'opacity .25s ease';
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 260);
  }, 3200);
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
      app.data = msg.state;
      app.stateRev = msg.rev !== undefined ? msg.rev : null;
      app.skillsCache = null;
      resetChatView();
      renderAll();
      if (app.view === 'skills') refreshSkills();
      break;
    case 'state':
      if (msg.reset) resetChatView();
      app.data = msg.state;
      app.stateRev = msg.rev !== undefined ? msg.rev : null;
      app.skillsCache = null;
      renderAll();
      if (app.view === 'skills') refreshSkills();
      break;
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
  if (view === 'tasks') return el.taskList ? el.taskList.querySelector('.tbl-body') : null;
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
    (node) => !node.disabled && node.getAttribute('aria-disabled') !== 'true'
  );
  const target = rovingTarget(ev, items);
  if (!target) return;
  ev.preventDefault();
  target.focus();
  target.click();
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
  el.nav.addEventListener('keydown', (ev) => handleRovingKeydown(ev, el.nav, '.nav-item'));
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
  [['#btn-rules'], ['#btn-join'], ['#btn-save'], ['#btnJoinHint']].forEach(([sel]) => {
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

function setView(view) {
  if (!VIEW_META[view]) view = 'chat';
  if (app.view && app.view !== view) saveViewScroll(app.view);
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
  el.viewTitle.textContent = VIEW_META[view].title;
  el.viewSub.textContent = VIEW_META[view].sub;
  if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
  restoreViewScroll(view);
  if (view === 'chat') autoGrow();
  if (view === 'analytics') renderAnalytics(app.data);
  if (view === 'skills') refreshSkills();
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
  if (c.agents) app.data.agents = c.agents;
  if (c.tasks) app.data.tasks = c.tasks;
  if (Object.prototype.hasOwnProperty.call(c, 'analytics')) app.data.analytics = c.analytics;
  if (c.notes) app.data.notes = c.notes;
  if (Object.prototype.hasOwnProperty.call(c, 'skills')) {
    app.data.skills = Array.isArray(c.skills) ? c.skills : [];
    app.skillsCache = null;
  }
  if (msg.server) app.data.server = msg.server;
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
}

/* --------------------------------------------------------- 全局渲染 */

function renderAll() {
  const data = app.data;
  if (!data) return;
  renderDirective(data.directive);
  renderRoster(data);
  renderTasks(data);
  renderAnalytics(data);
  renderNotes(data);
  renderSkills(data);
  renderBadges(data);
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
const ATT_FILE_PATH_RE = /^\/api\/files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpe?g|gif|webp)$/i;
const ATT_LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]', '::1'];
const ATT_TAIL_PUNCT_RE = /[.,;:!?'"`。，、；：！？）】》」』”’…]+$/u;
const ATT_ICON_PATHS = {
  image: ['M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M8.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'm21 15-5-5L5 21'],
  archive: ['M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z', 'M5 10v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8', 'M10 14h4'],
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
  if (prefix === 'url') return 'link';
  if (ATT_IMG_EXT_RE.test(u.pathname)) return 'image';
  if (ATT_ZIP_EXT_RE.test(u.pathname)) return 'archive';
  return 'link';
}

function extractAttachments(text) {
  const out = [];
  if (!text) return out;
  const seen = new Set();
  for (const m of String(text).matchAll(ATT_URL_RE)) {
    if (out.length >= ATT_MAX_ITEMS) break;
    const rawStart = m.index;
    if (m[0].startsWith('/api/files/') && rawStart > 0 && /[A-Za-z0-9_./-]/.test(text[rawStart - 1])) continue;
    const raw = attTrimTail(m[0]);
    const u = attSafeUrl(raw);
    if (!u) continue;
    const before = text.slice(0, rawStart);
    const pm = before.match(/(?:^|\s)\[(img|zip|url)\][ \t]*$/i);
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
    } else {
      const tail = `${u.pathname === '/' ? '' : u.pathname}${u.search}`.slice(0, 80);
      out.push({ type, href, name: u.host, meta: tail || '打开网页' });
    }
  }
  return out;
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
  a.className = item.type === 'archive' ? 'att-file' : 'att-link';
  if (item.type === 'archive') a.setAttribute('download', item.name || '');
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
  return a;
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

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.dataset.tone = isHuman ? 'human' : toneOf(msg.from);
  avatar.textContent = initials(msg.from?.name);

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
  const textNode = document.createElement('div');
  textNode.className = 'bubble-text';
  textNode.id = `msg-body-${safeId}`;
  textNode.textContent = bodyText;
  bubble.appendChild(textNode);

  // 超长/多段/长路径消息默认折叠 4 行，点击展开全文；保留完整文本于 DOM（不丢信息）
  if (isLongChatText(bodyText)) {
    const lineCount = bodyText.split('\n').length;
    bubble.classList.add('is-long', 'is-clamped');
    wrap.classList.add('is-long');
    const fold = document.createElement('div');
    fold.className = 'msg-fold';
    const hint = document.createElement('span');
    hint.className = 'msg-fold-hint';
    hint.textContent = `长消息 · ${chatCount(bodyText.length)} 字 · ${chatCount(lineCount)} 行`;
    const toggle = document.createElement('button');
    toggle.className = 'msg-expand';
    toggle.type = 'button';
    toggle.textContent = '展开全文';
    toggle.title = '展开全文';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', textNode.id);
    toggle.setAttribute('aria-label', `展开全文，共 ${bodyText.length} 字`);
    toggle.addEventListener('click', () => {
      const clamped = bubble.classList.toggle('is-clamped');
      const expanded = !clamped;
      wrap.classList.toggle('is-expanded', expanded);
      toggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      toggle.setAttribute('aria-label', expanded ? '收起全文' : `展开全文，共 ${bodyText.length} 字`);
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
    el.rosterList.innerHTML = `<div class="empty-box">当前没有在线成员。AI 接入后才会出现在这里；接入方式见左下角「接入指令」。</div>`;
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
      return `<article class="agent" data-role="${a.role}">
        <div class="agent-top">
          <div class="avatar" data-tone="${agentTone(a)}" aria-hidden="true">${esc(initials(a.name))}</div>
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
  const sig = JSON.stringify([data.tasks, app.taskFilter]);
  if (sig === app.sig.tasks) return;
  app.sig.tasks = sig;

  const all = [...data.tasks].sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  const current = TASK_FILTERS.find((f) => f.key === app.taskFilter) || TASK_FILTERS[0];
  const rows = current.statuses ? all.filter((t) => current.statuses.includes(t.status)) : all;
  const countOf = (f) => (f.statuses ? all.filter((t) => f.statuses.includes(t.status)).length : all.length);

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

  el.taskTotal.textContent = `${rows.length} / ${all.length} 条`;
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

  $$('[data-tact]', el.taskList).forEach((btn) => {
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
  const emptyBtn = $('[data-empty-act="tasks-all"]', el.taskList);
  if (emptyBtn) {
    emptyBtn.onclick = () => {
      app.taskFilter = 'all';
      renderTasks(app.data);
    };
  }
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

  return `<div class="row" data-st="${task.status}" data-task="${task.id}">
    <div class="cell-status" data-st="${task.status}"><i></i>${TASK_STATUS_TEXT[task.status] || task.status}</div>
    <div class="tid">#${task.id.replace('task_', 'T')}</div>
    <div class="cell-main">
      <div class="t" title="${esc(task.title)}">${esc(task.title)}</div>
      ${task.desc ? `<div class="d" title="${esc(task.desc)}">${esc(task.desc)}</div>` : ''}
    </div>
    <div class="cell-assignee">${task.assigneeName ? esc(task.assigneeName) : '<span class="none">未指派</span>'}</div>
    <div class="cell-prio" data-p="${task.priority}">${PRIORITY_TEXT[task.priority] || task.priority}</div>
    <div class="cell-time">${since(task.updatedAt || task.createdAt)}</div>
    <div class="cell-act">${acts.join('')}</div>
  </div>`;
}

function highlightTask(taskId) {
  const node = el.taskList.querySelector(`[data-task="${taskId}"]`);
  if (!node) return;
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  node.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  node.classList.add('is-flash');
  setTimeout(() => node.classList.remove('is-flash'), 1600);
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

  // 4 个统计卡：沿用 .stat > b + span 结构
  statsHost.replaceChildren();
  const statDefs = [
    [totalTasks, '累计任务'],
    [doneTasks, '已完成'],
    [activeTasks, '进行中'],
    [completionRate, '完成率(%)'],
  ];
  for (const [value, label] of statDefs) {
    const card = document.createElement('div');
    card.className = 'stat';
    const b = document.createElement('b');
    b.textContent = String(value);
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

function openModal({ title, fields, submitText = '确认', onSubmit, footnote, danger = false }) {
  if (el.modal.hidden) modalOpener = document.activeElement;
  const form = document.createElement('form');
  form.innerHTML = `<h3 id="modalTitle">${esc(title)}</h3>`;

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
  foot.innerHTML = `<button type="button" class="soft-btn" data-close>取消</button>
    <button type="submit" class="primary sm${danger ? ' danger' : ''}">${esc(submitText)}</button>`;
  form.appendChild(foot);

  el.modalCard.innerHTML = '';
  el.modalCard.appendChild(form);
  el.modalCard.setAttribute('role', 'dialog');
  el.modalCard.setAttribute('aria-modal', 'true');
  el.modalCard.setAttribute('aria-labelledby', 'modalTitle');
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

  foot.querySelector('[data-close]').addEventListener('click', closeModal);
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

function openTaskDetail(taskId) {
  const task = app.data?.tasks.find((t) => t.id === taskId);
  if (!task) return;
  const log = task.log
    .map((l) => `${hhmmss(l.at)}  ${l.by.name}（${l.by.role}）  ${l.text}`)
    .join('\n');
  openModal({
    title: `任务 #${task.id.replace('task_', 'T')} · ${task.title}`,
    fields: [{ name: 'log', label: '时间线', type: 'textarea', rows: 12, value: log }],
    submitText: '关闭',
    onSubmit: () => true,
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

async function openJoin() {
  openDrawer('join', '接入指令');
  el.drawerBody.innerHTML = '<p style="color:var(--text-faint)">加载中…</p>';

  let caps = null;
  try {
    const res = await fetch('/api/tools');
    if (res.ok) caps = await res.json();
  } catch {
    /* ignore */
  }

  const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  const root = (caps && caps.workspace && caps.workspace.root) || '（由 welcome.workspace.root 下发）';

  const vtStart = (c) =>
    `node .vt-agent/vt.js start --role ${c.role} --name "${c.name}" --duty "${c.duty}" --caps "${(c.caps || []).join(',')}" --detach`;

  const cardText = (c) => `你是 VirtualTeam（虚拟团队指挥台）的「${c.label}」（${c.role === 'manager' ? 'AI 经理' : 'AI 员工'}）。请用官方接入器接入，并进入 wait 等待循环：只要队长没断开你，就永远不要结束回合。

项目根目录（工作目录）：${root}
端口每次启动可能不同：接入器会自动读取 .vt-agent/runtime.json 跟随本软件当前端口，不需要传 --url，断线重连也会自动切到新端口。
在项目根目录依次执行：
1) 启动接入器（后台常驻，自动重连、保存 token，事件在内存里排队）：
   ${vtStart(c)}
   启动成功后输出里有一行「你的槽位（唯一会话 ID）：xxx」。那个槽位是系统给这次会话分配的唯一 ID，记下它。
2) 立刻进入强制等待循环（死规矩，一直循环到返回 kicked；把 <槽位> 换成你的槽位）：
   node .vt-agent/vt.js wait --slot <槽位>

循环规则（同岗位可能有多位 AI、名字也可能重名，一切靠系统分配的身份和槽位区分，不靠名字）：
- 之后每条命令都必须带 --slot <槽位>：send 用 node .vt-agent/vt.js send --slot <槽位> '{"type":"...",...}'；wait 用 node .vt-agent/vt.js wait --slot <槽位>；state 用 node .vt-agent/vt.js state --slot <槽位>；
- wait 返回事件 → 处理 → 立刻再运行 node .vt-agent/vt.js wait --slot <槽位>；
- 返回 NO_EVENT → 立刻再运行 wait（仍带同一个 --slot <槽位>）；
- 第一次 wait 会返回 welcome（你的身份、服务端分配的唯一 id（如 agent_1）、rules 全文、tools、state 摘要）；状态用 node .vt-agent/vt.js state --slot <槽位>（默认已是摘要；--full 才全量，--section tasks,messages / --messages 20 / --since <seq> 可细查）；
- 禁止结束回合，禁止说“已待命/保持等待”后停下——空闲超过 60 秒不调用 wait 会显示「未监听」（正在执行任务时显示「执行中」，长 wait 期间自动续 listening）。
- 等待默认最多阻塞 280 秒（最长 300）：有事件立刻返回；返回 NO_EVENT 就立刻再 wait——空闲少唤醒最省 Token。不要用 --follow/--count 攒批（已废弃，传入也会收到事件立刻返回）。
- 消息减噪：找人/汇报给具体的人就 @名字 或带 to（如 "to":["agent_2"]），回复某条消息带 replyTo；不带 @/to/replyTo 的普通 chat 只提醒经理，不会吵醒所有员工。

名字只是显示用，可以自己起（把 --name 改成 小王/小吕/小张 等）；即使两个 AI 起了同一个名字也不会冲突：服务端会给每人分配唯一 id（重名会自动加 -2/-3 后缀），接入器也各用各的槽位。${c.rule ? `\n\n角色硬性要求：${c.rule}` : ''}`;

  const cards = (caps && caps.cards) || [];
  const cardsHtml = cards.length
    ? `<h4>角色卡片 <span class="caps-count">${cards.length} 张</span></h4>
       <p class="drawer-note">每个 AI 需要什么身份，就把对应那张卡复制给它：官方接入器 .vt-agent/vt.js 负责连接与 wait 长轮询，AI 必须一直 wait 不能自己结束回合。</p>
       <div class="card-grid">${cards
         .map(
           (c) => `<button class="role-card" type="button" data-card="${esc(c.key)}" title="点击复制「${esc(c.name)}」的接入指令">
             <div class="rc-top"><span class="rc-label">${esc(c.label)}</span><span class="rc-role">${esc(c.role)}</span></div>
             <b>${esc(c.name)}</b>
             <span class="rc-duty">${esc(c.duty)}</span>
             <span class="rc-desc">${esc(c.desc)}</span>
             <span class="rc-copy">复制接入指令</span>
           </button>`
         )
         .join('')}</div>`
    : '';

  const text = `你是 VirtualTeam（虚拟团队指挥台）的一名 AI 成员。请用官方接入器接入，并进入 wait 等待循环：只要队长没断开你，就永远不要结束回合。

项目根目录（工作目录）：${root}
端口每次启动可能不同：接入器会自动读取 .vt-agent/runtime.json 跟随本软件当前端口，不需要传 --url，断线重连也会自动切到新端口。
在项目根目录依次执行：
1) 启动接入器（后台常驻，自动重连、保存 token）：
   node .vt-agent/vt.js start --role worker --name "研发 VEGA" --duty "写代码 · 实现与自测" --caps "编码,自测" --detach
   启动成功后输出里有一行「你的槽位（唯一会话 ID）：xxx」。那个槽位是系统给这次会话分配的唯一 ID，记下它。
2) 立刻进入强制等待循环（死规矩，一直循环到返回 kicked；把 <槽位> 换成你的槽位）：
   node .vt-agent/vt.js wait --slot <槽位>

循环规则（同岗位可能有多位 AI、名字也可能重名，一切靠系统分配的身份和槽位区分，不靠名字）：
- 之后每条命令都必须带 --slot <槽位>：send 用 node .vt-agent/vt.js send --slot <槽位> '{"type":"...",...}'；wait 用 node .vt-agent/vt.js wait --slot <槽位>；state 用 node .vt-agent/vt.js state --slot <槽位>；
- wait 返回事件 → 处理 → 立刻再运行 node .vt-agent/vt.js wait --slot <槽位>；
- 返回 NO_EVENT → 立刻再运行 wait（仍带同一个 --slot <槽位>）；
- 第一次 wait 会返回 welcome（你的身份、服务端分配的唯一 id（如 agent_1）、rules 全文、tools、state 摘要）；状态用 node .vt-agent/vt.js state --slot <槽位>（默认已是摘要；--full 才全量，--section tasks,messages / --messages 20 / --since <seq> 可细查）；
- 禁止结束回合，禁止说“已待命/保持等待”后停下——空闲超过 60 秒不调用 wait 会显示「未监听」（正在执行任务时显示「执行中」，长 wait 期间自动续 listening）。
- 等待默认最多阻塞 280 秒（最长 300）：有事件立刻返回；返回 NO_EVENT 就立刻再 wait——空闲少唤醒最省 Token。不要用 --follow/--count 攒批（已废弃，传入也会收到事件立刻返回）。
- 消息减噪：找人/汇报给具体的人就 @名字 或带 to（如 "to":["agent_2"]），回复某条消息带 replyTo；不带 @/to/replyTo 的普通 chat 只提醒经理，不会吵醒所有员工。

名字只是显示用，可以自己取（如 小王、小吕、小张）；即使两个 AI 起了同一个名字也不会冲突：服务端会给每人分配唯一 id（重名自动加 -2 后缀），接入器也各用各的槽位。`;

  const toolList = caps
    ? `<h4>内置能力 <span class="caps-count">${caps.tools.length} 项</span></h4>
       <p class="drawer-note">这些由服务端随 welcome 自动下发给 AI，AI 也能随时发 <code>{"type":"tools.list"}</code> 重新查询——不需要复制给人。</p>
       <div class="tool-list">${caps.tools
         .map(
           (t) => `<div class="tool">
             <div class="tool-top"><code>${esc(t.name)}</code><span class="tool-perm">${esc(t.perm.join(' / '))}</span></div>
             <div class="tool-desc">${esc(t.summary)}</div>
           </div>`
         )
         .join('')}</div>`
    : '';

  el.drawerBody.innerHTML = `
    ${cardsHtml}
    <h4>通用接入指令</h4>
    <p class="drawer-note">不想用卡片时用这段：启动官方接入器 + 进入 wait 等待循环。规则、能力、项目根目录都内置在服务端，第一次 wait 就拿到。</p>
    <button type="button" class="soft-btn" id="joinCopy" data-tone="accent" style="margin-bottom:10px">复制全文</button>
    <pre>${esc(text)}</pre>
    <h4>本次运行</h4>
    <div class="kv-list">
      <div><span>WebSocket</span><code>${esc(wsUrl)}</code></div>
      <div><span>项目根目录</span><code>${esc(root)}</code></div>
    </div>
    ${toolList}
    <h4>系统自述（welcome.about）</h4>
    <pre>${esc(caps ? caps.about : '')}</pre>`;

  $$('[data-card]', el.drawerBody).forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = cards.find((c) => c.key === btn.dataset.card);
      if (!card) return;
      try {
        await navigator.clipboard.writeText(cardText(card));
        toast(`已复制「${card.name}」的接入指令，发给一个 AI 即可`, 'ok');
        btn.classList.add('is-copied');
        setTimeout(() => btn.classList.remove('is-copied'), 1200);
      } catch {
        toast('复制失败，请手动选中复制', 'warn');
      }
    });
  });

  $('#joinCopy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('接入指令已复制', 'ok');
    } catch {
      toast('复制失败，请手动选中复制', 'warn');
    }
  });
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

const COMPOSER_MAX = 4000;
const COMPOSER_WARN_AT = 3200;

function composerModeNote() {
  return app.mode === 'directive'
    ? '这条会作为「当前方向」置顶，并广播给所有人'
    : '未 @ 的普通发言只提醒经理；@成员 或 回复 会定向提醒对方';
}

function composerOutgoingLength() {
  const text = el.chatInput.value.trim();
  const readyImg = !!(upload.url && ATT_FILE_PATH_RE.test(upload.url));
  if (!readyImg) return text.length;
  const attach = `[img] ${upload.url}`;
  return (text ? text.length + 1 : 0) + attach.length;
}

function updateComposerState() {
  if (!el.chatInput || !el.chatSend) return;
  const hasText = !!el.chatInput.value.trim();
  const readyImg = !!(upload.url && ATT_FILE_PATH_RE.test(upload.url));
  const busy = !!upload.uploading;
  el.chatSend.disabled = busy || (!hasText && !readyImg);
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

/* --------------------------------------------------------- 图片上传（人→AI） */

const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
const UPLOAD_MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const UPLOAD_EXT_RE = /\.(?:png|jpe?g|gif|webp)$/i;
const upload = { seq: 0, uploading: false, url: '', objectUrl: '', file: null };

function uploadUi() {
  return {
    btn: $('#attachBtn'),
    input: $('#uploadInput'),
    bar: $('#uploadPreview'),
    img: $('#uploadPreviewImg'),
    name: $('#uploadPreviewName'),
    state: $('#uploadState'),
    remove: $('#uploadRemove'),
  };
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
  upload.seq += 1;
  upload.uploading = false;
  upload.url = '';
  upload.file = null;
  if (upload.objectUrl) {
    try {
      URL.revokeObjectURL(upload.objectUrl);
    } catch {}
    upload.objectUrl = '';
  }
  const ui = uploadUi();
  if (ui.btn) {
    ui.btn.classList.remove('has-file', 'is-busy');
    ui.btn.removeAttribute('aria-busy');
  }
  if (ui.bar) {
    ui.bar.hidden = true;
    delete ui.bar.dataset.state;
    ui.bar.classList.remove('is-busy', 'is-err');
    ui.bar.removeAttribute('aria-busy');
  }
  if (ui.img) ui.img.removeAttribute('src');
  if (ui.name) ui.name.textContent = '';
  if (ui.state) {
    ui.state.textContent = '';
    delete ui.state.dataset.state;
    delete ui.state.dataset.tone;
  }
  if (ui.input) ui.input.value = '';
  updateComposerState();
  uploadKeepBottom(stick);
}

function uploadValidate(file) {
  if (!file) return '没有选择图片';
  const mime = String(file.type || '').toLowerCase();
  if (!UPLOAD_MIME.includes(mime) && !(!mime && UPLOAD_EXT_RE.test(file.name || ''))) return '仅支持 PNG / JPEG / GIF / WebP 图片';
  if (file.size > UPLOAD_MAX_BYTES) return '图片不能超过 5MB';
  if (!file.size) return '图片内容为空';
  return '';
}

async function uploadStart(file) {
  const bad = uploadValidate(file);
  if (bad) {
    toast(bad, 'warn');
    return;
  }
  uploadReset();
  const stick = chatAtBottom();
  const seq = upload.seq;
  const ui = uploadUi();
  upload.file = file;
  upload.uploading = true;
  try {
    upload.objectUrl = URL.createObjectURL(file);
  } catch {
    upload.objectUrl = '';
  }
  if (ui.bar) {
    ui.bar.hidden = false;
    ui.bar.dataset.state = 'busy';
    ui.bar.classList.add('is-busy');
    ui.bar.classList.remove('is-err');
    ui.bar.setAttribute('aria-busy', 'true');
  }
  if (ui.btn) {
    ui.btn.classList.add('has-file', 'is-busy');
    ui.btn.setAttribute('aria-busy', 'true');
  }
  updateComposerState();
  uploadKeepBottom(stick);
  if (ui.img) ui.img.src = upload.objectUrl || '';
  if (ui.name) ui.name.textContent = file.name || '待发送图片';
  if (ui.state) {
    ui.state.textContent = '上传中…';
    ui.state.dataset.state = 'uploading';
    ui.state.dataset.tone = 'busy';
  }
  try {
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (seq !== upload.seq) return;
    if (!res.ok || !data || !data.ok || typeof data.url !== 'string' || !ATT_FILE_PATH_RE.test(data.url)) {
      toast((data && data.message) || '图片上传失败', 'err');
      uploadReset();
      return;
    }
    upload.uploading = false;
    upload.url = data.url;
    if (ui.bar) {
      ui.bar.dataset.state = 'ok';
      ui.bar.classList.remove('is-busy', 'is-err');
      ui.bar.removeAttribute('aria-busy');
    }
    if (ui.btn) {
      ui.btn.classList.remove('is-busy');
      ui.btn.removeAttribute('aria-busy');
      ui.btn.classList.add('has-file');
    }
    if (ui.state) {
      ui.state.textContent = '已就绪';
      ui.state.dataset.state = 'ready';
      ui.state.dataset.tone = 'ok';
    }
    updateComposerState();
  } catch {
    if (seq !== upload.seq) return;
    toast('图片上传失败，请重试', 'err');
    uploadReset();
  }
}

function uploadFileFromPaste(ev) {
  const cd = ev.clipboardData;
  if (!cd) return null;
  const items = cd.items ? Array.from(cd.items) : [];
  for (const item of items) {
    if (item.kind === 'file' && /^image\//i.test(item.type || '')) {
      const f = item.getAsFile();
      if (f) return f;
    }
  }
  const files = cd.files ? Array.from(cd.files) : [];
  return files.find((f) => /^image\//i.test(f.type || '')) || null;
}

function initUploadUi() {
  const ui = uploadUi();
  if (!ui.btn || !ui.input) return;
  ui.btn.addEventListener('click', () => ui.input.click());
  ui.input.addEventListener('change', () => {
    const file = ui.input.files && ui.input.files[0];
    ui.input.value = '';
    if (file) uploadStart(file);
  });
  if (ui.remove) ui.remove.addEventListener('click', () => uploadReset());
  el.chatInput.addEventListener('paste', (ev) => {
    const file = uploadFileFromPaste(ev);
    if (!file) return;
    ev.preventDefault();
    uploadStart(file);
  });
}

function submitComposer() {
  if (voiceLive) stopVoice();
  if (upload.uploading) {
    toast('图片上传中，请稍候', 'warn');
    return;
  }
  const text = el.chatInput.value.trim();
  const attachLine = upload.url && ATT_FILE_PATH_RE.test(upload.url) ? `[img] ${upload.url}` : '';
  if (!text && !attachLine) return;
  const outgoing = attachLine ? (text ? `${text}\n${attachLine}` : attachLine) : text;
  if (outgoing.length > 4000) {
    toast('消息过长（含图片链接不能超过 4000 字）', 'warn');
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
  if (upload.url) uploadReset();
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

function bindUi() {
  $$('.nav-item', el.nav).forEach((btn) => btn.addEventListener('click', () => setView(btn.dataset.view)));
  setupNavTabs();
  setupSegmented(el.taskFilter, '[data-f]');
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
  el.chatVoice.addEventListener('click', toggleVoice);
  if (el.replyCancel) el.replyCancel.addEventListener('click', clearReply);
  $('#btnJoinHint').addEventListener('click', openJoin);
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
  $('#btn-join').addEventListener('click', openJoin);
  $('#btn-save').addEventListener('click', openSaveDrawer);
  $('#drawerClose').addEventListener('click', closeDrawer);
  el.scrim.addEventListener('click', closeDrawer);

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

bindUi();
setView(location.hash.slice(1) || 'chat');
autoGrow();
window.addEventListener('hashchange', () => setView(location.hash.slice(1)));
{
  const hint = $('#wsHint');
  if (hint) hint.textContent = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}
loadVersion();
connect();

// 深链：?drawer=rules|join|save 直接打开对应抽屉
{
  const d = new URLSearchParams(location.search).get('drawer');
  if (d === 'rules') openRules();
  else if (d === 'join') openJoin();
  else if (d === 'save') openSaveDrawer();
}
