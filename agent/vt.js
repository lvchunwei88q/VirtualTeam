#!/usr/bin/env node
'use strict';

/**
 * VirtualTeam 官方接入器（vt-agent/vt.js）
 *
 * 解决“模型自己结束回合、但连接还在”的问题：接入器提供阻塞式的 wait 长轮询。
 * AI 调用 wait → 没有事件就一直等（最多 --timeout 秒）→ 有事件立刻返回；AI 处理完
 * 再调 wait，永远不结束回合，直到被队长断开（返回 kicked）。
 *
 * 三个部分：
 *   start   后台常驻一个 daemon：持有 WebSocket、保存 welcome 下发的 token、断线 1 秒自动重连
 *   wait    向 daemon 长轮询事件（≤55 秒一档，避免触发客户端 shell 工具超时），没有就返回 NO_EVENT
 *   send    通过 daemon 的连接发送任意协议消息（{"type":"task.ack",...}）
 *   state   取完整状态快照    status  看接入器状态    stop  停掉接入器（只有人类让停才用）
 *
 * 只用 Node 内置能力（全局 WebSocket），不依赖项目 node_modules。
 * 运行数据在 <项目根目录>/vt-agent/agents/<slot>.json（控制信息 + token）与 <slot>.log。
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const LISTEN_STALE_MS = 60000;

/* ------------------------------------------------------------------ 工具 */

function ts() {
  return new Date().toISOString().slice(11, 23);
}

function dataDir(root) {
  return path.join(root, 'vt-agent', 'agents');
}

function slotOf(name) {
  const s = String(name || '')
    .trim()
    .replace(/[^\w\u4e00-\u9fa5.-]+/g, '_')
    .slice(0, 60);
  return s || 'agent';
}

function ctrlFile(root, slot) {
  return path.join(dataDir(root), slot + '.json');
}

function logFile(root, slot) {
  return path.join(dataDir(root), slot + '.log');
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[k] = true;
      else {
        out[k] = next;
        i++;
      }
    } else out._.push(a);
  }
  return out;
}

function clamp(n, lo, hi, dflt) {
  const v = Number(n);
  if (!Number.isFinite(v)) return dflt;
  return Math.min(hi, Math.max(lo, v));
}

/* ------------------------------------------------------------------ 控制通道（daemon 的本地 HTTP） */

