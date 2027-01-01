#!/usr/bin/env node
'use strict';

/**
 * VirtualTeam 官方接入器（.vt-agent/vt.js）
 *
 * 解决“模型自己结束回合、但连接还在”的问题：接入器提供阻塞式的 wait 长轮询。
 * AI 调用 wait → 没有事件就一直等（最多 --timeout 秒）→ 有事件立刻返回；AI 处理完
 * 再调 wait，永远不结束回合，直到被队长断开（返回 kicked）。
 *
 * 三个部分：
 *   start   后台常驻一个 daemon：持有 WebSocket、保存 welcome 下发的 token、断线 1 秒自动重连
 *   wait    向 daemon 长轮询事件（1~300 秒，默认 280），有事件立刻返回，没有就返回 NO_EVENT
 *   send    通过 daemon 的连接发送任意协议消息（{"type":"task.ack",...}）
 *   state   取完整状态快照    status  看接入器状态    stop  停掉接入器（只有人类让停才用）
 *
 * 只用 Node 内置能力（全局 WebSocket），不依赖项目 node_modules。
 * 运行数据在 <项目根目录>/.vt-agent/agents/<slot>.json（控制信息 + token）与 <slot>.log。
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

const LISTEN_STALE_MS = 60000;
const WAIT_MAX_SEC = 300; // 支持最长 5 分钟阻塞（客户端 shell 超时更短的由 AI 自己选小一点）
const WAIT_DEFAULT_SEC = 280; // 默认阻塞近 5 分钟：有事件立刻返回，空闲时不频繁唤醒 AI（省 Token）
const LISTEN_RENEW_MS = 15000; // 长等待期间自动续 listening，避免 60 秒后名册误报未监听

/* ------------------------------------------------------------------ 工具 */

