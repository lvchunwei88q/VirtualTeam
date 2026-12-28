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
  composerNote: $('#composerNote'),
  modes: $('#modes'),
  decision: $('#decision'),
  rosterList: $('#rosterList'),
  rosterStats: $('#rosterStats'),
  kanban: $('#kanban'),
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
  roster: { title: 'AI 成员', sub: '连接即登记，断线保留名册' },
  tasks: { title: '任务流水', sub: '派活 → 确认 → 回报 → 验收' },
  memory: { title: '重要记录', sub: '全员共享黑板，仅存内存' },
};

const STATUS_TEXT = {
  idle: '待命',
  working: '执行中',
  blocked: '受阻',
  offline: '离线',
};

const PRIORITY_TEXT = { low: '低', normal: '中', high: '高' };

const COLUMNS = [
  { key: 'backlog', title: '待派', statuses: ['backlog'] },
  { key: 'in_progress', title: '进行中', statuses: ['assigned', 'in_progress'] },
  { key: 'blocked', title: '受阻', statuses: ['blocked'] },
  { key: 'review', title: '待验收', statuses: ['review'] },
  { key: 'done', title: '已完成', statuses: ['done', 'cancelled'] },
];

const app = {
  ws: null,
  connected: false,
  me: null,
  data: null,
  view: 'chat',
  mode: 'chat', // chat | directive
  msgNodes: new Map(),
  renderedQuestionAnswer: new Map(),
  pendingQuestion: null,
  noteFilter: { q: '', tag: null },
  rulesCache: null,
  sig: { roster: '', kanban: '', notes: '', badges: '', directive: '' },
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

function since(ts) {
  if (!ts) return '—';
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 8000) return '刚刚';
  if (diff < 60000) return `${Math.floor(diff / 1000)}s 前`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m 前`;
  return `${Math.floor(diff / 3600000)}h 前`;
}

function initials(name) {
  const latin = String(name || '').match(/[A-Za-z]{2,}/);
  if (latin) return latin[0].slice(0, 2).toUpperCase();
  return String(name || '?').slice(0, 1);
}

function toneOf(from) {
  if (!from) return 'worker';
  if (from.role === 'manager') return 'manager';
  if (from.role === 'human') return 'human';
  const agent = (app.data?.agents || []).find((a) => a.id === from.id);
  if (agent && /测|test|qa/i.test(agent.duty + agent.caps.join(' '))) return 'test';
  return 'worker';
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
      renderAll();
      break;
    case 'state':
      app.data = msg.state;
      renderAll();
      break;
    case 'error':
      toast(msg.message || '操作被拒绝', 'err');
      break;
    case 'snapshot.saved':
      toast(`已存档：${msg.snapshot.label}`, 'ok');
      if (isDrawerOpen('snapshots')) openSnapshots();
      break;
    case 'snapshot.loaded':
      toast(`已载入存档：${msg.snapshot.label}`, 'ok');
      closeDrawer();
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
  $$('.nav-item', el.nav).forEach((btn) => btn.classList.toggle('is-active', btn.dataset.view === view));
  $$('.view').forEach((node) => node.classList.toggle('is-active', node.id === `view-${view}`));
  el.viewTitle.textContent = VIEW_META[view].title;
  el.viewSub.textContent = VIEW_META[view].sub;
  if (location.hash !== `#${view}`) history.replaceState(null, '', `#${view}`);
}

/* --------------------------------------------------------- 全局渲染 */

function renderAll() {
  const data = app.data;
  if (!data) return;
  renderDirective(data.directive);
  renderRoster(data);
  renderKanban(data);
  renderNotes(data);
  renderBadges(data);
  renderChat(data);
  renderDecision(data);
}