function httpJson(port, method, pathname, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body), 'utf8') : null;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: pathname,
        method,
        headers: data ? { 'content-type': 'application/json', 'content-length': data.length } : {},
        timeout: timeoutMs || 5000,
      },
      (res) => {
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (buf += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(buf));
          } catch {
            reject(new Error('控制通道返回无法解析：' + buf.slice(0, 200)));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

/* ------------------------------------------------------------------ CLI 公共解析 */

function cliRoot(opts) {
  const base = path.basename(__dirname) === 'vt-agent' || path.basename(__dirname) === 'agent' ? path.resolve(__dirname, '..') : process.cwd();
  return path.resolve(String(opts.root || process.env.VT_ROOT || base));
}

/** 本软件每次启动都会把当前端口写进 vt-agent/runtime.json；接入器以此为准自动跟随，不需要人工改地址 */
function runtimeFile(root) {
  return path.join(root, 'vt-agent', 'runtime.json');
}

function readRuntime(root) {
  try {
    const raw = JSON.parse(fs.readFileSync(runtimeFile(root), 'utf8'));
    if (raw && typeof raw.wsUrl === 'string' && /^wss?:\/\//.test(raw.wsUrl)) return raw;
  } catch {
    /* 还没有 runtime.json */
  }
  return null;
}

function resolveWsUrl(root, opts) {
  const rt = readRuntime(root);
  const explicit = String((opts && opts.url) || process.env.VT_WS_URL || '').trim();
  if (rt) {
    const note = explicit && explicit !== rt.wsUrl ? `（忽略旧地址 ${explicit}，以本软件当前端口 ${rt.wsUrl} 为准）` : '';
    return { url: rt.wsUrl, note, auto: true };
  }
  return { url: explicit || 'ws://127.0.0.1:8787/ws', note: '', auto: false };
}

/** 给一次 start 分配唯一的会话槽位（系统分配，不靠名字；同名 AI 各用各的槽位，永远不会共用接入器） */
function newSlot(root, name) {
  const base = slotOf(name) || 'agent';
  for (let i = 0; i < 20; i += 1) {
    const s = `${base}-${crypto.randomBytes(2).toString('hex')}`;
    if (!fs.existsSync(ctrlFile(root, s))) return s;
  }
  return `${base}-${Date.now().toString(36)}`;
}

/** 找到要操作的接入器：--slot 优先；--name 仅在不重名时兜底；都没给且只有一个接入器时自动选中 */
function resolveSlot(root, opts) {
  const dir = dataDir(root);
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    files = [];
  }
  if (opts.slot) return String(opts.slot);
  if (opts.name) {
    const want = String(opts.name).trim();
    const matches = [];
    for (const f of files) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (j.requestedName === want || j.name === want) matches.push(f.replace(/\.json$/, ''));
      } catch {
        /* ignore */
      }
    }
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new Error(
        `名字「${want}」对应多个接入器（${matches.join('、')}）：同名 AI 不能靠名字区分，请用各自 start 输出里的「你的槽位」：--slot <槽位>`
      );
    }
    throw new Error(`找不到名字「${want}」的接入器。请用 start 输出里的「你的槽位」：--slot <槽位>`);
  }
  if (files.length === 1) return files[0].replace(/\.json$/, '');
  if (!files.length) {
    throw new Error('没有找到已启动的接入器。请先运行：node vt-agent/vt.js start --role worker --name "研发 VEGA" --url <ws地址> --detach');
  }
  const list = files.map((f) => f.replace(/\.json$/, '')).join('、');
  throw new Error(`有多个接入器在运行（${list}）。请用 --slot <你的槽位> 指定——槽位在 start 输出里「你的槽位（唯一会话 ID）：xxx」那一行。`);
}

function loadCtrl(root, slot) {
  const file = ctrlFile(root, slot);
  let info;
  try {
    info = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`找不到接入器「${slot}」的控制信息（${file}）。请先运行 node vt-agent/vt.js start ...`);
  }
  if (!info.port) throw new Error('控制信息损坏，请重新 start');
  return info;
}

/* ------------------------------------------------------------------ daemon */

