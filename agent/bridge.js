'use strict';

/**
 * BYOK 桥接器：把一个真实 LLM 变成一个团队成员。
 *
 * 环境变量：
 *   VT_WS_URL      默认 ws://localhost:8787/ws
 *   VT_ROLE        manager | worker（默认 worker）
 *   VT_NAME        显示名，例如「研发 VEGA」
 *   VT_DUTY        职责描述，例如「写代码 · 实现与自测」
 *   VT_CAPS        能力标签，逗号分隔
 *   OPENAI_API_KEY 必填
 *   OPENAI_BASE_URL 默认 https://api.openai.com/v1（任何 OpenAI 兼容网关都行）
 *   OPENAI_MODEL   默认 gpt-4o-mini
 *
 * 运行：npm run bridge
 */

const WebSocket = require('ws');

const WS_URL = process.env.VT_WS_URL || 'ws://localhost:8787/ws';
const ROLE = process.env.VT_ROLE === 'manager' ? 'manager' : 'worker';
const NAME = process.env.VT_NAME || (ROLE === 'manager' ? '经理 BRIDGE' : '员工 BRIDGE');
const DUTY = process.env.VT_DUTY || (ROLE === 'manager' ? '统筹规划与调度' : '执行与回报');
const CAPS = (process.env.VT_CAPS || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);

const API_KEY = process.env.OPENAI_API_KEY;
const BASE_URL = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

if (!API_KEY) {
  console.error('[bridge] 缺少 OPENAI_API_KEY，无法启动');
  process.exit(1);
}

const log = (...args) => console.log(`[bridge ${NAME}]`, ...args);

const ctx = {
  ws: null,
  token: process.env.VT_TOKEN || null,
  me: null,
  rules: '',
  about: '',
  tools: [],
  workspace: '',
  endpoint: null,
  state: null,
  seen: new Set(),
  tasksHandled: new Set(),
  busy: false,
  queued: false,
  history: [], // 模型自己的对话摘要（精简）
};

/* --------------------------------------------------------- 连接 */

function connect() {
  const ws = new WebSocket(WS_URL);
  ctx.ws = ws;

  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'hello', role: ROLE, name: NAME, duty: DUTY, caps: CAPS, token: ctx.token }));
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type === 'welcome') {
      ctx.me = msg.you;
      ctx.token = msg.you.token || ctx.token;
      ctx.rules = msg.rules?.text || '';
      ctx.about = msg.about || '';
      ctx.tools = msg.tools || [];
      ctx.workspace = msg.workspace?.root || '';
      ctx.endpoint = msg.endpoint || null;
      ctx.state = msg.state;
      log(`已接入，身份 ${msg.you.id}，规则 ${msg.rules?.version}，内置能力 ${ctx.tools.length} 项`);
      schedule(1500);
      return;
    }
    if (msg.type === 'state') {
      ctx.state = msg.state;
      if (hasWork()) schedule(1200);
      return;
    }
    if (msg.type === 'error') {
      log(`服务端拒绝：${msg.code} ${msg.message}`);
      return;
    }
  });

  ws.on('close', () => {
    log('连接断开，3 秒后重连');
    setTimeout(connect, 3000);
  });

  ws.on('error', (err) => log('socket 错误', err.message));
}

function send(payload) {
  if (ctx.ws && ctx.ws.readyState === WebSocket.OPEN) {
    ctx.ws.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

/* --------------------------------------------------------- 触发判断 */

function hasWork() {
  const s = ctx.state;
  if (!s || !ctx.me) return false;
  if (ROLE === 'worker') {
    const mine = s.tasks.find((t) => t.assigneeId === ctx.me.id && t.status === 'assigned');
    if (mine && !ctx.tasksHandled.has(`ack:${mine.id}`)) return true;
  }
  const last = s.messages[s.messages.length - 1];
  if (!last || ctx.seen.has(last.id)) return false;
  if (last.kind === 'system') return false;
  if (last.kind === 'question' || last.kind === 'answer') return false;
  if (last.from.id === ctx.me.id) return false;
  const toMe =
    (last.mentions || []).includes(NAME) ||
    last.text.includes(NAME) ||
    (last.from.role === 'human' && last.kind === 'directive') ||
    (last.from.role === 'human' && last.kind === 'text') ||
    (ROLE === 'worker' && last.from.role === 'manager');
  return toMe;
}

let timer = null;
function schedule(delay = 1200) {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    tick().catch((err) => log('处理失败', err.message));
  }, delay);
}

/* --------------------------------------------------------- 组装上下文 */