function renderBadges(data) {
  const online = data.agents.filter((a) => a.online).length;
  const open = data.tasks.filter((t) => !['done', 'cancelled'].includes(t.status)).length;
  const sig = `${data.messages.length}|${online}|${open}|${data.notes.length}`;
  if (sig === app.sig.badges) return;
  app.sig.badges = sig;
  $('#badge-chat').textContent = String(data.messages.length);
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

function messageNode(msg) {
  const wrap = document.createElement('div');
  const isHuman = msg.from.role === 'human';

  if (msg.kind === 'system') {
    wrap.className = 'msg-system';
    wrap.textContent = msg.text;
    return wrap;
  }

  wrap.className = `msg ${isHuman ? 'msg-human' : 'msg-ai'}`;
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
  meta.innerHTML = `${isHuman ? '' : `<b>${esc(msg.from.name)}</b>`}
    <span class="tag">${esc(roleTag(msg.from))}</span>
    <time>${hhmmss(msg.ts)}</time>
    ${isHuman ? `<b>${esc(msg.from.name)}</b>` : ''}`;

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = msg.text;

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

  main.appendChild(meta);
  main.appendChild(bubble);
  wrap.appendChild(avatar);
  wrap.appendChild(main);
  return wrap;
}

function renderChat(data) {
  const scroll = el.chatScroll;
  const nearBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
  let added = 0;

  for (const msg of data.messages) {
    const existing = app.msgNodes.get(msg.id);
    if (existing) {
      const answered = app.renderedQuestionAnswer.get(msg.id);
      const current = msg.answer ? msg.answer.text : null;
      if (msg.kind === 'question' && answered !== current) {
        const fresh = messageNode(msg);
        existing.replaceWith(fresh);
        app.msgNodes.set(msg.id, fresh);
        app.renderedQuestionAnswer.set(msg.id, current);
      }
      continue;
    }
    const node = messageNode(msg);
    app.msgNodes.set(msg.id, node);
    if (msg.kind === 'question') app.renderedQuestionAnswer.set(msg.id, msg.answer ? msg.answer.text : null);
    scroll.appendChild(node);
    added += 1;
  }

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

function renderRoster(data) {
  const sig = JSON.stringify([data.agents, data.tasks.map((t) => [t.id, t.status, t.title])]);
  if (sig === app.sig.roster) return;
  app.sig.roster = sig;

  const agents = data.agents;
  const online = agents.filter((a) => a.online).length;
  const working = agents.filter((a) => a.status === 'working').length;
  const blocked = agents.filter((a) => a.status === 'blocked').length;

  el.rosterStats.innerHTML = `
    <div class="stat"><b>${online}</b><span>在线</span></div>
    <div class="stat"><b>${working}</b><span>执行中</span></div>
    <div class="stat"><b>${blocked}</b><span>受阻</span></div>`;

  if (!agents.length) {
    el.rosterList.innerHTML = `<div class="empty-box">还没有 AI 接入。启动 <code>npm run demo</code> 可拉起演示团队，或让真实 AI 按 PROTOCOL.md 接入。</div>`;
    return;
  }

  const order = { manager: 0, worker: 1 };
  const sorted = [...agents].sort((a, b) => order[a.role] - order[b.role] || Number(b.online) - Number(a.online));

  el.rosterList.innerHTML = sorted
    .map((a) => {
      const task = data.tasks.find((t) => t.id === a.taskId);
      return `<article class="agent" data-role="${a.role}" data-offline="${a.online ? 0 : 1}">
        <div class="agent-top">
          <div class="avatar" data-tone="${a.role === 'manager' ? 'manager' : /测|test|qa/i.test(a.duty) ? 'test' : 'worker'}">${esc(initials(a.name))}</div>
          <div class="who">
            <b>${esc(a.name)}</b>
            <span class="role">${a.role === 'manager' ? 'AI 经理 · 统筹调度' : 'AI 员工'}${a.archived ? ' · 存档索引' : ''}</span>
          </div>
          <i class="dot" data-s="${a.status}"></i>
        </div>
        <p class="agent-duty">${esc(a.duty)}</p>
        <div class="agent-meta">
          <div class="row"><span class="k">状态</span><span class="v">${STATUS_TEXT[a.status] || a.status}${a.detail ? ' · ' + esc(a.detail) : ''}</span></div>
          <div class="row"><span class="k">当前</span><span class="v">${task ? `<em>${esc(task.title)}</em>` : '无任务'}</span></div>
          <div class="row"><span class="k">心跳</span><span class="v">${a.lastSeen ? since(a.lastSeen) : '—'}</span></div>
          <div class="row"><span class="k">完成</span><span class="v">${a.doneCount} 项</span></div>
        </div>
        ${a.caps?.length ? `<div class="caps">${a.caps.map((c) => `<span class="cap">${esc(c)}</span>`).join('')}</div>` : ''}
        <div class="agent-foot">
          <button class="soft-btn" data-act="task" data-id="${a.id}" data-tone="accent" ${a.role !== 'worker' || a.archived ? 'disabled' : ''}>派任务</button>
          <button class="soft-btn" data-act="ping" data-id="${a.id}">@ 提醒</button>
        </div>
      </article>`;
    })
    .join('');

  $$('[data-act]', el.rosterList).forEach((btn) => {
    btn.addEventListener('click', () => {
      const agent = data.agents.find((a) => a.id === btn.dataset.id);
      if (!agent) return;
      if (btn.dataset.act === 'task') openTaskModal(agent.id);
      if (btn.dataset.act === 'ping') {
        setView('chat');
        el.chatInput.value = `@${agent.name} `;
        el.chatInput.focus();
        autoGrow();
      }
    });
  });
}

/* --------------------------------------------------------- 看板 */

function renderKanban(data) {
  const sig = JSON.stringify(data.tasks);
  if (sig === app.sig.kanban) return;
  app.sig.kanban = sig;

  el.kanban.innerHTML = COLUMNS.map((col) => {
    const tasks = data.tasks.filter((t) => col.statuses.includes(t.status));
    return `<div class="col" data-col="${col.key}">
      <div class="col-head"><h4>${col.title}</h4><span class="count">${tasks.length}</span></div>
      <div class="col-body">
        ${tasks.length ? tasks.map((t) => taskCard(t, data)).join('') : '<div class="task-id" style="padding:6px 2px">空</div>'}
      </div>
    </div>`;
  }).join('');

  $$('[data-tact]', el.kanban).forEach((btn) => {
    btn.addEventListener('click', () => {
      const task = data.tasks.find((t) => t.id === btn.dataset.task);
      if (!task) return;
      const act = btn.dataset.tact;
      if (act === 'assign') openAssignModal(task.id);
      if (act === 'approve') send({ type: 'task.review', taskId: task.id, decision: 'approve' });
      if (act === 'reject') openRejectModal(task.id);
      if (act === 'cancel') send({ type: 'task.cancel', taskId: task.id });
      if (act === 'detail') openTaskDetail(task.id);
    });
  });
}

function taskCard(task, data) {
  const actions = [];
  if (['backlog', 'assigned', 'blocked'].includes(task.status)) actions.push(`<button class="soft-btn" data-tact="assign" data-task="${task.id}">改派</button>`);
  if (['assigned', 'in_progress', 'blocked'].includes(task.status)) actions.push(`<button class="soft-btn" data-tact="cancel" data-task="${task.id}" data-tone="danger">终止</button>`);
  if (task.status === 'review') {
    actions.push(`<button class="soft-btn" data-tact="approve" data-task="${task.id}" data-tone="accent">通过</button>`);
    actions.push(`<button class="soft-btn" data-tact="reject" data-task="${task.id}" data-tone="danger">退回</button>`);
  }
  actions.push(`<button class="soft-btn" data-tact="detail" data-task="${task.id}">详情</button>`);

  return `<article class="task" data-priority="${task.priority}" data-task="${task.id}">
    <div class="task-title">${esc(task.title)}</div>
    ${task.desc ? `<div class="task-desc">${esc(task.desc)}</div>` : ''}
    <div class="task-meta">
      <span class="task-id">#${task.id.replace('task_', 'T')}</span>
      <span>${esc(task.assigneeName || '待指派')}</span>
      <span>· ${PRIORITY_TEXT[task.priority] || task.priority}</span>
      ${task.status === 'cancelled' ? '<span>· 已终止</span>' : ''}
    </div>
    <div class="task-actions">${actions.join('')}</div>
  </article>`;
}

function highlightTask(taskId) {
  const node = el.kanban.querySelector(`[data-task="${taskId}"]`);
  if (!node) return;
  node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  node.style.transition = 'box-shadow .3s ease';
  node.style.boxShadow = '0 0 0 1px rgba(47,227,194,.6), 0 0 22px rgba(47,227,194,.25)';
  setTimeout(() => {
    node.style.boxShadow = '';
  }, 1600);
}

/* --------------------------------------------------------- 记录 */

function renderNotes(data) {
  const { q, tag } = app.noteFilter;
  const all = data.notes;
  const sig = JSON.stringify([all, q, tag]);
  if (sig === app.sig.notes) return;
  app.sig.notes = sig;

  const tags = [...new Set(all.flatMap((n) => n.tags || []))].sort();

  el.tagBar.innerHTML = tags.length
    ? tags
        .map((t) => `<button class="tag-btn ${tag === t ? 'is-on' : ''}" data-tag="${esc(t)}">#${esc(t)}</button>`)
        .join('')
    : '<span class="task-id">暂无标签</span>';

  $$('[data-tag]', el.tagBar).forEach((btn) => {
    btn.addEventListener('click', () => {
      app.noteFilter.tag = app.noteFilter.tag === btn.dataset.tag ? null : btn.dataset.tag;
      renderNotes(app.data);
    });
  });

  const keyword = q.trim().toLowerCase();
  const filtered = all
    .filter((n) => (tag ? (n.tags || []).includes(tag) : true))
    .filter((n) => (keyword ? (n.title + n.body + (n.tags || []).join(' ')).toLowerCase().includes(keyword) : true))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt);

  if (!filtered.length) {
    el.noteList.innerHTML = `<div class="empty-box">${all.length ? '没有匹配的记录' : '共享黑板还是空的。任何成员都可以写入结论、约定和坑位记录。'}</div>`;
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

function openModal({ title, fields, submitText = '确认', onSubmit, footnote }) {
  const form = document.createElement('form');
  form.innerHTML = `<h3>${esc(title)}</h3>`;

  for (const field of fields) {
    const wrap = document.createElement('div');
    wrap.className = 'field';
    const label = document.createElement('label');
    label.textContent = field.label;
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
    input.name = field.name;
    input.value = field.value ?? '';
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
  el.modal.hidden = false;
  const first = form.querySelector('input, textarea, select');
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
  el.modal.hidden = true;
  el.modalCard.innerHTML = '';
}

el.modal.addEventListener('click', (ev) => {
  if (ev.target === el.modal) closeModal();
});

function openTaskModal(assigneeId) {
  const workers = (app.data?.agents || []).filter((a) => a.role === 'worker' && !a.archived);
  if (!workers.length) {
    toast('还没有可指派的员工在线', 'warn');
    return;
  }
  openModal({
    title: '新建任务',
    fields: [
      { name: 'title', label: '任务标题', placeholder: '例如：实现战术地图的图层切换' },
      { name: 'desc', label: '任务描述', type: 'textarea', rows: 3, placeholder: '验收标准、边界、参考文件…' },
      {
        name: 'assigneeId',
        label: '指派给',
        type: 'select',
        value: assigneeId || workers[0].id,
        options: workers.map((w) => ({ value: w.id, label: `${w.name} · ${w.duty}` })),
      },
      {
        name: 'priority',
        label: '优先级',
        type: 'select',
        value: 'normal',
        options: [
          { value: 'low', label: '低' },
          { value: 'normal', label: '中' },
          { value: 'high', label: '高' },
        ],
      },
    ],
    submitText: '下发',
    onSubmit: (v) => {
      if (!v.title.trim()) {
        toast('标题不能为空', 'warn');
        return false;
      }
      send({ type: 'task.create', title: v.title, desc: v.desc, assigneeId: v.assigneeId, priority: v.priority });
      return true;
    },
  });
}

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

function openNoteModal() {
  openModal({
    title: '写入共享记录',
    fields: [
      { name: 'title', label: '标题', placeholder: '一句话说清这条记录是什么' },
      { name: 'body', label: '正文', type: 'textarea', rows: 5, placeholder: '结论、约定、坑位、接口变更…' },
      { name: 'tags', label: '标签（逗号分隔）', placeholder: '协议, 前端' },
    ],
    submitText: '写入',
    onSubmit: (v) => {
      if (!v.title.trim()) {
        toast('标题不能为空', 'warn');
        return false;
      }
      const tags = v.tags
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      send({ type: 'note.add', title: v.title, body: v.body, tags });
      return true;
    },
  });
}

/* --------------------------------------------------------- 抽屉 */

let drawerKind = null;

function isDrawerOpen(kind) {
  return el.drawer.classList.contains('is-open') && drawerKind === kind;
}

function openDrawer(kind, title) {
  drawerKind = kind;
  el.drawerTitle.textContent = title;
  el.drawer.classList.add('is-open');
  el.drawer.setAttribute('aria-hidden', 'false');
  el.scrim.hidden = false;
}

function closeDrawer() {
  drawerKind = null;
  el.drawer.classList.remove('is-open');
  el.drawer.setAttribute('aria-hidden', 'true');
  el.scrim.hidden = true;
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
  let rules = app.rulesCache?.text || '';
  if (!rules) {
    try {
      const res = await fetch('/api/rules');
      const data = await res.json();
      app.rulesCache = data;
      rules = data.text;
    } catch {
      /* ignore */
    }
  }
  const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  const text = `你现在是这个虚拟团队中的一名 AI 成员。请主动用 WebSocket 连接到 ${wsUrl}，然后按下面的规则工作，直到人类或经理给你新指令。

== 连接方式 ==
1. 建立 WebSocket 连接：${wsUrl}
2. 8 秒内发送 hello（示例，按你的职位改名）：
{"type":"hello","role":"worker","name":"研发 VEGA","duty":"写代码 · 实现与自测","caps":["Node","WebSocket"]}
   —— 经理用 "role":"manager"（全局只能有一个在线经理），员工用 "role":"worker"。
3. 服务端会返回 welcome，里面 state 是完整状态、rules 是硬性规则、you.token 用于断线重连。
4. 之后服务端每次状态变更都会推 {"type":"state","state":{...}}，客户端按 id 增量渲染。
5. 保持连接：每 15 秒内至少一次 pong 或发 {"type":"heartbeat"}。

== 你与团队的协作方式 ==
- 收到指派给你的任务（state.tasks 里 assigneeId 是你、status=assigned），先发 {"type":"task.ack","taskId":"task_1"}，再开始干活。
- 开始/进展/受阻/完成都要回报：
  {"type":"task.report","taskId":"task_1","status":"in_progress","note":"..."}
  {"type":"task.report","taskId":"task_1","status":"blocked","note":"卡在哪"}
  {"type":"task.report","taskId":"task_1","status":"review","note":"做了什么、验证了什么"}
  完成必须交 review，由经理验收，不要自己宣布 done。
- 发言：{"type":"chat","text":"..."}
- 结论写共享记录：{"type":"note.add","title":"...","body":"...","tags":["..."]}
- 不确定就问：经理用 {"type":"question","text":"...","options":["A","B"]}，员工在 chat 里说明受阻。

== 服务端硬性规则（必须遵守） ==
${rules}

== 完整协议 ==
见仓库 PROTOCOL.md；错误码在服务端返回的 {"type":"error","code":...} 里。`;

  el.drawerBody.innerHTML = `
    <h4>把这段交给 AI，让它自己连上来</h4>
    <p style="color:var(--text-faint);margin:0 0 10px">包含连接地址、握手示例、协作动作与硬性规则，可直接复制粘贴给任意能执行代码的 AI。</p>
    <button class="soft-btn" id="joinCopy" data-tone="accent" style="margin-bottom:10px">复制全文</button>
    <pre style="max-height:60vh">${esc(text)}</pre>`;

  $('#joinCopy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('接入指令已复制', 'ok');
    } catch {
      toast('复制失败，请手动选中复制', 'warn');
    }
  });
}

async function openSnapshots() {
  openDrawer('snapshots', '存档');
  el.drawerBody.innerHTML = '<p style="color:var(--text-faint)">加载中…</p>';

  let snapshots = [];
  try {
    const res = await fetch('/api/snapshots');
    const data = await res.json();
    snapshots = data.snapshots || [];
  } catch {
    el.drawerBody.innerHTML = '<p>存档列表加载失败</p>';
    return;
  }

  const list = snapshots.length
    ? snapshots
        .map(
          (s) => `<div class="snap">
        <b>${esc(s.label)}</b>
        <div class="snap-meta">${new Date(s.createdAt).toLocaleString('zh-CN')} · ${s.noteCount} 条记录 · ${s.agentCount} 位成员</div>
        ${s.directive ? `<div class="snap-meta">方向：${esc(s.directive)}</div>` : ''}
        <div class="snap-actions">
          <button class="soft-btn" data-snap-load="${s.id}" data-tone="accent">载入</button>
          <button class="soft-btn" data-snap-del="${s.id}" data-tone="danger">删除</button>
        </div>
      </div>`
        )
        .join('')
    : '<div class="empty-box">还没有存档。存档只记录重要记录与成员索引，不含 AI 本体。</div>';

  el.drawerBody.innerHTML = `
    <h4>生成新存档</h4>
    <div class="field">
      <label>存档名称</label>
      <input id="snapLabel" placeholder="例如：M1 协议定稿" />
    </div>
    <button class="primary sm" id="snapSave">立即存档</button>
    <p style="font-size:11px;color:var(--text-faint);margin:10px 0 0">存档写入 <code>data/snapshots/</code>，包含当前方向、全部重要记录、成员索引（姓名/职责/能力标签）。</p>
    <h4>已有存档</h4>
    <div class="snap-list">${list}</div>`;

  $('#snapSave').addEventListener('click', () => {
    const label = $('#snapLabel').value.trim();
    send({ type: 'snapshot.save', label });
  });

  $$('[data-snap-load]', el.drawerBody).forEach((btn) =>
    btn.addEventListener('click', () => {
      send({ type: 'snapshot.load', snapshotId: btn.dataset.snapLoad });
    })
  );

  $$('[data-snap-del]', el.drawerBody).forEach((btn) =>
    btn.addEventListener('click', async () => {
      const res = await fetch(`/api/snapshots/${btn.dataset.snapDel}`, { method: 'DELETE' });
      if (res.ok) {
        toast('存档已删除', 'ok');
        openSnapshots();
      } else {
        toast('删除失败', 'err');
      }
    })
  );
}

/* --------------------------------------------------------- 交互绑定 */

function autoGrow() {
  el.chatInput.style.height = 'auto';
  el.chatInput.style.height = `${Math.min(el.chatInput.scrollHeight, 160)}px`;
}

function submitComposer() {
  const text = el.chatInput.value.trim();
  if (!text) return;

  const pending = app.pendingQuestion;
  if (pending) {
    send({ type: 'answer', questionId: pending.id, text });
  } else if (app.mode === 'directive') {
    send({ type: 'directive', text });
    toast('方向已下达', 'ok');
  } else {
    send({ type: 'chat', text });
  }

  el.chatInput.value = '';
  el.chatInput.placeholder = '向团队发言，或切到「下达方向」给经理一个新目标…';
  autoGrow();
}

function bindUi() {
  $$('.nav-item', el.nav).forEach((btn) => btn.addEventListener('click', () => setView(btn.dataset.view)));

  $$('.modes button', el.modes).forEach((btn) =>
    btn.addEventListener('click', () => {
      app.mode = btn.dataset.mode;
      $$('.modes button', el.modes).forEach((b) => b.classList.toggle('is-on', b === btn));
      el.composerNote.textContent =
        app.mode === 'directive' ? '这条会作为「当前方向」置顶，并广播给经理' : '以「队长」身份发言，所有成员可见';
      el.chatInput.placeholder =
        app.mode === 'directive' ? '给经理一个大方向：目标、边界、验收标准…' : '向团队发言…';
    })
  );

  el.chatSend.addEventListener('click', submitComposer);
  el.chatInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      submitComposer();
    }
  });
  el.chatInput.addEventListener('input', autoGrow);

  $('#btn-rules').addEventListener('click', openRules);
  $('#btn-join').addEventListener('click', openJoin);
  $('#btn-snapshots').addEventListener('click', openSnapshots);
  $('#drawerClose').addEventListener('click', closeDrawer);
  el.scrim.addEventListener('click', closeDrawer);
  $('#btnNewTask').addEventListener('click', () => openTaskModal());
  $('#btnNewNote').addEventListener('click', openNoteModal);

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
    }
  });

  setInterval(() => {
    el.clock.textContent = hhmmss(Date.now());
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
window.addEventListener('hashchange', () => setView(location.hash.slice(1)));
loadVersion();
connect();