function cmdDaemon(opts) {
  const root = cliRoot(opts);
  const role = opts.role === 'manager' ? 'manager' : 'worker';
  const requestedName = String(opts.name || '').trim() || (role === 'manager' ? '经理' : '员工');
  const duty = String(opts.duty || (role === 'manager' ? '统筹规划与调度' : '执行与回报')).slice(0, 120);
  const caps = String(opts.caps || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
  const initial = resolveWsUrl(root, opts);
  const wsUrl = initial.url;
  const slot = String(opts.slot || slotOf(requestedName));

  fs.mkdirSync(dataDir(root), { recursive: true });
  const file = ctrlFile(root, slot);

  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    saved = {};
  }

  const D = {
    root,
    slot,
    role,
    requestedName,
    duty,
    caps,
    wsUrl,
    token: opts.token || saved.token || null,
    you: null,
    ws: null,
    online: false,
    kicked: false,
    stopped: false,
    welcomed: false,
    reconnects: 0,
    lastError: null,
    lastWaitAt: 0,
    state: null,
    seenMsg: new Set(),
    pending: [],
    waiters: [],
    seq: 0,
    ctrlPort: 0,
    reconnectTimer: null,
  };

  const log = (...a) => console.log(`[daemon ${slot} ${ts()}]`, ...a);

  function persist() {
    const info = {
      slot,
      name: (D.you && D.you.name) || D.requestedName,
      requestedName,
      role: D.you ? D.you.role : role,
      id: D.you ? D.you.id : null,
      token: D.token,
      wsUrl: D.wsUrl,
      port: D.ctrlPort,
      pid: process.pid,
      startedAt: saved.startedAt || Date.now(),
      updatedAt: Date.now(),
    };
    try {
      fs.writeFileSync(file, JSON.stringify(info, null, 2), 'utf8');
    } catch (e) {
      log('写控制文件失败', e.message);
    }
  }

  /* ---- 事件队列 ---- */

  function flushWaiters() {
    if (!D.waiters.length || !D.pending.length) return;
    const batch = D.pending.splice(0, D.pending.length);
    const waiters = D.waiters.splice(0, D.waiters.length);
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve(batch);
    }
  }

  function pushEvent(ev) {
    if (ev.type === 'kicked' && D.pending.some((e) => e.type === 'kicked')) return;
    ev.seq = ++D.seq;
    ev.at = Date.now();
    D.pending.push(ev);
    // 防止没人取时无限堆积
    if (D.pending.length > 200) D.pending.splice(0, D.pending.length - 200);
    flushWaiters();
  }

  function waitForEvents(timeoutMs) {
    if (D.pending.length) return Promise.resolve(D.pending.splice(0, D.pending.length));
    return new Promise((resolve) => {
      const w = { resolve, timer: null };
      w.timer = setTimeout(() => {
        const i = D.waiters.indexOf(w);
        if (i >= 0) D.waiters.splice(i, 1);
        resolve([]);
      }, timeoutMs);
      D.waiters.push(w);
    });
  }

  /* ---- 状态处理 ---- */

  function compactMessage(m) {
    return {
      id: m.id,
      kind: m.kind,
      from: { name: m.from && m.from.name, role: m.from && m.from.role, id: m.from && m.from.id },
      text: m.text,
      taskId: m.taskId || undefined,
      mentions: m.mentions && m.mentions.length ? m.mentions : undefined,
      options: m.options && m.options.length ? m.options : undefined,
      answer: m.answer || undefined,
    };
  }

  function mentionsMe(m) {
    if (!D.you) return false;
    const n = D.you.name;
    if (!n) return false;
    if (Array.isArray(m.mentions) && m.mentions.includes(n)) return true;
    return String(m.text || '').includes('@' + n);
  }

  function isRelevant(m, state) {
    if (!D.you || !m || !m.from) return false;
    if (m.from.id === D.you.id) return false;
    if (m.kind === 'text') {
      if (m.from.role === 'human' || m.from.role === 'manager') return true;
      return mentionsMe(m);
    }
    if (m.kind === 'directive') return true;
    if (m.kind === 'task') {
      if (D.you.role === 'manager') return true;
      const t = (state.tasks || []).find((x) => x.id === m.taskId);
      if (!t) return true;
      return t.assigneeId === D.you.id || (t.createdBy && t.createdBy.id === D.you.id);
    }
    if (m.kind === 'answer') return D.you.role === 'manager' && m.from.role === 'human';
    return false; // question：经理问人类的，员工不关心；system：噪声
  }

  function seedSeen(state) {
    for (const m of (state && state.messages) || []) D.seenMsg.add(m.id);
  }

  function processState(state) {
    if (!state) return;
    D.state = state;
    if (!D.you) return;
    const tasks = state.tasks || [];
    for (const m of state.messages || []) {
      if (D.seenMsg.has(m.id)) continue;
      D.seenMsg.add(m.id);
      if (!isRelevant(m, state)) continue;
      const ev = { type: 'message', message: compactMessage(m) };
      if (m.taskId) {
        const t = tasks.find((x) => x.id === m.taskId);
        if (t) {
          ev.task = {
            id: t.id,
            title: t.title,
            status: t.status,
            assigneeName: t.assigneeName || null,
            assigneeId: t.assigneeId || null,
            desc: t.desc || '',
          };
        }
      }
      pushEvent(ev);
    }
    // 服务端只保留最近 500 条，seen 集合跟着收敛
    if (D.seenMsg.size > 2000) {
      const keep = new Set((state.messages || []).map((m) => m.id));
      D.seenMsg = keep;
    }
  }

  function summarizeState(state) {
    const online = (state.agents || []).filter((a) => a.online);
    return {
      server: state.server,
      directive: state.directive,
      agents: online.map((a) => ({ id: a.id, name: a.name, role: a.role, status: a.status, duty: a.duty, taskId: a.taskId || null })),
      tasks: (state.tasks || []).map((t) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        assigneeId: t.assigneeId || null,
        assigneeName: t.assigneeName || null,
      })),
      notes: (state.notes || []).map((n) => ({ id: n.id, title: n.title, body: n.body, tags: n.tags, pinned: !!n.pinned })),
      recentMessages: (state.messages || []).slice(-25).map(compactMessage),
      totalMessages: (state.messages || []).length,
    };
  }

  function onWelcome(msg) {
    D.online = true;
    D.lastError = null;
    D.you = msg.you;
    if (msg.you && msg.you.token) D.token = msg.you.token;
    persist();
    const first = !D.welcomed;
    D.welcomed = true;
    if (first) seedSeen(msg.state);
    else processState(msg.state);

    const summaryState = msg.state && msg.state.messages ? msg.state.messages.slice(-25) : [];
    // 摘要基于截断后的消息，减少 welcome 体积
    const slim = Object.assign({}, msg.state, { messages: summaryState });
    pushEvent({
      type: 'welcome',
      reconnected: !first,
      you: { id: msg.you.id, role: msg.you.role, name: msg.you.name, token: msg.you.token, note: 'token 已由接入器保存在 vt-agent/agents/ 下，无需手动处理' },
      notice: msg.notice || null,
      workspace: msg.workspace,
      endpoint: msg.endpoint,
      rulesVersion: msg.rules && msg.rules.version,
      rules: msg.rules && msg.rules.text,
      tools: msg.tools,
      neverKickIdle: msg.neverKickIdle !== false,
      listenStaleMs: msg.listenStaleMs || LISTEN_STALE_MS,
      stateSummary: summarizeState(slim),
    });
    log(`welcome id=${msg.you.id} name=${msg.you.name} role=${msg.you.role}${msg.notice ? ' notice=' + msg.notice : ''}`);
  }

  /* ---- WebSocket ---- */

  let reconnectTimer = null;

  function scheduleReconnect() {
    if (D.stopped || D.kicked || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectWs();
    }, 1000);
  }

  function sendWs(payload) {
    if (!D.ws || D.ws.readyState !== 1) return false;
    try {
      D.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function connectWs() {
    if (D.stopped || D.kicked) return;
    if (typeof globalThis.WebSocket !== 'function') {
      log('当前 Node 没有全局 WebSocket（需要 Node 22+）');
      process.exit(1);
    }
    let ws;
    // 每次连接前都看一眼项目里的 runtime.json：本软件重启换了端口就自动切过去
    const rt = readRuntime(root);
    if (rt && rt.wsUrl && rt.wsUrl !== D.wsUrl) {
      log(`检测到本软件端口变化：${D.wsUrl} → ${rt.wsUrl}，自动切换`);
      D.wsUrl = rt.wsUrl;
      persist();
    }
    try {
      ws = new globalThis.WebSocket(D.wsUrl);
    } catch (e) {
      D.lastError = String((e && e.message) || e);
      log('创建 WebSocket 失败', D.lastError);
      scheduleReconnect();
      return;
    }
    D.ws = ws;

    ws.addEventListener('open', () => {
      log(`ws open → hello role=${role} name=${D.you ? D.you.name : requestedName}`);
      const hello = { type: 'hello', role, name: D.you ? D.you.name : requestedName, duty, caps };
      if (D.token) hello.token = D.token;
      ws.send(JSON.stringify(hello));
    });

    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;
      if (msg.type === 'welcome') return onWelcome(msg);
      if (msg.type === 'state') return processState(msg.state);
      if (msg.type === 'error') {
        D.lastError = `${msg.code}: ${msg.message || ''}`;
        log('服务端返回 error', D.lastError);
        if (msg.code === 'kicked') {
          D.kicked = true;
          pushEvent({ type: 'kicked', code: 'kicked', message: msg.message || '队长断开了你的连接' });
        }
        return;
      }
      // 其它下行消息（task.created / renamed 等）不进事件队列，靠随后的 state 广播体现
    });

    // Node 22 的全局 WebSocket 在“连接被拒绝”（软件重启/换端口）时只会触发 error 不会触发 close，
    // 所以两处都走同一个掉线处理，保证一定会排下一次重连（每次重连都会重新读 runtime.json 跟随端口）。
    let downHandled = false;
    function onDown(code) {
      if (downHandled) return;
      downHandled = true;
      D.online = false;
      if (D.ws === ws) D.ws = null;
      log(`ws down code=${code}`);
      const kickedNow = D.kicked || code === 4001;
      if (kickedNow) {
        D.kicked = true;
        pushEvent({ type: 'kicked', code, message: D.lastError || '队长断开了你的连接' });
        return;
      }
      if (D.stopped) return;
      D.reconnects++;
      pushEvent({
        type: 'disconnected',
        code,
        note: '连接断开，接入器 1 秒后自动重连并凭 token 恢复身份（端口变了会自动跟随）；继续 wait 即可，不用做任何事。',
      });
      scheduleReconnect();
    }

    ws.addEventListener('close', (ev) => onDown(ev.code));

    ws.addEventListener('error', () => {
      if (!D.lastError || !D.lastError.startsWith('ws')) D.lastError = 'WebSocket 连接出错（将自动重连）';
      if (ws.readyState !== 1) onDown(1006);
    });
  }

  /* ---- 本地控制 HTTP ---- */

  function readBody(req) {
    return new Promise((resolve) => {
      let buf = '';
      req.setEncoding('utf8');
      req.on('data', (c) => {
        buf += c;
        if (buf.length > 1024 * 1024) req.destroy();
      });
      req.on('end', () => resolve(buf));
    });
  }

  const server = http.createServer(async (req, res) => {
    const reply = (code, obj) => {
      const b = JSON.stringify(obj);
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(b) });
      res.end(b);
    };
    try {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'GET' && u.pathname === '/wait') {
        const timeout = clamp(u.searchParams.get('timeout'), 1, 55, 25);
        D.lastWaitAt = Date.now();
        sendWs({ type: 'listening' });
        const events = await waitForEvents(timeout * 1000);
        reply(200, {
          ok: true,
          waiting: events.length === 0,
          events,
          kicked: D.kicked,
          online: D.online,
          name: (D.you && D.you.name) || requestedName,
          role: (D.you && D.you.role) || role,
        });
        return;
      }
      if (req.method === 'POST' && u.pathname === '/send') {
        const raw = await readBody(req);
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          reply(400, { ok: false, error: '消息必须是 JSON' });
          return;
        }
        if (!msg || typeof msg.type !== 'string') {
          reply(400, { ok: false, error: '缺少 type 字段' });
          return;
        }
        const sent = sendWs(msg);
        reply(200, { ok: sent, online: D.online, error: sent ? undefined : '当前未连接（接入器会在 1 秒内自动重连，稍后重试）' });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/state') {
        reply(200, { ok: true, online: D.online, kicked: D.kicked, you: D.you, state: D.state });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/status') {
        reply(200, {
          ok: true,
          slot,
          name: (D.you && D.you.name) || requestedName,
          you: D.you,
          role: (D.you && D.you.role) || role,
          online: D.online,
          kicked: D.kicked,
          wsUrl: D.wsUrl,
          pid: process.pid,
          reconnects: D.reconnects,
          pending: D.pending.length,
          lastError: D.lastError,
          lastWaitAt: D.lastWaitAt,
          startedAt: saved.startedAt || null,
        });
        return;
      }
      if (req.method === 'POST' && u.pathname === '/stop') {
        reply(200, { ok: true });
        setTimeout(() => shutdown('stop'), 60);
        return;
      }
      reply(404, { ok: false, error: 'not found' });
    } catch (e) {
      reply(500, { ok: false, error: String((e && e.message) || e) });
    }
  });

  function shutdown(reason) {
    if (D.stopped) return;
    D.stopped = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    log('停止：' + reason);
    try {
      if (D.ws && D.ws.readyState === 1) D.ws.close(1000, 'daemon stopped');
    } catch {
      /* ignore */
    }
    try {
      server.close();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(file, { force: true });
    } catch {
      /* ignore */
    }
    setTimeout(() => process.exit(0), 80);
  }

  server.listen(0, '127.0.0.1', () => {
    D.ctrlPort = server.address().port;
    persist();
    log(`控制通道 127.0.0.1:${D.ctrlPort}  项目根目录 ${root}`);
    connectWs();
  });
  server.on('error', (e) => {
    log('控制通道启动失败', e.message);
    process.exit(1);
  });

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  // 兜底：别让进程因为未捕获异常默默退出而不留线索
  process.on('uncaughtException', (e) => {
    log('uncaughtException', (e && e.stack) || e);
  });
  process.on('unhandledRejection', (e) => {
    log('unhandledRejection', (e && e.stack) || e);
  });
}