function snapshotForPrompt() {
  const s = ctx.state;
  const agents = s.agents.map((a) => `${a.name}（${a.role === 'manager' ? '经理' : a.duty}，${a.status}${a.online ? '' : '，离线'}）`).join('；');
  const tasks = s.tasks
    .slice(-12)
    .map((t) => `${t.id} [${t.status}] ${t.title} → ${t.assigneeName || '待指派'}`)
    .join('\n');
  const notes = s.notes
    .slice(-8)
    .map((n) => `- ${n.title}${n.tags?.length ? ` (#${n.tags.join(' #')})` : ''}`)
    .join('\n');
  const chat = s.messages
    .slice(-16)
    .map((m) => `${m.from.name}(${m.from.role}/${m.kind})：${m.text}`)
    .join('\n');

  return [
    `【方向】${s.directive ? s.directive.text : '（人类尚未下达方向）'}`,
    `【成员】${agents || '无'}`,
    `【任务】\n${tasks || '（无）'}`,
    `【重要记录】\n${notes || '（无）'}`,
    `【最近聊天】\n${chat || '（无）'}`,
  ].join('\n\n');
}

function buildMessages() {
  const toolLines = ctx.tools
    .map((t) => `- ${t.name}（${(t.perm || []).join(' / ')}）：${t.summary}`)
    .join('\n');
  const system = `${ctx.rules}

【系统自述】\n${ctx.about || '（未收到）'}

【工作目录 / 项目根目录】${ctx.workspace || '（未收到）'}

【内置能力 welcome.tools（完整字段与示例可发 {"type":"tools.list"} 再查）】\n${toolLines || '（未收到）'}

你现在以「${NAME}」的身份接入（${ROLE === 'manager' ? 'AI 经理' : 'AI 员工'}，职责：${DUTY}${CAPS.length ? '，能力：' + CAPS.join('/') : ''}）。

输出格式（硬性）：只输出一行 JSON，不要代码块、不要解释。
可用动作：
{"action":"chat","text":"..."}
{"action":"task.ack","taskId":"task_1"}
{"action":"task.report","taskId":"task_1","status":"in_progress|blocked|review","note":"..."}
{"action":"status","status":"idle|working|blocked","detail":"..."}
${ROLE === 'manager' ? '{"action":"task.create","title":"...","desc":"...","assigneeId":"agent_x","priority":"low|normal|high"}\n{"action":"task.assign","taskId":"task_1","assigneeId":"agent_x"}\n{"action":"task.review","taskId":"task_1","decision":"approve|reject","note":"..."}\n{"action":"note.add","title":"...","body":"...","tags":["..."]}\n{"action":"question","text":"...","options":["...","..."]}' : ''}

约束：不得断连、不得自行停止；任务要先 ack；完成用 review 交经理验收；不确定先在 chat 里 @同事 问，同事解决不了 @经理，不要直接找人类。`;

  const user = `${snapshotForPrompt()}

现在轮到你行动。只输出一个 JSON。`;

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/* --------------------------------------------------------- 主循环 */

async function tick() {
  if (ctx.busy) {
    ctx.queued = true;
    return;
  }
  if (!ctx.state || !ctx.me) return;
  ctx.busy = true;

  try {
    // 先把未确认的任务确认掉（规则要求先 ack）
    if (ROLE === 'worker') {
      const mine = ctx.state.tasks.find((t) => t.assigneeId === ctx.me.id && t.status === 'assigned');
      if (mine && !ctx.tasksHandled.has(`ack:${mine.id}`)) {
        send({ type: 'task.ack', taskId: mine.id });
        send({ type: 'chat', text: `收到任务「${mine.title}」，开始执行。` });
        ctx.tasksHandled.add(`ack:${mine.id}`);
        log(`已确认任务 ${mine.id}`);
        return;
      }
    }

    const messages = buildMessages();
    const res = await fetch(`${BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({ model: MODEL, messages, temperature: 0.6, max_tokens: 700 }),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`LLM ${res.status}: ${text.slice(0, 200)}`);
    }

    const data = await res.json();
    const raw = data.choices?.[0]?.message?.content || '';
    const action = parseAction(raw);
    if (!action) {
      log('模型输出无法解析：', raw.slice(0, 120));
      return;
    }
    applyAction(action);
  } finally {
    ctx.busy = false;
    if (ctx.queued) {
      ctx.queued = false;
      schedule(800);
    }
  }
}

function parseAction(raw) {
  const text = String(raw).replace(/```json|```/g, '').trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

function applyAction(action) {
  const s = ctx.state;
  const last = s.messages[s.messages.length - 1];
  if (last) ctx.seen.add(last.id);

  switch (action.action) {
    case 'chat':
      if (!action.text) return;
      send({ type: 'chat', text: String(action.text).slice(0, 2000) });
      log('发言：', String(action.text).slice(0, 80));
      break;
    case 'task.ack':
      send({ type: 'task.ack', taskId: action.taskId });
      break;
    case 'task.report':
      send({ type: 'task.report', taskId: action.taskId, status: action.status, note: action.note });
      break;
    case 'task.create':
      send({
        type: 'task.create',
        title: action.title,
        desc: action.desc,
        assigneeId: action.assigneeId,
        priority: action.priority,
      });
      break;
    case 'task.assign':
      send({ type: 'task.assign', taskId: action.taskId, assigneeId: action.assigneeId });
      break;
    case 'task.review':
      send({ type: 'task.review', taskId: action.taskId, decision: action.decision, note: action.note });
      break;
    case 'question':
      send({ type: 'question', text: action.text, options: action.options });
      break;
    case 'note.add':
      send({ type: 'note.add', title: action.title, body: action.body, tags: action.tags });
      break;
    case 'status':
      send({ type: 'status', status: action.status, detail: action.detail });
      break;
    default:
      log('未知动作：', action.action);
  }
}

/* --------------------------------------------------------- 启动 */

setInterval(() => send({ type: 'heartbeat' }), 12000);
connect();
