'use strict';

const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const store = require('./store');
const snapshots = require('./snapshots');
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

function sendFullState(client, extra) {
  client.rev = broadcastRev;
  const payload = { type: 'state', rev: broadcastRev, state: store.publicState({ messageLimit: store.MESSAGE_WINDOW }), ...(extra || {}) };
  send(client, payload);
}

/** 上一次广播的可比较序列化快照（防止状态对象被原地修改导致比较失效） */
function snapshotForDiff(pub) {
  return {
    directiveJson: JSON.stringify(pub.directive),
    agentsJson: JSON.stringify(pub.agents),
    tasksJson: JSON.stringify(pub.tasks),
    notesJson: JSON.stringify(pub.notes),
    totalMessages: pub.totalMessages,
  };
}

/** 合并 40ms 内的多次变更；只广播差异：新消息逐条增量，任务/记录/名册变化才带对应列表 */
function flushBroadcast() {
  broadcastTimer = null;
  if (!clients.size) {
    lastSnapshot = null;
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
    const payload = { type: 'state', rev: broadcastRev, state: pub };
    if (reset) payload.reset = true;
    broadcast(payload);
    for (const c of clients) c.rev = broadcastRev;
    return;
  }
  const changes = {};
  if (diff.directiveJson !== lastSnapshot.directiveJson) changes.directive = pub.directive;
  if (diff.agentsJson !== lastSnapshot.agentsJson) changes.agents = pub.agents;
  if (diff.tasksJson !== lastSnapshot.tasksJson) changes.tasks = pub.tasks;
  if (diff.notesJson !== lastSnapshot.notesJson) changes.notes = pub.notes;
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
      send(client, basePayload);
      client.rev = broadcastRev;
    } else {
      // 该客户端没有上一版快照（刚好重连/漏版本）：发全量兜底
      sendFullState(client);
    }
  }
}

function broadcastState(forceFull = false, reset = false) {
  if (forceFull) {
    forceFullNext = true;
    if (reset) forceResetNext = true;
  }
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(flushBroadcast, 40);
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

// 打包版的“前端窗口关闭 → 后台退出”靠前端 WebSocket 连接生命周期判断（不再信任 Edge 启动进程的 exit）
let lifecycle = {};
function setLifecycleHooks(hooks) {
  lifecycle = hooks || {};
}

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
    if (typeof lifecycle.onHumanHello === 'function') lifecycle.onHumanHello(client);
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
      store.reviveAgent(agent);
      agent.name = agent.name || msg.name;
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
    state: store.publicState({ messageLimit: store.MESSAGE_WINDOW }),
    rules: { version: RULES.VERSION, text: RULES.text(info.rt) },
    tools: CAPS.TOOLS,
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
    rulesVersion: RULES.VERSION,
  });
}

/* ------------------------------------------------------------------ 指令 */

function handleChat(client, msg) {
  const text = store.cleanText(msg.text, 4000);
  const m = store.pushMessage({
    from: actor(client),
    kind: 'text',
    text,
    mentions: msg.mentions,
    to: msg.to,
    replyTo: msg.replyTo,
  });
  const n = store.msgSeqOf(m.id);
  const out = { id: m.id, seq: n, at: m.ts };
  if (m.mentions && m.mentions.length) out.mentions = m.mentions;
  if (m.mentionIds && m.mentionIds.length) out.mentionIds = m.mentionIds;
  if (m.to && m.to.length) out.to = m.to;
  if (m.replyTo) out.replyTo = m.replyTo;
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
  });
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: task.assigneeName
      ? `下发任务「${task.title}」→ @${task.assigneeName}${task.desc ? '：' + task.desc : ''}`
      : `登记任务「${task.title}」（待指派）${task.desc ? '：' + task.desc : ''}`,
    taskId: task.id,
  });
  send(client, { type: 'task.created', id: task.id });
  const assignee = task.assigneeId && store.state.agents.find((a) => a.id === task.assigneeId);
  if (assignee) store.setStatus(assignee, 'working', task.title);
}

function handleTaskAssign(client, msg) {
  if (!requireRole(client, ['manager', 'human'], '指派任务')) return;
  const task = store.assignTask(msg.taskId, msg.assigneeId, actor(client));
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: `任务「${task.title}」改派给 @${task.assigneeName}`,
    taskId: task.id,
  });
}

function handleTaskAck(client, msg) {
  if (!requireRole(client, ['worker'], '确认任务')) return;
  const task = store.ackTask(msg.taskId, client.agent);
  store.pushMessage({ from: actor(client), kind: 'task', text: `已确认任务「${task.title}」，开始执行`, taskId: task.id });
}