/* ------------------------------------------------------------------ CLI: start */

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function cmdStart(opts) {
  const root = cliRoot(opts);
  const role = opts.role === 'manager' ? 'manager' : 'worker';
  const name = String(opts.name || '').trim() || (role === 'manager' ? '经理' : '员工');
  const duty = String(opts.duty || (role === 'manager' ? '统筹规划与调度' : '执行与回报')).slice(0, 120);
  const caps = String(opts.caps || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
  const initial = resolveWsUrl(root, opts);
  const wsUrl = initial.url;
  if (initial.note) console.log(`提示：${initial.note}`);
  const explicitSlot = opts.slot ? String(opts.slot) : null;

  fs.mkdirSync(dataDir(root), { recursive: true });

  // 只有显式 --slot（恢复同一个会话）才复用已在运行的接入器；不靠名字复用，避免两个同名 AI 共用一个接入器
  if (explicitSlot) {
    try {
      const info = loadCtrl(root, explicitSlot);
      if (info.port) {
        const st = await httpJson(info.port, 'GET', '/status', null, 1500);
        if (st && st.ok && !st.kicked) {
          console.log(`接入器「${explicitSlot}」已在运行：${st.name}（${st.role}）online=${st.online} pid=${st.pid}`);
          console.log(`你的槽位（唯一会话 ID）：${explicitSlot}`);
          console.log(`直接进入等待循环：node vt-agent/vt.js wait --slot ${explicitSlot} --timeout 25`);
          return;
        }
      }
    } catch {
      /* 没有或已失效，继续启动 */
    }
  }

  // 系统分配唯一槽位：同名 AI 每次 start 也会拿到不同的槽位，互不串线
  const slot = explicitSlot || newSlot(root, name);

  const args = [
    __filename,
    'daemon',
    '--root',
    root,
    '--slot',
    slot,
    '--role',
    role,
    '--name',
    name,
    '--duty',
    duty,
    '--caps',
    caps.join(','),
    '--url',
    wsUrl,
  ];
  if (opts.token) args.push('--token', String(opts.token));

  const logPath = logFile(root, slot);
  const fd = fs.openSync(logPath, 'a');
  try {
    fs.writeSync(fd, `\n===== start ${new Date().toISOString()} =====\n`);
  } catch {
    /* ignore */
  }
  const child = spawn(process.execPath, args, {
    cwd: root,
    detached: true,
    stdio: ['ignore', fd, fd],
    windowsHide: true,
  });
  child.unref();
  try {
    fs.closeSync(fd);
  } catch {
    /* ignore */
  }

  const deadline = Date.now() + 12000;
  let last = null;
  while (Date.now() < deadline) {
    await sleep(300);
    try {
      const info = loadCtrl(root, slot);
      const st = await httpJson(info.port, 'GET', '/status', null, 1200);
      if (st && st.ok) {
        last = st;
        if (st.kicked) {
          console.log(`接入器已启动，但身份被队长断开过（kicked）：${st.name}。`);
          console.log(`槽位：${slot}`);
          console.log('继续 wait 会立刻返回 kicked。');
          return;
        }
        if (st.online) {
          console.log(`已接入 VirtualTeam：${st.name}（${st.role === 'manager' ? 'AI 经理' : 'AI 员工'}），系统分配 id=${st.you && st.you.id}`);
          console.log(`项目根目录：${root}`);
          console.log(`WebSocket：${wsUrl}`);
          console.log(`接入器 pid=${st.pid}（后台常驻，日志 vt-agent/agents/${slot}.log）`);
          console.log(`你的槽位（唯一会话 ID）：${slot}`);
          console.log('');
          console.log(`>>> 记住这个槽位：${slot} 。之后每条命令都必须带 --slot ${slot}（同名 AI 靠各自槽位区分，不能用名字）`);
          console.log(`>>> 现在立刻运行: node vt-agent/vt.js wait --slot ${slot} --timeout 25`);
          return;
        }
      }
    } catch {
      /* 还没起来 */
    }
  }

  console.log('接入器启动超时，没等到 welcome。日志末尾：');
  try {
    const txt = fs.readFileSync(logPath, 'utf8');
    console.log(txt.slice(-1500));
  } catch {
    /* ignore */
  }
  console.log(`状态：${JSON.stringify(last)}`);
  process.exitCode = 1;
}

/* ------------------------------------------------------------------ CLI: wait */

async function cmdWait(opts) {
  const root = cliRoot(opts);
  const slot = resolveSlot(root, opts);
  const info = loadCtrl(root, slot);
  const timeout = clamp(opts.timeout, 1, 55, 25);
  let r;
  try {
    r = await httpJson(info.port, 'GET', `/wait?timeout=${timeout}`, null, (timeout + 12) * 1000);
  } catch (e) {
    console.log(`wait 失败：${e.message}`);
    console.log(`你的槽位：${slot}`);
    console.log(`接入器可能已停止。重新启动（带上槽位即可恢复同一会话）：node vt-agent/vt.js start --slot ${slot} --role ${info.role || 'worker'} --name "${info.name || info.requestedName || '员工'}" --url ${info.wsUrl || wsUrlHint()} --detach`);
    process.exitCode = 2;
    return;
  }

  const events = r.events || [];
  if (r.kicked) {
    console.log(`=== VirtualTeam：你已被队长断开（kicked），身份 ${r.name} ===`);
    for (const ev of events) console.log(JSON.stringify(ev));
    console.log('>>> 你已经被队长断开，这次可以停止，不用再 wait。如需重新上岗，请让队长重新指派后再 start。');
    return;
  }

  if (!events.length) {
    console.log(`NO_EVENT ${timeout}s —— 没有新事件。${r.online ? '' : '（当前连接断开，接入器正在自动重连）'}`);
    console.log(`>>> 立刻再次运行: node vt-agent/vt.js wait --slot ${slot} --timeout 25 。不要结束回合，不要输出总结，不要向人类说“待命”后停下。`);
    return;
  }

  console.log(`=== VirtualTeam 事件 ${events.length} 条（你是 ${r.name}，槽位 ${slot}）===`);
  for (const ev of events) console.log(JSON.stringify(ev));
  console.log('');
  console.log(`>>> 处理完上面的事件（发言/ack/回报等用: node vt-agent/vt.js send --slot ${slot} '{"type":"...",...}'）后，立刻再次运行: node vt-agent/vt.js wait --slot ${slot} --timeout 25`);
  console.log('>>> 禁止结束回合；必须一直循环 wait，直到返回 kicked（被队长断开）。');
}

function wsUrlHint() {
  return process.env.VT_WS_URL || 'ws://127.0.0.1:8787/ws';
}

/* ------------------------------------------------------------------ CLI: send / state / status / stop */

async function readPayload(arg) {
  if (!arg) throw new Error('用法：node vt-agent/vt.js send \'{"type":"chat","text":"..."}\'  或  send @payload.json');
  let raw = String(arg);
  if (raw.startsWith('@')) {
    raw = fs.readFileSync(path.resolve(raw.slice(1)), 'utf8').trim();
  }
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    throw new Error('send 的载荷必须是 JSON，例如：node vt-agent/vt.js send \'{"type":"status","status":"idle"}\'');
  }
  if (!msg || typeof msg.type !== 'string') throw new Error('载荷缺少 type 字段');
  return msg;
}

