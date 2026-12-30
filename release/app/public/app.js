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
  memory: { title: '重要记录', sub: '全员共享黑板，仅存内存' },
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
  sig: { roster: '', tasks: '', notes: '', noteTags: '', badges: '', directive: '' },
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
      resetChatView();
      renderAll();
      break;
    case 'state':
      if (msg.reset) resetChatView();
      app.data = msg.state;
      app.stateRev = msg.rev !== undefined ? msg.rev : null;
      renderAll();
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

function setView(view) {
  if (!VIEW_META[view]) view = 'chat';
  app.view = view;
  $$('.nav-item', el.nav).forEach((btn) => {
    const active = btn.dataset.view === view;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
  $$('.view').forEach((node) => node.classList.toggle('is-active', node.id === `view-${view}`));
  el.viewTitle.textContent = VIEW_META[view].title;
  el.viewSub.textContent = VIEW_META[view].sub;
  if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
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
  if (c.notes) app.data.notes = c.notes;
  if (msg.server) app.data.server = msg.server;
  if (msg.totalMessages !== undefined) app.data.totalMessages = msg.totalMessages;
  if (Array.isArray(c.messages) && c.messages.length) {
    if (!Array.isArray(app.data.messages)) app.data.messages = [];
    const have = new Set(app.data.messages.map((m) => m.id));
    for (const m of c.messages) {
      if (m && !have.has(m.id)) {
        app.data.messages.push(m);
        have.add(m.id);
      }
    }
  }
  renderAll();
}

/* --------------------------------------------------------- 全局渲染 */

function renderAll() {
  const data = app.data;
  if (!data) return;
  renderDirective(data.directive);
  renderRoster(data);
  renderTasks(data);
  renderNotes(data);
  renderBadges(data);
  renderChat(data);
  renderDecision(data);
}

function renderBadges(data) {
  const online = data.agents.filter((a) => a.online).length;
  const open = data.tasks.filter((t) => !['done', 'cancelled'].includes(t.status)).length;
  const total = data.totalMessages ?? data.messages.length;
  const sig = `${total}|${online}|${open}|${data.notes.length}`;
  if (sig === app.sig.badges) return;
  app.sig.badges = sig;
  $('#badge-chat').textContent = String(total);
  $('#badge-roster').textContent = String(online);
  $('#badge-tasks').textContent = String(open);
  $('#badge-memory').textContent = String(data.notes.length);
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
    return;
  }
  chip.classList.remove('is-empty');
  el.directiveText.textContent = directive.text;
  chip.title = `${directive.text}\n—— ${directive.by?.name || '队长'} · ${hhmmss(directive.at)}`;
}

/* --------------------------------------------------------- 聊天 */

// 同一个人连续发言（≤2 分钟）归为一组：后续消息不再重复头像/姓名/角色/时间
const CHAT_GROUP_GAP = 2 * 60 * 1000;

function isGroupContinuation(prev, msg) {
  if (!prev || !msg || !prev.from || !msg.from) return false;
  if (prev.kind === 'system' || msg.kind === 'system') return false;
  if (prev.kind === 'question' || msg.kind === 'question') return false;
  if ((prev.kind || 'chat') !== (msg.kind || 'chat')) return false;
  if (prev.from.id !== msg.from.id || prev.from.role !== msg.from.role) return false;
  const gap = Number(msg.ts) - Number(prev.ts);
  return gap >= 0 && gap <= CHAT_GROUP_GAP;
}

function messageNode(msg, cont = false) {
  const wrap = document.createElement('div');
  const isHuman = msg.from.role === 'human';

  if (msg.kind === 'system') {
    wrap.className = 'msg-system';
    wrap.textContent = msg.text;
    return wrap;
  }

  wrap.className = `msg ${isHuman ? 'msg-human' : 'msg-ai'}`;
  if (cont) wrap.classList.add('is-cont');
  if (msg.kind === 'directive') wrap.classList.add('msg-directive');
  if (msg.kind === 'question') wrap.classList.add('msg-question');

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.dataset.tone = isHuman ? 'human' : toneOf(msg.from);
  avatar.textContent = initials(msg.from.name);

  const main = document.createElement('div');
  main.className = 'msg-main';

  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  meta.innerHTML = `<b>${esc(msg.from.name)}</b>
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
    text.textContent = preview;
    quote.append(label, text);
    bubble.appendChild(quote);
  }
  const bodyText = String(msg.text || '');
  const textNode = document.createElement('div');
  textNode.className = 'bubble-text';
  textNode.textContent = bodyText;
  bubble.appendChild(textNode);
  // 超长消息（任务单、验收报告等）默认折叠 4 行，点击展开全文
  if (bodyText.length > 220 || bodyText.split('\n').length > 5) {
    bubble.classList.add('is-clamped');
    const toggle = document.createElement('button');
    toggle.className = 'msg-expand';
    toggle.type = 'button';
    toggle.textContent = '展开全文';
    toggle.addEventListener('click', () => {
      const clamped = bubble.classList.toggle('is-clamped');
      toggle.textContent = clamped ? '展开全文' : '收起';
    });
    bubble.appendChild(toggle);
  }

  if (msg.kind === 'question') {
    if (msg.options?.length) {
      const box = document.createElement('div');
      box.className = 'q-options';
      msg.options.forEach((opt) => {
        const btn = document.createElement('button');
        btn.textContent = opt;
        btn.disabled = !!msg.answer;
        btn.addEventListener('click', () => {
          send({ type: 'answer', questionId: msg.id, text: opt });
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
    const task = (app.data?.tasks || []).find((t) => t.id === msg.taskId);
    ref.textContent = `任务 #${msg.taskId}${task ? ' · ' + task.title : ''}`;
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
    scroll.appendChild(node);
    app.chatLastTs = msg.ts;
    added += 1;
  }

  updateLoadMore(data);
  if (data.messages.length) el.chatEmpty.style.display = 'none';
  else el.chatEmpty.style.display = '';

  if (added && nearBottom) {
    scroll.scrollTop = scroll.scrollHeight;
    requestAnimationFrame(() => {
      scroll.scrollTop = scroll.scrollHeight;
    });
    setTimeout(() => {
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
      .map((opt, i) => `<button class="soft-btn" data-decision="${i}" data-tone="accent">${esc(opt)}</button>`)
      .join('')}
    <button class="soft-btn" data-decision="free">答复…</button>`;

  $$('[data-decision]', el.decision).forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.decision;
      if (key === 'free') {
        el.chatInput.focus();
        el.chatInput.placeholder = `答复 ${pending.from.name}：${pending.text}`;
        return;
      }
      const opt = pending.options[Number(key)];
      send({ type: 'answer', questionId: pending.id, text: opt });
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
          <button class="soft-btn" data-act="ping" data-id="${a.id}">@ 提醒</button>
          <button class="soft-btn" data-act="kick" data-id="${a.id}" data-tone="danger">断开</button>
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

  el.taskFilter.innerHTML = TASK_FILTERS.map(
    (f) =>
      `<button type="button" data-f="${f.key}" class="${f.key === current.key ? 'is-on' : ''}" aria-pressed="${f.key === current.key ? 'true' : 'false'}">${f.label}<span class="n">${countOf(f)}</span></button>`
  ).join('');

  $$('[data-f]', el.taskFilter).forEach((btn) =>
    btn.addEventListener('click', () => {
      app.taskFilter = btn.dataset.f;
      renderTasks(app.data);
    })
  );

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
              all.length ? '这个状态下没有任务' : '还没有任务。经理接入后，由它派活；队长只负责方向、改派、终止与验收。'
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
}

function taskRow(task) {
  const acts = [];
  if (task.status === 'review') {
    acts.push(`<button class="soft-btn" data-tact="approve" data-task="${task.id}" data-tone="accent">通过</button>`);
    acts.push(`<button class="soft-btn" data-tact="reject" data-task="${task.id}" data-tone="danger">退回</button>`);
  } else if (task.status === 'cancelled') {
    acts.push(`<button class="soft-btn" data-tact="reopen" data-task="${task.id}" data-tone="accent">重开</button>`);
    acts.push(`<button class="soft-btn" data-tact="archive" data-task="${task.id}">归档</button>`);
  } else if (task.status !== 'done') {
    acts.push(`<button class="soft-btn" data-tact="assign" data-task="${task.id}">改派</button>`);
    acts.push(`<button class="soft-btn" data-tact="cancel" data-task="${task.id}" data-tone="danger">终止</button>`);
  }
  acts.push(`<button class="soft-btn" data-tact="detail" data-task="${task.id}">详情</button>`);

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
    el.noteList.innerHTML = `<div class="empty-box">${all.length ? '没有匹配的记录' : '共享黑板还是空的。记录由 AI 经理写入：它会在验收、拍板、踩坑后把结论留在这里，所有成员和队长都能读到。'}</div>`;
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
          <button class="soft-btn" data-note-pin="${n.id}">${n.pinned ? '取消置顶' : '置顶'}</button>
          <button class="soft-btn" data-note-del="${n.id}" data-tone="danger">删除</button>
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

function openModal({ title, fields, submitText = '确认', onSubmit, footnote }) {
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
    f.style.cssText = 'margin:0 0 10px;font-size:11px;color:var(--text-faint)';
    f.textContent = footnote;
    form.appendChild(f);
  }

  const foot = document.createElement('div');
  foot.className = 'modal-foot';
  foot.innerHTML = `<button type="button" class="soft-btn" data-close>取消</button>
    <button type="submit" class="primary sm">${esc(submitText)}</button>`;
  form.appendChild(foot);

  el.modalCard.innerHTML = '';
  el.modalCard.appendChild(form);
  el.modalCard.setAttribute('aria-labelledby', 'modalTitle');
  el.modal.hidden = false;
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
  el.modalCard.innerHTML = '';
  const back = modalOpener;
  modalOpener = null;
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
  el.drawer.classList.add('is-open');
  el.drawer.removeAttribute('inert');
  el.drawer.setAttribute('aria-hidden', 'false');
  el.scrim.hidden = false;
  const closeBtn = $('#drawerClose');
  if (closeBtn) closeBtn.focus({ preventScroll: true });
}

function closeDrawer() {
  const wasOpen = el.drawer.classList.contains('is-open');
  drawerKind = null;
  el.drawer.classList.remove('is-open');
  el.drawer.setAttribute('aria-hidden', 'true');
  el.drawer.setAttribute('inert', '');
  el.scrim.hidden = true;
  const back = drawerOpener;
  drawerOpener = null;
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

名字只是显示用，可以自己起（把 --name 改成 小王/小吕/小张 等）；即使两个 AI 起了同一个名字也不会冲突：服务端会给每人分配唯一 id（重名会自动加 -2/-3 后缀），接入器也各用各的槽位。`;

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
    <button class="soft-btn" id="joinCopy" data-tone="accent" style="margin-bottom:10px">复制全文</button>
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
    <div class="save-actions"><button class="primary sm" id="saveNow">立即保存</button></div>
    <h4>清空</h4>
    <p class="drawer-note" style="margin:0 0 10px">清空当前全部状态（方向、聊天、任务、记录、成员）并删除 <code>.vt-agent/state.json</code>；在线 AI 会被断开，无法撤销。</p>
    <div class="save-actions"><button class="soft-btn" id="clearAll" data-tone="danger">清空全部</button></div>
    <h4>服务器</h4>
    <p class="drawer-note" style="margin:0 0 10px">关闭浏览器页面不会停止服务器；需要停止时点下面按钮（会先保存当前状态）。下次双击 <code>.vt-agent/VirtualTeam.exe</code> 启动时会先检查热更新。</p>
    <div class="save-actions"><button class="soft-btn" id="stopServer" data-tone="danger">停止服务器</button></div>`;

  $('#saveNow').addEventListener('click', () => {
    send({ type: 'state.save' });
  });

  $('#clearAll').addEventListener('click', () => {
    if (!confirm('确定清空当前全部状态并删除保存数据吗？在线 AI 也会被断开，无法恢复。')) return;
    send({ type: 'state.clear' });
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
  el.chatInput.style.height = 'auto';
  el.chatInput.style.height = `${Math.min(el.chatInput.scrollHeight, 160)}px`;
}

function submitComposer() {
  if (voiceLive) stopVoice();
  const text = el.chatInput.value.trim();
  if (!text) return;

  const pending = app.pendingQuestion;
  if (pending) {
    send({ type: 'answer', questionId: pending.id, text });
  } else if (app.mode === 'directive') {
    send({ type: 'directive', text });
    toast('方向已下达', 'ok');
  } else {
    const payload = { type: 'chat', text };
    if (app.replyTo) payload.replyTo = app.replyTo.id;
    send(payload);
  }

  el.chatInput.value = '';
  el.chatInput.placeholder = '向团队发言（@成员 定向提醒），或切到「下达方向」给经理一个新目标…';
  clearReply();
  autoGrow();
}

function bindUi() {
  $$('.nav-item', el.nav).forEach((btn) => btn.addEventListener('click', () => setView(btn.dataset.view)));

  $$('.modes button', el.modes).forEach((btn) =>
    btn.addEventListener('click', () => {
      app.mode = btn.dataset.mode;
      $$('.modes button', el.modes).forEach((b) => {
        const on = b === btn;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      el.composerNote.textContent =
        app.mode === 'directive'
          ? '这条会作为「当前方向」置顶，并广播给所有人'
          : '未 @ 的普通发言只提醒经理；@成员 或 回复 会定向提醒对方';
      el.chatInput.placeholder =
        app.mode === 'directive'
          ? '给经理一个大方向：目标、边界、验收标准…'
          : '向团队发言（@成员 定向提醒），或切到「下达方向」给经理一个新目标…';
    })
  );

  el.chatSend.addEventListener('click', submitComposer);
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
  el.chatInput.addEventListener('input', autoGrow);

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