function ts() {
  const d = new Date();
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

function dataDir(root) {
  return path.join(root, '.vt-agent', 'agents');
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
  const here = path.basename(__dirname);
  const base = here === '.vt-agent' || here === 'vt-agent' || here === 'agent' ? path.resolve(__dirname, '..') : process.cwd();
  return path.resolve(String(opts.root || process.env.VT_ROOT || base));
}

/** 本软件每次启动都会把当前端口写进 .vt-agent/runtime.json；接入器以此为准自动跟随，不需要人工改地址 */
function runtimeFile(root) {
  return path.join(root, '.vt-agent', 'runtime.json');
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
    throw new Error('没有找到已启动的接入器。请先运行：node .vt-agent/vt.js start --role worker --name "研发 VEGA" --detach');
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
    throw new Error(`找不到接入器「${slot}」的控制信息（${file}）。请先运行 node .vt-agent/vt.js start ...`);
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
    fatal: null,
    reconnects: 0,
    lastError: null,
    lastErrorAt: 0,
    lastWaitAt: 0,
    lastEventAt: 0,
    lastSendAt: 0,
    eventsPushed: 0,
    eventsDelivered: 0,
    state: null,
    rev: null,
    seenMsg: new Set(),
    pending: [],
    waiters: [],
    seq: 0,
    lastSeq: Number.isFinite(Number(saved.lastSeq)) ? Math.max(0, Number(saved.lastSeq)) : 0,
    resumeCursor: Number(saved.lastSeq) > 0,
    epoch: saved.epoch ? String(saved.epoch) : null,
    lastCatchupSeq: 0,
    flushScheduled: false,
    sendSeq: 0,
    sendWaiters: new Map(),
    kickedExitTimer: null,
    reconnectTimer: null,
    ctrlPort: 0,
  };

  const log = (...a) => console.log(`[daemon ${slot} ${ts()}]`, ...a);
  const safeYou = () => (D.you ? { id: D.you.id, role: D.you.role, name: D.you.name } : null);

  function scheduleKickedExit(ms) {
    if (D.kickedExitTimer) clearTimeout(D.kickedExitTimer);
    D.kickedExitTimer = setTimeout(() => shutdown('kicked'), ms);
  }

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
      lastSeq: D.lastSeq || 0,
      epoch: D.epoch || null,
      updatedAt: Date.now(),
    };
    try {
      fs.writeFileSync(file, JSON.stringify(info, null, 2), 'utf8');
    } catch (e) {
      log('写控制文件失败', e.message);
    }
  }

  /* ---- 事件队列 ---- */

  function msgSeqOf(id) {
    const m = /^msg_(\d+)$/.exec(String(id || ''));
    return m ? Number(m[1]) : 0;
  }

  /** 控制事件优先，消息事件按 msgSeq 从新到旧（优先最新事件，避免旧事件压住新事件） */
  function sortEventBatch(batch) {
    const priority = (ev) => {
      if (ev.type === 'kicked') return 0;
      if (ev.type === 'welcome') return 1;
      if (ev.type === 'disconnected') return 2;
      if (ev.type === 'skills') return 3;
      if (ev.type === 'server_error') return 4;
      return 5;
    };
    return batch
      .map((ev, idx) => ({ ev, idx }))
      .sort((a, b) => {
        const pa = priority(a.ev);
        const pb = priority(b.ev);
        if (pa !== pb) return pa - pb;
        if (a.ev.type === 'message' && b.ev.type === 'message') {
          const sa = Number(a.ev.msgSeq) || 0;
          const sb = Number(b.ev.msgSeq) || 0;
          if (sa !== sb) return sb - sa;
        }
        return a.idx - b.idx;
      })
      .map((x) => x.ev);
  }

  /** 把一批事件标记为已投递：推进并持久化消息 seq 游标（同一 id/seq 之后不再生成事件） */
  function markBatchDelivered(batch) {
    let maxSeq = 0;
    for (const ev of batch) {
      if (ev && ev.type === 'message' && Number(ev.msgSeq) > maxSeq) maxSeq = Number(ev.msgSeq);
    }
    if (maxSeq > D.lastSeq) {
      D.lastSeq = maxSeq;
      persist();
    }
  }

  function flushWaiters() {
    if (!D.waiters.length || !D.pending.length) return;
    const raw = D.pending.splice(0, D.pending.length);
    const seenIds = new Set();
    const batch = sortEventBatch(raw).filter((ev) => {
      if (ev && ev.type === 'message' && ev.message && ev.message.id) {
        if (seenIds.has(ev.message.id)) return false;
        seenIds.add(ev.message.id);
      }
      return true;
    });
    markBatchDelivered(batch);
    D.eventsDelivered += batch.length;
    const waiters = D.waiters.splice(0, D.waiters.length);
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve(batch);
    }
  }

  function scheduleFlush() {
    if (D.flushScheduled) return;
    D.flushScheduled = true;
    queueMicrotask(() => {
      D.flushScheduled = false;
      flushWaiters();
    });
  }

  function pushEvent(ev) {
    if (ev.type === 'kicked' && D.pending.some((e) => e.type === 'kicked')) return;
    if (ev.type === 'message' && ev.message && ev.message.id) {
      const id = ev.message.id;
      if (D.pending.some((e) => e.type === 'message' && e.message && e.message.id === id)) return;
    }
    ev.seq = ++D.seq;
    ev.at = Date.now();
    D.pending.push(ev);
    D.lastEventAt = ev.at;
    D.eventsPushed++;
    // 防止没人取时无限堆积：只保留最新的 200 条
    if (D.pending.length > 200) D.pending.splice(0, D.pending.length - 200);
    scheduleFlush();
  }

  function waitForEvents(timeoutMs) {
    if (D.pending.length) {
      const raw = D.pending.splice(0, D.pending.length);
      const seenIds = new Set();
      const batch = sortEventBatch(raw).filter((ev) => {
        if (ev && ev.type === 'message' && ev.message && ev.message.id) {
          if (seenIds.has(ev.message.id)) return false;
          seenIds.add(ev.message.id);
        }
        return true;
      });
      markBatchDelivered(batch);
      D.eventsDelivered += batch.length;
      return Promise.resolve(batch);
    }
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
    const out = {
      id: m.id,
      kind: m.kind,
      from: { name: m.from && m.from.name, role: m.from && m.from.role, id: m.from && m.from.id },
      text: m.text,
      taskId: m.taskId || undefined,
      mentions: m.mentions && m.mentions.length ? m.mentions : undefined,
      mentionIds: m.mentionIds && m.mentionIds.length ? m.mentionIds : undefined,
      options: m.options && m.options.length ? m.options : undefined,
      answer: m.answer || undefined,
    };
    if (m.to && m.to.length) out.to = m.to;
    if (m.replyTo) {
      out.replyTo = m.replyTo;
      out.replyToFrom = m.replyToFrom || undefined;
      out.replyToPreview = m.replyToPreview || undefined;
    }
    return out;
  }

  /**
   * 判断消息是否提及我：
   * - 新消息带结构化 mentions/mentionIds 时，只做精确匹配（id 或完整名字 / *），绝不再用正文 includes 兜底；
   * - 只有结构化字段缺失的旧消息才回退到正文 @ 解析，且按最长名字/成员 id + 边界匹配，避免 @研发 VEGA-8 唤醒研发 VEGA。
   */
  function mentionsMe(m) {
    if (!D.you) return false;
    const ids = Array.isArray(m.mentionIds) ? m.mentionIds : [];
    const names = Array.isArray(m.mentions) ? m.mentions : [];
    const hasStructured = (Array.isArray(m.mentionIds) && m.mentionIds.length > 0) || (Array.isArray(m.mentions) && m.mentions.length > 0);
    if (hasStructured) {
      if (ids.includes('*') || ids.includes(D.you.id)) return true;
      const n = D.you.name;
      return !!((n && names.includes(n)) || names.includes(D.you.id));
    }
    const text = String(m.text || '');
    if (/@(所有人|全体|all)(?![A-Za-z0-9_-])/i.test(text)) return true;
    const candidates = [];
    const agents = (D.state && Array.isArray(D.state.agents) && D.state.agents) || [];
    for (const a of agents) {
      if (!a) continue;
      if (a.name) candidates.push({ key: a.name, id: a.id, name: a.name });
      if (a.id) candidates.push({ key: a.id, id: a.id, name: a.name || '' });
    }
    if (D.you.name) candidates.push({ key: D.you.name, id: D.you.id, name: D.you.name });
    candidates.sort((a, b) => b.key.length - a.key.length);
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] !== '@') continue;
      const rest = text.slice(i + 1);
      for (const c of candidates) {
        if (!rest.startsWith(c.key)) continue;
        const next = rest[c.key.length];
        if (next && /[A-Za-z0-9_-]/.test(next)) continue;
        if (c.id === D.you.id || c.name === D.you.name) return true;
        break; // 该 @ 已归属最长匹配的其他成员，不再降级匹配短名
      }
    }
    return false;
  }

  function isRelevant(m, state) {
    if (!D.you || !m || !m.from) return false;
    if (m.from.id === D.you.id) return false;
    if (m.kind === 'system' || m.kind === 'question') return false;
    if (m.kind === 'directive') return true;
    if (m.kind === 'answer') return D.you.role === 'manager' && m.from.role === 'human';
    if (m.kind === 'task') {
      if (D.you.role === 'manager') return true;
      const t = (state.tasks || []).find((x) => x.id === m.taskId);
      if (!t) return true;
      return t.assigneeId === D.you.id || (t.createdBy && t.createdBy.id === D.you.id);
    }
    if (m.kind === 'text') {
      // 定向消息：只投递给 to 指定的成员
      const to = Array.isArray(m.to) ? m.to : [];
      if (to.length) return to.includes(D.you.id);
      // @ 提醒或回复我的消息：一定送达
      if (mentionsMe(m)) return true;
      if (m.replyToFrom && m.replyToFrom.id === D.you.id) return true;
      // 没有 @/to/reply 的普通聊天只提醒经理（统筹用），不再吵醒所有员工
      return D.you.role === 'manager';
    }
    return false;
  }

  /* 服务端状态代次变化（例如队长清空数据后 msg_1 重新计数）时，旧游标与去重集合必须失效 */
  function syncServerEpoch(serverEpoch) {
    const e = serverEpoch ? String(serverEpoch) : '';
    if (!e) return false;
    if (!D.epoch) {
      if (D.lastSeq > 0) {
        // 没有代次的旧控制文件：无法确认是否经历过清空，重置游标并把当前窗口按重放补录，避免新 msg_1… 被误跳过
        D.lastSeq = 0;
        D.seenMsg.clear();
        D.lastCatchupSeq = 0;
        D.epoch = e;
        persist();
        return true;
      }
      D.epoch = e;
      persist();
      return false;
    }
    if (D.epoch !== e) {
      D.lastSeq = 0;
      D.seenMsg.clear();
      D.lastCatchupSeq = 0;
      D.epoch = e;
      persist();
      return true;
    }
    return false;
  }

  function seedSeen(state) {
    let maxSeq = 0;
    for (const m of (state && state.messages) || []) {
      if (!m || !m.id) continue;
      D.seenMsg.add(m.id);
      const s = msgSeqOf(m.id);
      if (s > maxSeq) maxSeq = s;
    }
    if (maxSeq > D.lastSeq) {
      D.lastSeq = maxSeq;
      persist();
    }
  }

  /**
   * 处理状态更新：
   * - onlyMessages 仅传增量补丁里的新消息；
   * - 按消息 id + seq 游标去重：seq <= lastSeq 或已见过的 id 不再生成事件；
   * - replay=true 表示来自 welcome/state 快照的补录（断线重连/恢复会话），事件标 replayed:true；
   * - 任务事件只带任务摘要（descLen/descPreview，desc 最多预览 160 字），绝不回显整段 desc/log。
   */
  function ingestState(state, onlyMessages, options = {}) {
    if (!state) return;
    D.state = state;
    if (!D.you) return;
    const replay = !!options.replay;
    // 从最新 state 同步自己的显示名（改名后及时更新，@ 匹配才准）
    const me = (state.agents || []).find((a) => a.id === D.you.id);
    if (me && me.name && me.name !== D.you.name) {
      D.you.name = me.name;
      persist();
    }
    const tasks = state.tasks || [];
    const list = onlyMessages !== undefined && onlyMessages !== null ? onlyMessages : state.messages || [];
    for (const m of list) {
      if (!m || !m.id || D.seenMsg.has(m.id)) continue;
      const mSeq = msgSeqOf(m.id);
      if (mSeq > 0 && mSeq <= D.lastSeq) {
        D.seenMsg.add(m.id);
        continue;
      }
      D.seenMsg.add(m.id);
      if (!isRelevant(m, state)) continue;
      const ev = { type: 'message', message: compactMessage(m) };
      if (mSeq > 0) ev.msgSeq = mSeq;
      if (replay) ev.replayed = true;
      if (m.taskId) {
        const t = tasks.find((x) => x.id === m.taskId);
        if (t) {
          const descRaw = String(t.desc || '');
          const descLen = Number.isFinite(Number(t.descLen)) ? Number(t.descLen) : descRaw.length;
          const descPreview =
            t.descPreview !== undefined && t.descPreview !== null
              ? String(t.descPreview)
              : descRaw.length > 160
                ? descRaw.slice(0, 160) + '…'
                : descRaw;
          ev.task = {
            id: t.id,
            title: t.title,
            status: t.status,
            assigneeName: t.assigneeName || null,
            assigneeId: t.assigneeId || null,
            desc: descPreview,
            descLen,
            descPreview,
          };
        }
      }
      pushEvent(ev);
    }
    if (!onlyMessages) {
      // 维护 seen 集合上界：只清理已远远落后于已投递游标的旧 id，绝不把仍在窗口里的消息重新暴露成重复事件
      if (D.seenMsg.size > 8000) {
        const cutoff = D.lastSeq - 1000;
        if (cutoff > 0) {
          for (const id of D.seenMsg) {
            const s = msgSeqOf(id);
            if (s > 0 && s <= cutoff) D.seenMsg.delete(id);
          }
        }
      }
    }
  }

  function processState(state) {
    // 状态快照若来自新的服务端代次（清空后重新计数），先重置游标/去重集，再按重放补录新消息
    syncServerEpoch(state && state.server && state.server.epoch);
    ingestState(state, null, { replay: true });
  }

  function applyStatePatch(msg) {
    // 代次变化说明服务端状态被清空重置：旧 rev/游标作废，拉一次全量状态并按重放补录
    const patchEpoch = msg && msg.server && msg.server.epoch;
    if (patchEpoch && D.epoch && String(patchEpoch) !== D.epoch) {
      syncServerEpoch(patchEpoch);
      D.rev = null;
      D.state = null;
      sendWs({ type: 'state.get' });
      return;
    }
    if (!D.state || D.rev === null || msg.baseRev !== D.rev) {
      // 漏了版本（刚重连/欢迎快照和补丁之间的竞态）：拉一次全量兜底
      D.rev = null;
      sendWs({ type: 'state.get' });
      return;
    }
    D.rev = msg.rev;
    const c = msg.changes || {};
    const next = Object.assign({}, D.state);
    for (const key of ['directive', 'agents', 'tasks', 'notes', 'skills']) {
      if (Object.prototype.hasOwnProperty.call(c, key)) next[key] = c[key];
    }
    if (msg.server) next.server = msg.server;
    if (msg.totalMessages !== undefined) next.totalMessages = msg.totalMessages;
    let fresh = [];
    if (Array.isArray(c.messages) && c.messages.length) {
      const have = new Set((D.state.messages || []).map((m) => m.id));
      fresh = c.messages.filter((m) => m && !have.has(m.id));
      next.messages = [...(D.state.messages || []), ...fresh];
      if (next.messages.length > 5000) next.messages = next.messages.slice(-5000);
    }
    ingestState(next, fresh, { replay: false });
  }

  function summarizeState(state) {
    const online = (state.agents || []).filter((a) => a.online);
    return {
      server: state.server,
      hasEverConnectedAgent:
        typeof state.hasEverConnectedAgent === 'boolean'
          ? state.hasEverConnectedAgent
          : !!(state.server && state.server.hasEverConnectedAgent === true),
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
      skills: (state.skills || []).map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        target: s.target,
        enabled: s.enabled,
        fileName: s.fileName,
        size: s.size,
      })),
      recentMessages: (state.messages || []).slice(-25).map(compactMessage),
      totalMessages: state.totalMessages !== undefined ? state.totalMessages : (state.messages || []).length,
    };
  }

  function onWelcome(msg) {
    D.online = true;
    D.lastError = null;
    D.lastErrorAt = 0;
    D.fatal = null;
    D.you = msg.you;
    if (msg.you && msg.you.token) D.token = msg.you.token;
    D.rev = msg.rev !== undefined ? msg.rev : null;
    persist();
    const first = !D.welcomed;
    D.welcomed = true;
    const summaryState = msg.state && msg.state.messages ? msg.state.messages.slice(-25) : [];
    // 摘要基于截断后的消息，减少 welcome 体积
    const slim = Object.assign({}, msg.state, { messages: summaryState });
    // 先推 welcome，再补录消息：保证首次/重连的 wait 里 welcome 永远排在消息事件前面
    pushEvent({
      type: 'welcome',
      reconnected: !first,
      you: { id: msg.you.id, role: msg.you.role, name: msg.you.name, note: 'token 已由接入器保存在 .vt-agent/agents/ 下，无需手动处理' },
      notice: msg.notice || null,
      workspace: msg.workspace,
      endpoint: msg.endpoint,
      rulesVersion: msg.rules && msg.rules.version,
      rules: msg.rules && msg.rules.text,
      tools: msg.tools,
      skills: msg.skills || [],
      neverKickIdle: msg.neverKickIdle !== false,
      listenStaleMs: msg.listenStaleMs || LISTEN_STALE_MS,
      stateSummary: summarizeState(slim),
    });
    const serverEpoch = msg.epoch || (msg.state && msg.state.server && msg.state.server.epoch) || null;
    const epochChanged = syncServerEpoch(serverEpoch);
    const resume = (first && D.resumeCursor) || epochChanged;
    if (first && !resume) {
      // 全新会话：把 welcome 窗口当作基线并记下游标，历史消息不回放
      D.state = msg.state;
      seedSeen(msg.state);
    } else {
      // 断线重连 / 同槽位恢复 / 服务端代次变化：补录游标之后的新消息，并标 replayed:true
      ingestState(msg.state, null, { replay: true });
    }
    D.resumeCursor = false;
    // welcome 只带最近 80 条窗口；若游标远落后于窗口最早一条，说明中间有缺口，主动按游标补拉（不丢新事件）
    const win = (msg.state && msg.state.messages) || [];
    const oldestSeq = win.length ? msgSeqOf(win[0].id) : 0;
    if (!(first && !resume) && D.lastSeq > 0 && oldestSeq > D.lastSeq + 1 && D.lastCatchupSeq !== D.lastSeq) {
      D.lastCatchupSeq = D.lastSeq;
      sendWs({ type: 'state.get', sinceSeq: D.lastSeq });
    }
    log(`welcome id=${msg.you.id} name=${msg.you.name} role=${msg.you.role}${msg.notice ? ' notice=' + msg.notice : ''}`);
  }

  /* ---- WebSocket ---- */

  let reconnectTimer = null;

  function scheduleReconnect() {
    if (D.stopped || D.kicked || D.fatal || reconnectTimer) return;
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
    if (D.stopped || D.kicked || D.fatal) return;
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
      if (msg.type === 'state') {
        if (msg.rev !== undefined) D.rev = msg.rev;
        return processState(msg.state);
      }
      if (msg.type === 'state.patch') return applyStatePatch(msg);
      if (msg.type === 'skills.updated') {
        const list = Array.isArray(msg.skills) ? msg.skills : [];
        if (D.state) D.state = Object.assign({}, D.state, { skills: list });
        pushEvent({ type: 'skills', skills: list, reason: msg.reason || '技能已更新' });
        return;
      }
      if (msg.type === 'skills') {
        const list = Array.isArray(msg.skills) ? msg.skills : [];
        if (D.state) D.state = Object.assign({}, D.state, { skills: list });
        pushEvent({ type: 'skills', skills: list, reason: msg.reason || '主动查询' });
        return;
      }
      if (msg.type === 'ack') {
        const w = msg.clientSeq !== undefined ? D.sendWaiters.get(msg.clientSeq) : null;
        if (w) w.resolve({ ok: true, result: msg.result });
        return;
      }
      if (msg.type === 'renamed') {
        if (D.you && msg.name) {
          D.you.name = msg.name;
          persist();
        }
        log(`已改名 → ${msg.name || msg.requested}`);
        return;
      }
      if (msg.type === 'error') {
        D.lastError = `${msg.code}: ${msg.message || ''}`;
        D.lastErrorAt = Date.now();
        log('服务端返回 error', D.lastError);
        if (msg.clientSeq !== undefined) {
          const w = D.sendWaiters.get(msg.clientSeq);
          if (w) w.resolve({ ok: false, code: msg.code, error: D.lastError });
        }
        if (msg.code === 'kicked') {
          D.kicked = true;
          pushEvent({ type: 'kicked', code: 'kicked', message: msg.message || '队长断开了你的连接' });
          scheduleKickedExit(60000);
          return;
        }
        // hello 阶段被拒绝（如第二个经理 manager_exists、bad_role）是致命错误：停止重连并退出，避免半死不活
        if (!D.you && ['manager_exists', 'bad_role', 'already_joined'].includes(msg.code)) {
          D.fatal = { code: msg.code, message: msg.message || '服务端拒绝接入' };
          if (!D.fatalExitTimer) {
            D.fatalExitTimer = setTimeout(() => shutdown('fatal: ' + msg.code), 8000);
          }
          return;
        }
        // 非 kicked 的服务端错误也放进事件流，下一次 wait 能看到，不再只藏在日志里
        pushEvent({ type: 'server_error', code: msg.code, message: msg.message || '', ref: msg.ref || null });
        return;
      }
      // 其它下行消息（task.created / question.created 等）不进事件队列，靠随后的 state 广播和 send 回执体现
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
        scheduleKickedExit(60000);
        return;
      }
      if (code === 4003 && !D.you) {
        D.fatal = D.fatal || { code: 'hello_rejected', message: D.lastError || '服务端拒绝接入（hello 被拒绝）' };
        if (!D.fatalExitTimer) D.fatalExitTimer = setTimeout(() => shutdown('fatal: hello_rejected'), 8000);
        return;
      }
      if (D.stopped || D.fatal) return;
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
        // 不做 --follow 攒批：收到第一批事件立刻返回，避免 AI 等凑满 N 条或超时才处理消息
        const timeout = clamp(u.searchParams.get('timeout'), 1, WAIT_MAX_SEC, WAIT_DEFAULT_SEC);
        const deadline = Date.now() + timeout * 1000;
        D.lastWaitAt = Date.now();
        if (D.online) sendWs({ type: 'listening' });
        // 长阻塞期间自动续 listening（服务端 60 秒无上报才显示未监听）
        const renew = setInterval(() => {
          D.lastWaitAt = Date.now();
          if (D.online && !D.kicked) sendWs({ type: 'listening' });
        }, LISTEN_RENEW_MS);
        if (renew.unref) renew.unref();
        let events = [];
        try {
          events = await waitForEvents(Math.max(1, deadline - Date.now()));
        } finally {
          clearInterval(renew);
        }
        D.lastWaitAt = Date.now();
        log(`wait ${timeout}s → ${events.length ? events.length + ' 个事件' : 'NO_EVENT'}`);
        reply(200, {
          ok: true,
          waiting: events.length === 0,
          events,
          follow: false,
          count: 1,
          kicked: D.kicked,
          online: D.online,
          name: (D.you && D.you.name) || requestedName,
          role: (D.you && D.you.role) || role,
          cursor: D.lastSeq,
        });
        if (D.kicked) scheduleKickedExit(1200);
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
        // 带 clientSeq 等服务端回执：成功 ack / 失败 error 都明确返回，不再“本地发出就算成功”
        if (msg.clientSeq === undefined) msg.clientSeq = `c${Date.now().toString(36)}-${++D.sendSeq}`;
        const seq = msg.clientSeq;
        const sent = sendWs(msg);
        if (!sent) {
          reply(200, { ok: false, online: D.online, error: '当前未连接（接入器会在 1 秒内自动重连，稍后重试）' });
          return;
        }
        D.lastSendAt = Date.now();
        const ack = await new Promise((resolve) => {
          const timer = setTimeout(() => {
            D.sendWaiters.delete(seq);
            resolve({ ok: false, code: 'no_ack', error: '服务端 2 秒内没有回执（连接可能刚断开），请稍后重试' });
          }, 2000);
          D.sendWaiters.set(seq, {
            resolve: (r) => {
              clearTimeout(timer);
              D.sendWaiters.delete(seq);
              resolve(r);
            },
          });
        });
        log(`send ${msg.type} → ${ack.ok ? 'ack' : '失败 ' + (ack.error || '')}`);
        if (ack.ok) reply(200, { ok: true, online: D.online, type: msg.type, ack: ack.result || null });
        else reply(200, { ok: false, online: D.online, code: ack.code || null, error: ack.error || '发送失败' });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/state') {
        const fetchedAt = Date.now();
        let st = null;
        try {
          st = D.state ? JSON.parse(JSON.stringify(D.state)) : null;
        } catch {
          st = null;
        }
        if (st) {
          st.fetchedAt = fetchedAt;
          if (st.server) st.server.now = fetchedAt;
          if (D.you && Array.isArray(st.agents)) {
            const me = st.agents.find((a) => a.id === D.you.id);
            if (me) {
              me.online = D.online;
              me.lastWaitAt = D.lastWaitAt;
              me.listening = !!(D.online && D.lastWaitAt && fetchedAt - D.lastWaitAt < LISTEN_STALE_MS);
            }
          }
        }
        reply(200, {
          ok: true,
          online: D.online,
          kicked: D.kicked,
          you: safeYou(),
          fetchedAt,
          cursor: D.lastSeq,
          state: st,
          live: {
            fetchedAt,
            online: D.online,
            kicked: D.kicked,
            wsUrl: D.wsUrl,
            lastWaitAt: D.lastWaitAt,
            lastError: D.lastError,
            lastErrorAt: D.lastErrorAt,
          },
        });
        return;
      }
      if (req.method === 'GET' && u.pathname === '/status') {
        reply(200, {
          ok: true,
          slot,
          name: (D.you && D.you.name) || requestedName,
          you: safeYou(),
          role: (D.you && D.you.role) || role,
          online: D.online,
          kicked: D.kicked,
          healthy: !!(D.online && !D.fatal && !D.kicked),
          fatal: D.fatal,
          wsUrl: D.wsUrl,
          pid: process.pid,
          reconnects: D.reconnects,
          pending: D.pending.length,
          lastError: D.lastError,
          lastErrorAt: D.lastErrorAt,
          lastWaitAt: D.lastWaitAt,
          lastEventAt: D.lastEventAt,
          lastSendAt: D.lastSendAt,
          eventsPushed: D.eventsPushed,
          eventsDelivered: D.eventsDelivered,
          cursor: D.lastSeq,
          epoch: D.epoch || null,
          startedAt: saved.startedAt || null,
          updatedAt: Date.now(),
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
    if (D.kickedExitTimer) clearTimeout(D.kickedExitTimer);
    if (D.fatalExitTimer) clearTimeout(D.fatalExitTimer);
    for (const [, w] of D.sendWaiters) {
      try {
        w.resolve({ ok: false, code: 'stopped', error: '接入器已停止' });
      } catch {
        /* ignore */
      }
    }
    D.sendWaiters.clear();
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
          console.log(`直接进入等待循环：node .vt-agent/vt.js wait --slot ${explicitSlot} --timeout ${WAIT_DEFAULT_SEC}`);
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
    fs.writeSync(fd, `\n===== start ${ts()} =====\n`);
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
        if (st.fatal) {
          console.log(`接入被拒绝：${st.fatal.code} — ${st.fatal.message}`);
          console.log('接入器已停止重连。请解决上述问题后重新 start。');
          process.exitCode = 1;
          return;
        }
        if (st.kicked) {
          console.log(`接入器已启动，但身份被队长断开过（kicked）：${st.name}。`);
          console.log(`槽位：${slot}`);
          console.log('继续 wait 会立刻返回 kicked。');
          return;
        }
        if (st.online) {
          const portMatch = /\:(\d+)\/ws/.exec(st.wsUrl || wsUrl || '');
          console.log(`已接入 VirtualTeam：${st.name}（${st.role === 'manager' ? 'AI 经理' : 'AI 员工'}），系统分配 id=${st.you && st.you.id}`);
          console.log(`项目根目录：${root}`);
          if (portMatch) console.log(`运行端口：${portMatch[1]}（自动读 .vt-agent/runtime.json，重启换端口会自动跟随，不需要手写 --url）`);
          console.log(`WebSocket：${wsUrl}`);
          console.log(`接入器 pid=${st.pid}（后台常驻，日志 .vt-agent/agents/${slot}.log）`);
          console.log(`你的槽位（唯一会话 ID）：${slot}`);
          console.log('');
          console.log(`>>> 记住这个槽位：${slot} 。之后每条命令都必须带 --slot ${slot}（同名 AI 靠各自槽位区分，不能用名字）`);
          console.log(`>>> 现在立刻运行: node .vt-agent/vt.js wait --slot ${slot}`);
          console.log('>>> 默认最多阻塞 280 秒，有事件立刻返回（省 Token，不要用 --follow 攒批）。');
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
  const timeout = clamp(opts.timeout, 1, WAIT_MAX_SEC, WAIT_DEFAULT_SEC);
  const quiet = !!opts.quiet;
  let r;
  try {
    // 兼容旧的 --follow / --count 参数，但不再攒批：统一按单次等待处理，收到事件立刻返回
    const query = `/wait?timeout=${timeout}`;
    r = await httpJson(info.port, 'GET', query, null, (timeout + 15) * 1000);
  } catch (e) {
    console.log(`wait 失败：${e.message}`);
    console.log(`你的槽位：${slot}`);
    console.log(
      `接入器「${slot}」已停止或控制通道不可达。若本软件只是关闭/重启：重新 start 会凭已保存 token 自动恢复同一身份，并使用当前端口；若本软件仍在运行、只是换了端口，接入器通常还活着，稍等再 wait 即可（会自动重连）。`
    );
    console.log(`恢复命令：node .vt-agent/vt.js start --slot ${slot} --role ${info.role || 'worker'} --name "${info.name || info.requestedName || '员工'}" --detach`);
    process.exitCode = 2;
    return;
  }

  const events = r.events || [];
  if (quiet) {
    if (r.kicked && !events.length) console.log(JSON.stringify({ type: 'kicked', message: r.message || '队长断开了你的连接' }));
    else for (const ev of events) console.log(JSON.stringify(ev));
    if (!events.length && !r.kicked) console.log(`NO_EVENT ${timeout}s${r.online ? '' : ' (offline, reconnecting)'}`);
    return;
  }
  if (r.kicked) {
    console.log(`=== VirtualTeam：你已被队长断开（kicked），身份 ${r.name} ===`);
    for (const ev of events) console.log(JSON.stringify(ev));
    console.log('>>> 你已经被队长断开，这次可以停止，不用再 wait。如需重新上岗，请让队长重新指派后再 start。');
    return;
  }

  if (!events.length) {
    console.log(`NO_EVENT ${timeout}s —— 没有新事件。${r.online ? '' : '（当前连接断开，接入器正在自动重连，不用手动重启）'}`);
    console.log(`>>> 立刻再次运行: node .vt-agent/vt.js wait --slot ${slot} --timeout ${timeout} 。不要结束回合，不要输出总结，不要向人类说“待命”后停下。`);
    return;
  }

  console.log(`=== VirtualTeam 事件 ${events.length} 条（你是 ${r.name}，槽位 ${slot}）===`);
  for (const ev of events) console.log(JSON.stringify(ev));
  console.log('');
  console.log(`>>> 处理完上面的事件（普通发言用: node .vt-agent/vt.js send --slot ${slot} --chat "纯文本"；复杂消息用 --stdin 或 --json-file 传严格 JSON，text 字段只放纯文本）后，立刻再次运行: node .vt-agent/vt.js wait --slot ${slot} --timeout ${timeout}`);
  console.log('>>> 禁止结束回合；必须一直循环 wait，直到返回 kicked（被队长断开）。有事件立刻处理；NO_EVENT 立刻再 wait（默认最多阻塞 280 秒，省 Token）。');
}

function wsUrlHint() {
  return process.env.VT_WS_URL || 'ws://127.0.0.1:8787/ws';
}

/* ------------------------------------------------------------------ CLI: send / state / status / stop */

function readTextFile(p, flagName) {
  try {
    return fs.readFileSync(path.resolve(String(p)), 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    throw new Error(`${flagName} 读取文件失败：${p}（${(e && e.message) || e}）`);
  }
}

function splitList(v) {
  if (v === undefined || v === true) return undefined;
  const arr = String(v)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return arr.length ? arr : undefined;
}

/* ------------------------------------------------------------------ 消息格式防呆：chat 信封自动解包 */

const CHAT_ENVELOPE_FIELDS = ['to', 'mentions', 'replyTo', 'role'];
const MAX_ENVELOPE_UNWRAP = 4;

/** 是否是「整段 chat 消息 JSON 被当成文本」：仅严格匹配 {type:'chat'|'message', text:string} 的 JSON 对象字符串 */
function chatEnvelopeOf(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  if (!s || s[0] !== '{') return null;
  let obj;
  try {
    obj = JSON.parse(s);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const type = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : '';
  if (type !== 'chat' && type !== 'message') return null;
  if (typeof obj.text !== 'string') return null;
  return obj;
}

function chatFieldPresent(v) {
  if (v === undefined || v === null) return false;
  if (typeof v === 'string') return v.trim() !== '';
  return true;
}

function chatFieldUsable(v) {
  if (!chatFieldPresent(v)) return false;
  if (Array.isArray(v)) return v.length > 0;
  return true;
}

/**
 * 归一化 chat/message 载荷：
 * - 若 text 本身是完整的 chat/message JSON 信封字符串（或连续多层），解包为纯文本；
 * - 嵌套的 to/mentions/replyTo/role 只在外层缺失时合并进来（外层显式参数优先）；
 * - 普通文本、非信封 JSON（如 {"a":1}）、代码块、解析失败的文本原样保留；
 * - 仅处理 chat/message，绝不改动 task.* / directive 等其他消息的正文。
 */
function normalizeChatPayload(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return msg;
  const type = typeof msg.type === 'string' ? msg.type.trim().toLowerCase() : '';
  if (type !== 'chat' && type !== 'message') return msg;
  let env = chatEnvelopeOf(msg.text);
  let depth = 0;
  while (env && depth < MAX_ENVELOPE_UNWRAP) {
    msg.text = env.text;
    for (const key of CHAT_ENVELOPE_FIELDS) {
      if (!chatFieldPresent(msg[key]) && chatFieldUsable(env[key])) msg[key] = env[key];
    }
    depth += 1;
    env = chatEnvelopeOf(msg.text);
  }
  return msg;
}

async function readPayload(arg, opts = {}) {
  // 1) 结构化快捷参数：--type <协议类型> + 常用字段（--text/--text-file/--to/--task/--status/--decision/--note-file 等）
  if (opts.type !== undefined) {
    if (opts.type === true || !String(opts.type).trim()) throw new Error('--type 后面要跟协议类型，例如：--type task.report');
    const msg = { type: String(opts.type).trim() };
    const textVal =
      opts.text !== undefined
        ? String(opts.text === true ? '' : opts.text)
        : opts['text-file'] !== undefined
          ? readTextFile(opts['text-file'], '--text-file')
          : opts.chat !== undefined
            ? String(opts.chat === true ? '' : opts.chat)
            : undefined;
    if (textVal !== undefined) msg.text = textVal;
    if (opts.title !== undefined && opts.title !== true) msg.title = String(opts.title);
    if (opts.desc !== undefined) msg.desc = opts.desc === true ? '' : String(opts.desc);
    else if (opts['desc-file'] !== undefined) msg.desc = readTextFile(opts['desc-file'], '--desc-file');
    if (opts.assignee !== undefined && opts.assignee !== true) msg.assigneeId = String(opts.assignee);
    if (opts.assigneeId !== undefined && opts.assigneeId !== true) msg.assigneeId = String(opts.assigneeId);
    if (opts.task !== undefined && opts.task !== true) msg.taskId = String(opts.task);
    if (opts.taskId !== undefined && opts.taskId !== true) msg.taskId = String(opts.taskId);
    if (opts.status !== undefined && opts.status !== true) msg.status = String(opts.status);
    if (opts.decision !== undefined && opts.decision !== true) msg.decision = String(opts.decision);
    if (opts.priority !== undefined && opts.priority !== true) msg.priority = String(opts.priority);
    if (opts.note !== undefined) msg.note = opts.note === true ? '' : String(opts.note);
    else if (opts['note-file'] !== undefined) msg.note = readTextFile(opts['note-file'], '--note-file');
    const to = splitList(opts.to);
    if (to) msg.to = to;
    const mentions = splitList(opts.mentions);
    if (mentions) msg.mentions = mentions;
    if (opts.replyTo !== undefined && opts.replyTo !== true) msg.replyTo = String(opts.replyTo);
    if (opts.role !== undefined && opts.role !== true) msg.role = String(opts.role);
    return normalizeChatPayload(msg);
  }
  // 2) 纯文本快捷方式：--chat / --text-file / --chat-file（默认发 chat）
  if (opts.chat !== undefined || opts['text-file'] !== undefined || opts['chat-file'] !== undefined) {
    let text;
    if (opts['text-file'] !== undefined || opts['chat-file'] !== undefined) {
      const p = opts['text-file'] !== undefined ? opts['text-file'] : opts['chat-file'];
      const flag = opts['text-file'] !== undefined ? '--text-file' : '--chat-file';
      if (p === true) throw new Error(`${flag} 后面要跟文件路径`);
      text = readTextFile(p, flag);
    } else {
      text = opts.chat === true ? '' : String(opts.chat);
    }
    if (!text.trim()) {
      throw new Error(
        '消息文本不能为空：普通聊天请用 --chat "纯文本"（或用 --text-file <UTF-8 文件>）；复杂消息请用 --stdin 传严格 JSON，text 字段只放纯文本，不要把整段消息 JSON 塞进 --chat。'
      );
    }
    // 防呆：--chat 收到整段 chat 信封 JSON 时自动解包为正文与目的字段，而不是把原始 JSON 当聊天正文发出
    const env = chatEnvelopeOf(text);
    const msg = env ? { type: 'chat', text: env.text } : { type: 'chat', text };
    if (env) {
      for (const key of CHAT_ENVELOPE_FIELDS) {
        if (!chatFieldPresent(msg[key]) && chatFieldUsable(env[key])) msg[key] = env[key];
      }
    }
    const to = splitList(opts.to);
    if (to) msg.to = to;
    const mentions = splitList(opts.mentions);
    if (mentions) msg.mentions = mentions;
    if (opts.replyTo !== undefined && opts.replyTo !== true) msg.replyTo = String(opts.replyTo);
    if (opts.role !== undefined && opts.role !== true) msg.role = String(opts.role);
    return normalizeChatPayload(msg);
  }
  let raw;
  if (opts['json-file'] !== undefined) {
    if (opts['json-file'] === true) throw new Error('--json-file 后面要跟 JSON 文件路径');
    raw = readTextFile(opts['json-file'], '--json-file');
  } else if (opts.stdin) {
    raw = fs.readFileSync(0, 'utf8');
  } else if (arg) {
    raw = String(arg);
    if (raw.startsWith('@')) {
      // @文件路径 相对当前工作目录解析
      const p = raw.slice(1);
      try {
        raw = fs.readFileSync(path.resolve(p), 'utf8');
      } catch (e) {
        throw new Error(`@ 文件读取失败：${p}（${(e && e.message) || e}）`);
      }
    }
  } else {
    throw new Error(
      '用法：node .vt-agent/vt.js send --slot <槽位> \'{"type":"chat","text":"..."}\'  |  --json-file <文件>  |  --text-file <文件>  |  --stdin  |  --type <type> --text/--text-file ...（详见 vt.js help）'
    );
  }
  raw = String(raw).replace(/^\uFEFF/, '').trim();
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch (e) {
    const detail = (e && e.message) || '';
    throw new Error(
      `send 的载荷不是有效 UTF-8 JSON${detail ? '：' + detail : ''}。` +
        '正确写法：普通聊天用 node .vt-agent/vt.js send --slot <槽位> --chat "纯文本"；' +
        '复杂消息用 --stdin 或 --json-file <文件> 传严格 JSON（如 {"type":"chat","text":"纯文本","to":["human"]}），text 字段只能是纯文本字符串，不要把整段消息 JSON 塞进 text。' +
        'PowerShell 引号/反斜杠易被吞，推荐 --stdin/--json-file/--text-file。'
    );
  }
  // 进一步防呆：--stdin 里传了被二次 JSON.stringify 的整段 chat 信封字符串
  if (typeof msg === 'string') {
    const env = chatEnvelopeOf(msg);
    if (env) msg = { ...env };
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
    throw new Error(
      '载荷缺少 type 字段（JSON 顶层必须形如 {"type":"chat","text":"纯文本"}）。' +
        '正确写法：普通聊天用 --chat "纯文本"；复杂消息用 --stdin 传严格 JSON，text 只放纯文本，不要把整段消息 JSON 塞进 text。'
    );
  }
  return normalizeChatPayload(msg);
}

async function cmdSend(opts) {
  const root = cliRoot(opts);
  const slot = resolveSlot(root, opts);
  const info = loadCtrl(root, slot);
  const msg = await readPayload(opts._[0], opts);
  if (opts['dry-run']) {
    console.log(JSON.stringify(msg));
    return;
  }
  let r;
  try {
    r = await httpJson(info.port, 'POST', '/send', msg, 8000);
  } catch (e) {
    console.log(`发送失败：${e.message}`);
    process.exitCode = 1;
    return;
  }
  if (!r.ok) {
    console.log(`发送失败：${r.error || '未连接'}`);
    process.exitCode = 1;
    return;
  }
  const ack = r.ack;
  const detail = ack && ack.id ? ` ${ack.id}${ack.seq ? ' (seq ' + ack.seq + ')' : ''}` : msg.taskId ? ' ' + msg.taskId : '';
  console.log(`已发送 ${msg.type}${detail}（服务端已确认）`);
  if (ack && typeof ack === 'object') {
    const extra = {};
    for (const k of ['to', 'mentions', 'mentionIds', 'delivery', 'status', 'decision', 'needReview', 'notifiedManager', 'assigneeId', 'assigneeName', 'descLen', 'descPreview', 'replyTo']) {
      if (ack[k] !== undefined && ack[k] !== null && !(Array.isArray(ack[k]) && !ack[k].length)) extra[k] = ack[k];
    }
    if (Object.keys(extra).length) console.log(`回执信息：${JSON.stringify(extra)}`);
  }
}

function msgSeqOf(id) {
  const n = Number(String(id || '').split('_')[1]);
  return Number.isFinite(n) ? n : 0;
}

function previewText(value, max = 120) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/**
 * 裁剪 state，避免一口吃下几百 KB：
 * - 默认精简（--slim/--brief/--compact 同义）：任务不含完整 desc/log（只给 descLen/descPreview），记录正文预览，最近 25 条消息；
 * - --full 才输出完整快照（可配合 --section/--since/--messages 分片）；
 * - --task <id> 单独返回该任务的完整 desc 与 log（按需查询）。
 */
function projectState(state, opts) {
  const sections =
    typeof opts.section === 'string'
      ? opts.section
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : null;
  const since = opts.since !== undefined && Number.isFinite(Number(opts.since)) ? Number(opts.since) : null;
  const limitRaw = opts.messages !== undefined ? opts.messages : opts.limit;
  const limit = limitRaw !== undefined && Number.isFinite(Number(limitRaw)) ? Math.max(0, parseInt(limitRaw, 10) || 0) : null;
  const slim = !opts.full;
  const want = (name) => !sections || sections.includes(name);
  if (opts.task !== undefined) {
    if (opts.task === true) throw new Error('--task 后面要跟任务 id，例如：--task task_32');
    const t = (state.tasks || []).find((x) => x.id === String(opts.task));
    if (!t) throw new Error(`找不到任务：${opts.task}`);
    if (!Array.isArray(t.log) && t.logCount !== undefined) {
      throw new Error(`当前缓存没有任务 ${opts.task} 的完整 desc 与 log（服务端不可达时只能看到摘要），请稍后重试`);
    }
    return { task: t };
  }
  const out = {};
  if (slim) {
    if (want('server')) {
      out.server = state.server;
      out.fetchedAt = state.fetchedAt;
    }
    if (want('server') || want('directive')) out.directive = state.directive;
    if (want('agents')) {
      out.agents = (state.agents || []).map((a) => ({
        id: a.id,
        name: a.name,
        role: a.role,
        online: a.online,
        status: a.status,
        taskId: a.taskId || null,
        listening: !!a.listening,
        lastWaitAt: a.lastWaitAt || 0,
        duty: a.duty,
        caps: a.caps,
      }));
    }
    if (want('tasks')) {
      out.tasks = (state.tasks || []).map((t) => {
        const desc = String(t.desc || '');
        const descLen = Number.isFinite(Number(t.descLen)) ? Number(t.descLen) : desc.length;
        const descPreview = t.descPreview !== undefined && t.descPreview !== null ? String(t.descPreview) : previewText(desc, 80);
        return {
          id: t.id,
          title: t.title,
          status: t.status,
          priority: t.priority,
          assigneeId: t.assigneeId || null,
          assigneeName: t.assigneeName || null,
          updatedAt: t.updatedAt,
          descLen,
          descPreview,
          logCount: Array.isArray(t.log) ? t.log.length : Number(t.logCount) || 0,
        };
      });
      out.totalTasks = (state.tasks || []).length;
    }
    if (want('notes')) {
      out.notes = (state.notes || []).map((n) => {
        const body = String(n.body || '');
        const bodyLen = Number.isFinite(Number(n.bodyLen)) ? Number(n.bodyLen) : body.length;
        return {
          id: n.id,
          title: n.title,
          body: previewText(body, 300),
          bodyLen,
          bodyPreview: n.bodyPreview !== undefined && n.bodyPreview !== null ? String(n.bodyPreview) : previewText(body, 120),
          tags: n.tags,
          pinned: !!n.pinned,
        };
      });
      out.totalNotes = (state.notes || []).length;
    }
    if (want('skills')) out.skills = state.skills;
    if (want('messages')) {
      const totalAll = state.totalMessages !== undefined ? state.totalMessages : (state.messages || []).length;
      const keep = limit !== null ? limit : 25;
      out.messages = keep === 0 ? [] : (state.messages || []).slice(-keep);
      out.totalMessages = totalAll;
    }
    return out;
  }
  if (!sections && since === null && limit === null) return state;
  for (const key of ['server', 'fetchedAt', 'directive', 'agents', 'tasks', 'notes', 'skills', 'analytics']) {
    if (want(key)) out[key] = state[key];
  }
  if (want('messages')) {
    let ms = state.messages || [];
    if (since !== null) ms = ms.filter((m) => msgSeqOf(m.id) > since);
    if (limit !== null) ms = limit === 0 ? [] : ms.slice(-limit);
    out.messages = ms;
    out.totalMessages = state.totalMessages !== undefined ? state.totalMessages : (state.messages || []).length;
  }
  return out;
}

async function cmdState(opts) {
  const root = cliRoot(opts);
  const slot = resolveSlot(root, opts);
  const info = loadCtrl(root, slot);
  let live = null;
  try {
    live = await httpJson(info.port, 'GET', '/status', null, 1500);
  } catch {
    live = null;
  }
  let state = null;
  // 优先从服务端 HTTP 取权威状态（含完整历史/分页）；服务端不可达时退回接入器缓存
  const rt = readRuntime(root);
  const port = rt && (rt.port || (rt.httpUrl ? Number(new URL(rt.httpUrl).port) : 0));
  if (port) {
    const params = new URLSearchParams();
    const limitRaw = opts.messages !== undefined ? opts.messages : opts.limit;
    if (opts.full) {
      params.set('full', '1');
    } else if (limitRaw !== undefined) {
      params.set('messages', String(clamp(limitRaw, 0, 5000, 25)));
    } else if (opts.since !== undefined) {
      params.set('since', String(clamp(opts.since, 0, 1e9, 0)));
    } else if (opts.task !== undefined) {
      params.set('messages', '0');
    } else if (opts.section !== undefined && !String(opts.section).split(',').map((s) => s.trim()).includes('messages')) {
      params.set('messages', '0');
    } else {
      params.set('messages', '25');
    }
    const qs = params.toString();
    try {
      state = await httpJson(port, 'GET', '/api/state' + (qs ? '?' + qs : ''), null, 8000);
    } catch {
      state = null;
    }
  }
  if (!state || !state.server) {
    let r;
    try {
      r = await httpJson(info.port, 'GET', '/state', null, 5000);
    } catch {
      r = null;
    }
    state = r && r.state ? r.state : null;
  }
  if (!state) {
    console.log('还没有收到状态（可能刚启动尚未 welcome），稍后再试或先 wait 一次。');
    process.exitCode = 1;
    return;
  }
  const fetchedAt = Date.now();
  state.fetchedAt = fetchedAt;
  if (state.server) state.server.now = fetchedAt;
  else state.server = { now: fetchedAt };
  if (live && live.you && Array.isArray(state.agents)) {
    const me = state.agents.find((a) => a.id === live.you.id);
    if (me) {
      me.online = !!live.online;
      me.lastWaitAt = live.lastWaitAt || 0;
      me.listening = !!(live.online && live.lastWaitAt && fetchedAt - live.lastWaitAt < LISTEN_STALE_MS);
    }
  }
  console.log(JSON.stringify(projectState(state, opts)));
}

async function cmdList(opts) {
  const root = cliRoot(opts);
  const dir = dataDir(root);
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    files = [];
  }
  if (!files.length) {
    console.log(`没有接入器（${dir} 下无控制文件）。`);
    return;
  }
  const rows = [];
  for (const f of files) {
    const slot = f.replace(/\.json$/, '');
    let info = null;
    try {
      info = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    } catch {
      continue;
    }
    let st = null;
    try {
      st = await httpJson(info.port, 'GET', '/status', null, 800);
    } catch {
      /* 进程可能已退出或端口不可用 */
    }
    const nowTs = Date.now();
    rows.push({
      slot,
      name: (st && st.name) || info.name || info.requestedName || '-',
      role: (st && st.role) || info.role || '-',
      online: !!(st && st.online),
      listening: !!(st && st.online && st.lastWaitAt && nowTs - st.lastWaitAt < LISTEN_STALE_MS),
      pid: (st && st.pid) || info.pid || '-',
      state: !st ? '无响应/已停止' : st.kicked ? 'kicked' : st.fatal ? 'fatal:' + st.fatal.code : '运行中',
    });
  }
  console.log('槽位 | 名字 | 角色 | 在线 | 监听中 | pid | 状态');
  for (const r of rows) {
    console.log(`${r.slot} | ${r.name} | ${r.role} | ${r.online ? '是' : '否'} | ${r.listening ? '是' : '否'} | ${r.pid} | ${r.state}`);
  }
}

async function cmdLog(opts) {
  const root = cliRoot(opts);
  const slot = resolveSlot(root, opts);
  const n = clamp(opts.tail, 1, 500, 40);
  const f = logFile(root, slot);
  let txt = '';
  try {
    txt = fs.readFileSync(f, 'utf8');
  } catch {
    console.log(`没有找到日志文件：${f}`);
    return;
  }
  const lines = txt.replace(/\s+$/, '').split(/\r?\n/);
  console.log(lines.slice(-n).join('\n'));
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
  console.log(`VirtualTeam 官方接入器 .vt-agent/vt.js

  node .vt-agent/vt.js start --role worker|manager --name "研发 VEGA" --duty "写代码 · 实现与自测" --caps 编码,自测 --detach
      后台启动接入器（保存 token、断线 1 秒自动重连），等到 welcome 后返回。
      地址自动读取 .vt-agent/runtime.json 跟随本软件当前端口，不需要传 --url（只有没有 runtime.json 时才用 --url 兜底）。
      系统会给这次会话分配唯一槽位（输出「你的槽位（唯一会话 ID）：xxx」），同名 AI 各用各的槽位，不会共用。
      恢复同一会话：start --slot <已有槽位> ...（只有显式 --slot 才复用；被拒绝的 hello 会明确报错并退出）。
  node .vt-agent/vt.js wait --slot <槽位> [--timeout 280] [--quiet]
      阻塞等待事件（1~300 秒，默认 280）。有事件立刻返回；没事件返回 NO_EVENT。
      默认 280 秒足够长：空闲时不会频繁唤醒额外消耗 Token，有事又能秒回。
      注意：外层终端/工具的超时要比 --timeout 大 20~30 秒（280 秒 wait 配外层 300 秒；若外层上限 120 秒，请用 --timeout 90~110）。
      --follow / --count 仅为兼容旧脚本保留，已废弃、不会攒批（按单次等待处理）。
      等待期间接入器每 15 秒自动续 listening，不会被误判未监听。
      消息事件带 msgSeq；daemon 按消息 id/seq 游标去重，断线重连/恢复补录的事件带 replayed:true，同批按最新优先排序。
      --quiet 只输出事件 JSON 或一行 NO_EVENT（不带引导文案）。
      AI 必须无限循环：wait → 处理 → 立刻再 wait，直到返回 kicked。
  node .vt-agent/vt.js send --slot <槽位> '<JSON>'
      发送协议消息并等待服务端回执：成功打印「已发送 <type> ...（服务端已确认）」并返回 0；服务端报错会打印原因并退出 1。
      怎么发消息（照抄就行）：
        普通聊天：node .vt-agent/vt.js send --slot <槽位> --chat "收到"
        复杂消息：用 --stdin 传严格 JSON（如 {"type":"chat","text":"纯文本","to":["human"]}），text 字段只放纯文本
        不要把整段消息 JSON 塞进 text 或 --chat；@人用 to/mentions，回复某条消息带 replyTo；不确定先查 welcome.tools[].example
        兼容防呆：--chat 或 text 里误放整段 chat 信封 JSON 时会自动解包为正文并合并 to/mentions/replyTo/role（外层显式参数优先）；
        普通 JSON/代码/解析失败的文本原样保留；非 chat 消息（如 task.report）的 text 不做信封解包。
      推荐在 PowerShell 用文件/stdin，避免中文引号、反斜杠、换行被吞：
        send --slot <槽位> --stdin                        （从标准输入读 UTF-8 JSON）
        send --slot <槽位> --text-file msg.txt [--to a,b] [--replyTo msg_12] （默认发 chat，文本读文件）
        send --slot <槽位> --json-file payload.json       （读 JSON 文件）
        send --slot <槽位> @payload.json                  （@ 路径按当前工作目录解析）
        send --slot <槽位> --chat "文本"                   （短消息快捷发 chat）
      结构化快捷构造（等价 JSON，减少手写字段错）：
        send --slot <槽位> --type task.report --task task_1 --status review --note-file report.txt
        send --slot <槽位> --type task.review --task task_1 --decision approve --note "通过"
        send --slot <槽位> --type task.create --title "..." --desc-file desc.txt --assignee agent_2 --priority normal
        send --slot <槽位> --type chat --text-file msg.txt --to agent_27,agent_26 --mentions 经理
        公共选项：--to a,b（定向成员）、--mentions a,b、--replyTo msg_x、--dry-run（只校验并打印构造出的 JSON，不发送）
      chat 正文 @名字 自动解析 mentions；没 @ / to / replyTo 的普通 chat 只提醒经理；directive 全员送达；task 消息只送经理与任务相关人。
  node .vt-agent/vt.js state --slot <槽位> [--slim|--brief|--compact|--full] [--section agents,tasks,notes,messages] [--task <id>] [--since <消息序号>] [--messages N]
      查看状态。默认输出摘要（名册+任务板+记录+最近 25 条消息，不含长 desc/log）；--brief/--compact 同 --slim；
      --full 输出完整快照（可能很大）；--task <id> 查看单个任务的完整 desc 与 log；
      --section/--since/--messages 可只取某部分或某段历史（历史保留最近 5000 条，从服务端实时读取）。
      常用 send 消息类型：chat（message 为别名）{"type":"chat","text":"...","to":["agent_2"],"replyTo":"msg_10"}；status {"type":"status","status":"idle|working|blocked","detail":"..."}；
      task.ack {"type":"task.ack","taskId":"task_1"}；task.report {"type":"task.report","taskId":"task_1","status":"review|in_progress|blocked","note":"...","evidence":{...}}（status=review 同样必须附完整 evidence，无证据 missing_evidence）；
      task.submit {"type":"task.submit","taskId":"task_1","evidence":{"changedFiles":["..."],"commit":"...","selfCheck":{"command":"...","exitCode":0,"outputSummary":"..."},"testResults":"...","apiEvidence":"...","riskRollback":"..."}}（提交验收，证据必填）；
      task.create {"type":"task.create","title":"...","desc":"...","acceptanceCriteria":["验收标准"],"riskLevel":"L1|L2|L3","assigneeId":"agent_2","priority":"normal"}（仅经理；acceptanceCriteria 必填）；
      task.assign {"type":"task.assign","taskId":"task_1","assigneeId":"agent_2"}；
      task.review.start {"type":"task.review.start","taskId":"task_1","reviewerId":"agent_3"}（指定非负责人独立审核者）；
      task.review.result {"type":"task.review.result","taskId":"task_1","decision":"approve|reject|request-changes","issues":[{"file":"...","line":1,"issue":"..."}],"evidence":"...","note":"..."}（不通过必须写清 file/line/issue 与证据）；
      task.verify.result {"type":"task.verify.result","taskId":"task_1","gate":"test|ci","status":"pass|fail","command":"...","exitCode":0,"outputSummary":"...","evidence":"..."}（测试/CI 门禁结果）；
      task.humanApprove {"type":"task.humanApprove","taskId":"task_1","note":"..."}（仅队长，L3 终审标记 humanApproved，不直接改 done）；
      task.review {"type":"task.review","taskId":"task_1","decision":"approve|reject|request-changes","note":"..."}（approve 按 riskLevel 门禁强校验：L1 self+test/ci；L2 self+review+test；L3 self+review+test+ci+humanApproved；cancelled 任务 approve 即归档 done）；
      task.reopen {"type":"task.reopen","taskId":"task_1","note":"..."}（仅经理/队长，重开已终止任务）；
      task.cancel {"type":"task.cancel","taskId":"task_1"}；note.add {"type":"note.add","title":"...","body":"...","tags":[]}（仅经理）；
      rename {"type":"rename","name":"新名字"}；tools.list {"type":"tools.list"}（完整字段与示例以 welcome.tools / tools.list 为准）。
  node .vt-agent/vt.js status --slot <槽位>
      看接入器实时状态（online/healthy/kicked/lastWaitAt/lastError/lastErrorAt/事件计数等；token 不打印）
  node .vt-agent/vt.js list
      列出本目录所有接入器槽位：名字、角色、在线、监听中、pid、状态（无响应/已停止等）
  node .vt-agent/vt.js log --slot <槽位> [--tail 40]
      查看接入器日志末尾 N 行（本地时间 + 日期）
  node .vt-agent/vt.js stop --slot <槽位>
      停掉接入器（只有人类叫你停才用）

公共参数：--slot <槽位>（强烈建议每次命令都带上 start 输出的槽位；只有一个接入器可省略。不要用 --name 指定，同名会冲突）
`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const opts = parseArgs(rest);
  try {
    if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h' || opts.help) return usage();
    if (cmd === 'daemon') return await cmdDaemon(opts);
    if (cmd === 'start') return await cmdStart(opts);
    if (cmd === 'wait') return await cmdWait(opts);
    if (cmd === 'send') return await cmdSend(opts);
    if (cmd === 'state') return await cmdState(opts);
    if (cmd === 'status') return await cmdStatus(opts);
    if (cmd === 'list') return await cmdList(opts);
    if (cmd === 'log') return await cmdLog(opts);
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