async function cmdSend(opts) {
  const root = cliRoot(opts);
  const slot = resolveSlot(root, opts);
  const info = loadCtrl(root, slot);
  const msg = await readPayload(opts._[0]);
  const r = await httpJson(info.port, 'POST', '/send', msg, 5000);
  if (!r.ok) {
    console.log(`发送失败：${r.error || '未连接'}`);
    process.exitCode = 1;
    return;
  }
  console.log(`已发送 ${msg.type}${msg.taskId ? ' ' + msg.taskId : ''}`);
}

async function cmdState(opts) {
  const root = cliRoot(opts);
  const slot = resolveSlot(root, opts);
  const info = loadCtrl(root, slot);
  const r = await httpJson(info.port, 'GET', '/state', null, 5000);
  if (!r.state) {
    console.log('还没有收到状态（可能刚启动尚未 welcome），稍后再试或先 wait 一次。');
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify(r.state));
}

async function cmdStatus(opts) {
  const root = cliRoot(opts);
  const slot = resolveSlot(root, opts);
  const info = loadCtrl(root, slot);
  const r = await httpJson(info.port, 'GET', '/status', null, 3000);
  console.log(JSON.stringify(r));
}

async function cmdStop(opts) {
  const root = cliRoot(opts);
  const slot = resolveSlot(root, opts);
  const info = loadCtrl(root, slot);
  try {
    await httpJson(info.port, 'POST', '/stop', {}, 2000);
  } catch {
    /* 已经停了 */
  }
  console.log(`接入器「${slot}」已停止（连接关闭，成员会在 teammate 名册里隐藏）。`);
}

