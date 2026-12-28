'use strict';

const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const store = require('./store');
const snapshots = require('./snapshots');
const RULES = require('./rules');
const CAPS = require('./capabilities');
const runtime = require('./runtime');

const HEARTBEAT_MS = 20000;

/** @type {Set<{ws: import('ws').WebSocket, role: string|null, name: string|null, id: string|null, agent: object|null, alive: boolean}>} */
const clients = new Set();

function send(client, payload) {
  if (client.ws.readyState === client.ws.OPEN) client.ws.send(JSON.stringify(payload));
}

function broadcast(payload) {
  const raw = JSON.stringify(payload);
  for (const client of clients) {
    if (client.ws.readyState === client.ws.OPEN) client.ws.send(raw);
  }
}

function broadcastState() {
  broadcast({ type: 'state', state: store.publicState() });
}

function error(client, code, message, ref) {
  send(client, { type: 'error', code, message, ref: ref || null });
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
    send(client, welcomeFor(client));
    // 队长接入不写聊天流：连接态由网页顶栏指示，空台应保持干净
    broadcastState();
    return;
  }

  if (role !== 'manager' && role !== 'worker') {
    error(client, 'bad_role', 'role 只能是 human / manager / worker');
    return client.ws.close();
  }

  try {
    let agent = store.findAgentByToken(msg.token);
    if (agent && agent.role !== role) {
      error(client, 'bad_role', `该 token 属于 ${agent.role}，不能以 ${role} 身份接入`);
      return client.ws.close();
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
    send(client, welcomeFor(client));
    broadcastState();
  } catch (err) {
    if (err instanceof store.RuleError) return error(client, err.code, err.message);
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
    state: store.publicState(),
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
  store.pushMessage({ from: actor(client), kind: 'text', text, mentions: msg.mentions });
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
  const approve = msg.decision !== 'reject';
  const task = store.reviewTask(msg.taskId, actor(client), approve, msg.note);
  store.pushMessage({
    from: actor(client),
    kind: 'task',
    text: approve ? `验收通过「${task.title}」` : `退回返工「${task.title}」${msg.note ? '：' + msg.note : ''}`,
    taskId: task.id,
  });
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
    send(client, {
      type: 'error',
      code: 'forbidden',
      detail: '只有 AI 经理能写共享记录；队长只读，用方向（directive）或提问驱动经理写入',
    });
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

function handleSnapshotSave(client, msg) {
  if (!requireRole(client, ['human'], '存档')) return;
  const meta = snapshots.save({ label: msg.label, by: actor(client) });
  store.system(`已生成全量存档「${meta.label}」：${meta.messageCount} 条聊天、${meta.taskCount} 个任务、${meta.noteCount} 条记录、${meta.agentCount} 位成员`);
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

function handleSnapshotLoad(client, msg) {
  if (!requireRole(client, ['human'], '载入存档')) return;
  const snapshot = snapshots.read(msg.snapshotId);
  if (!snapshot) return error(client, 'no_snapshot', '找不到该存档');
  store.loadSnapshot(snapshot);
  const rebound = rebindAfterSnapshot();
  send(client, { type: 'snapshot.loaded', snapshot: { id: snapshot.id, label: snapshot.label }, rebound });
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
  directive: handleDirective,
  question: handleQuestion,
  answer: handleAnswer,
  'task.create': handleTaskCreate,
  'task.assign': handleTaskAssign,
  'task.ack': handleTaskAck,
  'task.report': handleTaskReport,
  'task.review': handleTaskReview,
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

/* ------------------------------------------------------------------ 入口 */

function attach(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });
  // ws 库会把 http server 的 error（例如端口被占用）转发到 wss 上；这里吃掉，交给 index.js 的端口探测逻辑处理
  wss.on('error', () => {});

  wss.on('connection', (ws) => {
    const client = { ws, role: null, name: null, id: null, agent: null, kicked: false };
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

      try {
        if (msg.type === 'hello') return onHello(client, msg);
        if (msg.type === 'heartbeat' || msg.type === 'pong') {
          if (client.agent) store.touch(client.agent);
          return;
        }
        // 监听上报：官方接入器每次开始 wait 时发送，名册据此显示“监听中 / 未监听”
        if (msg.type === 'listening') {
          if (!client.agent) return;
          const was = store.isListening(client.agent);
          store.markWait(client.agent);
          if (!was) broadcastState();
          return;
        }
        if (!client.role) return error(client, 'not_joined', '请先发送 hello');
        if (msg.type === 'state.get') return send(client, { type: 'state', state: store.publicState() });

        const handler = handlers[msg.type];
        if (!handler) return error(client, 'unknown_type', `未知消息类型：${msg.type}`);
        handler(client, msg);
        broadcastState();
      } catch (err) {
        if (err instanceof store.RuleError) return error(client, err.code, err.message, msg.type);
        console.error('[ws] 处理消息失败', msg.type, err);
        error(client, 'internal', '服务端处理失败：' + err.message);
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

module.exports = { attach, broadcastState, broadcast, rebindAfterSnapshot };