function handleTaskReport(client, msg) {
  if (!requireRole(client, ['worker'], '回报任务')) return;
  const task = store.reportTask(msg.taskId, client.agent, { status: msg.status, note: msg.note });
  const text =
    task.status === 'review'
      ? `任务「${task.title}」完成，已提交验收`
      : task.status === 'blocked'
        ? `任务「${task.title}」受阻：${msg.note || '需要支援'}`
        : `任务「${task.title}」进展：${msg.note || '进行中'}`;
  store.pushMessage({ from: actor(client), kind: 'task', text, taskId: task.id });
}

function handleTaskReview(client, msg) {
  if (!requireRole(client, ['manager', 'human'], '验收任务')) return;
  const decision = String(msg.decision || '').trim().toLowerCase();
  if (!['approve', 'reject'].includes(decision)) {
    return error(client, 'bad_decision', 'decision 只能是 approve 或 reject', msg.type, { clientSeq: msg.clientSeq });
  }
  const approve = decision === 'approve';
  const wasCancelled = (store.getTask(msg.taskId) || {}).status === 'cancelled';
  const task = store.reviewTask(msg.taskId, actor(client), approve, msg.note);
  const text =
    wasCancelled && task.status === 'done'
      ? `归档已终止任务「${task.title}」${msg.note ? '：' + msg.note : ''}`
      : approve
        ? `验收通过「${task.title}」`
        : `退回返工「${task.title}」${msg.note ? '：' + msg.note : ''}`;
  store.pushMessage({ from: actor(client), kind: 'task', text, taskId: task.id });
}

function handleTaskReopen(client, msg) {
  if (!requireRole(client, ['manager', 'human'], '重开任务')) return;
  const task = store.reopenTask(msg.taskId, actor(client), msg.note);
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: `重开任务「${task.title}」${task.assigneeName ? `→ @${task.assigneeName}` : '（待重新指派）'}${msg.note ? '：' + msg.note : ''}`,
    taskId: task.id,
  });
  return { id: task.id, status: task.status, assigneeName: task.assigneeName || null };
}

function handleTaskCancel(client, msg) {
  if (!requireRole(client, ['manager', 'human'], '终止任务')) return;
  const task = store.cancelTask(msg.taskId, actor(client), msg.note);
  store.pushMessage({ from: actor(client), kind: 'task', text: `终止任务「${task.title}」`, taskId: task.id });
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

function handleSnapshotSave(client) {
  if (!requireRole(client, ['human'], '存档')) return;
  const meta = snapshots.save({ by: actor(client) });
  store.system(`已保存项目存档（覆盖旧存档）：${meta.messageCount} 条聊天、${meta.taskCount} 个任务、${meta.noteCount} 条记录、${meta.agentCount} 位成员`);
  send(client, { type: 'snapshot.saved', snapshot: meta });
}

/** 全量替换内存状态后，把仍在线的 AI 连接按 token 挂回新状态里的同名成员；存档里没有的连接要求重新 hello。 */
function rebindAfterSnapshot() {
  let rebound = 0;
  for (const c of clients) {
    if (!c.agent || !c.ws || c.ws.readyState !== c.ws.OPEN) continue;
    const token = c.agent.token;
    const next = store.state.agents.find((a) => a.token === token && !a.archived);
    if (next) {
      c.agent = next;
      c.name = next.name;
      c.id = next.id;
      store.reviveAgent(next);
      rebound++;
    } else {
      c.agent = null;
      c.kicked = true;
      try {
        send(c, { type: 'error', code: 'snapshot_replaced', message: '队长载入了存档，当前成员已被替换。请用原 token 重新 hello。' });
        c.ws.close(4002, 'snapshot loaded');
      } catch {
        /* ignore */
      }
    }
  }
  return rebound;
}

function handleSnapshotLoad(client) {
  if (!requireRole(client, ['human'], '载入存档')) return;
  const snapshot = snapshots.read();
  if (!snapshot) return error(client, 'no_snapshot', '还没有存档，请先保存一次');
  store.loadSnapshot(snapshot);
  const rebound = rebindAfterSnapshot();
  send(client, { type: 'snapshot.loaded', snapshot: { id: 'snapshot', label: snapshot.label || '项目存档' }, rebound });
  broadcastState(true, true);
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
  'task.review': handleTaskReview,
  'task.reopen': handleTaskReopen,
  'task.cancel': handleTaskCancel,
  status: handleStatus,
  rename: handleRename,
  'note.add': handleNoteAdd,
  'note.pin': handleNotePin,
  'note.delete': handleNoteDelete,
  'agent.kick': handleAgentKick,
  'snapshot.save': handleSnapshotSave,
  'snapshot.load': handleSnapshotLoad,
  'tools.list': handleToolsList,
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
          sendFullState(client);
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
        if (typeof lifecycle.onHumanClose === 'function') lifecycle.onHumanClose(client);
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

module.exports = { attach, broadcastState, broadcast, rebindAfterSnapshot, setLifecycleHooks };