/* ------------------------------------------------------------------ 帮助与入口 */

function usage() {
  console.log(`VirtualTeam 官方接入器 vt-agent/vt.js

  node vt-agent/vt.js start --role worker|manager --name "研发 VEGA" --duty "写代码 · 实现与自测" --caps 编码,自测 --url ws://127.0.0.1:8787/ws --detach
      后台启动接入器（保存 token、断线 1 秒自动重连），等到 welcome 后返回。
      系统会给这次会话分配唯一槽位（输出「你的槽位（唯一会话 ID）：xxx」），同名 AI 各用各的槽位，不会共用。
  node vt-agent/vt.js wait --slot <槽位> [--timeout 25]
      阻塞等待事件（1~55 秒，默认 25）。有事件立刻返回；没事件返回 NO_EVENT。
      AI 必须无限循环：wait → 处理 → 立刻再 wait，直到返回 kicked。
  node vt-agent/vt.js send --slot <槽位> '{"type":"task.ack","taskId":"task_1"}'
      通过接入器的连接发协议消息（也支持 send @payload.json）
  node vt-agent/vt.js state --slot <槽位>
      打印完整状态快照
  node vt-agent/vt.js status --slot <槽位>
      看接入器状态（是否在线、是否被断开、重连次数、待处理事件数）
  node vt-agent/vt.js stop --slot <槽位>
      停掉接入器（只有人类叫你停才用）

公共参数：--slot <槽位>（强烈建议每次命令都带上 start 输出的槽位；只有一个接入器可省略。不要用 --name 指定，同名会冲突）
`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const opts = parseArgs(rest);
  try {
    if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') return usage();
    if (cmd === 'daemon') return await cmdDaemon(opts);
    if (cmd === 'start') return await cmdStart(opts);
    if (cmd === 'wait') return await cmdWait(opts);
    if (cmd === 'send') return await cmdSend(opts);
    if (cmd === 'state') return await cmdState(opts);
    if (cmd === 'status') return await cmdStatus(opts);
    if (cmd === 'stop') return await cmdStop(opts);
    console.log(`未知命令：${cmd}\n`);
    usage();
    process.exitCode = 1;
  } catch (e) {
    console.log('错误：' + ((e && e.message) || e));
    process.exitCode = 1;
  }
}

main();