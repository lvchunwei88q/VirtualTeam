'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { spawn } = require('node:child_process');

const ws = require('./ws');
const store = require('./store');
const skills = require('./skills');
const persist = require('./persist');
const RULES = require('./rules');
const CAPS = require('./capabilities');
const runtime = require('./runtime');

const ROOT = runtime.projectRoot;
const PUBLIC = runtime.publicDir;
const HOST = process.env.HOST || '127.0.0.1';
const PREFERRED_PORT = Number(process.env.PORT || process.env.VT_PORT || 0) || 8787;

const runtimeInfo = () => ({
  projectRoot: runtime.projectRoot,
  wsUrl: runtime.wsUrl(),
  httpUrl: runtime.httpUrl(),
});

/**
 * 把官方接入器 vt.js 放到 <项目根目录>/.vt-agent/vt.js（与保存数据、接入器数据同一个文件夹）。
 * 打包形态取热更新目录 .vt-agent/app/vt.js；开发形态取仓库里的 agent/vt.js。内容不同才重写。
 */
function materializeAgentFiles() {
  let buf = null;
  try {
    buf = fs.readFileSync(runtime.vtSourceFile);
  } catch {
    return [];
  }
  const target = path.join(runtime.vtDir, 'vt.js');
  try {
    if (fs.existsSync(target) && fs.readFileSync(target).equals(buf)) return [];
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buf);
    return ['.vt-agent/vt.js'];
  } catch (e) {
    console.error('[agent] 释放接入器失败', e.message);
    return [];
  }
}

function readVersion() {
  if (runtime.packaged) {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(runtime.appDir, 'version.json'), 'utf8'));
      if (meta && meta.version) return meta.version;
    } catch {
      /* ignore */
    }
  }
  try {
    return fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  } catch {
    return '0.0.0.0';
  }
}

/** 读取启动器的热更新检查结果（.vt-agent/update-status.json），给 /api/health 用 */
function readUpdateStatus() {
  try {
    return JSON.parse(fs.readFileSync(path.join(runtime.vtDir, 'update-status.json'), 'utf8'));
  } catch {
    return null;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';

  // 始终从当前 publicDir 读取（打包形态就是可热更新的 .vt-agent/app/public）；
  // 每次请求现读磁盘，热更新替换 app/ 后页面马上生效，不做进程内嵌缓存。
  const file = path.join(PUBLIC, path.normalize(rel).replace(/^([/\\])+/, ''));
  const relCheck = path.relative(PUBLIC, file);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  });
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new store.RuleError('too_large', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new store.RuleError('bad_json', '请求体必须是 JSON'));
      }
    });
    req.on('error', reject);
  });
}

/* ------------------------------------------------------------ 图片上传与同源读取 */

// 仅接受真实图片魔数：类型与扩展名由文件头决定，不信任客户端声明的 Content-Type（拒绝 SVG/HTML/可执行/伪装类型）
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MiB；写入 .vt-agent/uploads（运行时目录，不入库、不进 release）
const UPLOAD_DIR = path.join(runtime.vtDir, 'uploads');
const IMAGE_TYPES = {
  png: { mime: 'image/png' },
  jpg: { mime: 'image/jpeg' },
  jpeg: { mime: 'image/jpeg' },
  gif: { mime: 'image/gif' },
  webp: { mime: 'image/webp' },
};
// 只服务上传接口自己生成的文件名：随机 UUID v4 + 图片白名单扩展名
const UPLOAD_NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|jpeg|gif|webp)$/;
const UNSUPPORTED_IMAGE = { ok: false, error: 'unsupported_type', message: '仅支持 PNG / JPEG / GIF / WebP 图片' };

/** 按文件头魔数识别图片；前缀不足 12 字节且暂未命中返回 'need_more'，非白名单类型返回 null */
function sniffImage(buf) {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (buf.length >= 6) {
    const head6 = buf.subarray(0, 6).toString('latin1');
    if (head6 === 'GIF87a' || head6 === 'GIF89a') return { ext: 'gif', mime: 'image/gif' };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return buf.length < 12 ? 'need_more' : null;
}

function methodNotAllowed(res, allow) {
  res.setHeader('Allow', allow);
  return json(res, 405, { ok: false, error: 'method_not_allowed', message: `仅支持 ${allow}` });
}

// 上传提前拒绝（413/415/400）时：先回 JSON，再排空丢弃剩余请求体，不能立刻 destroy/Connection: close，
// 否则客户端仍在上传时连接被复位，fetch/http.request 会报 ECONNRESET 而拿不到约定的 JSON。
// 为防止恶意超大流长期占用连接：排空超过 32MB 或 5 秒仍未结束则强制断开。
const MAX_REJECT_DRAIN_BYTES = 32 * 1024 * 1024;
const REJECT_DRAIN_TIMEOUT_MS = 5000;

function rejectAndDrain(req, res, status, payload) {
  let settled = false;
  let drained = 0;
  let timer = null;
  const settle = () => {
    if (settled) return;
    settled = true;
    if (timer) clearTimeout(timer);
  };
  const abort = () => {
    if (settled) return;
    settle();
    const sock = res.socket;
    if (sock && !sock.destroyed) sock.destroy();
  };
  json(res, status, payload);
  if (req.readableEnded) return;
  req.on('data', (chunk) => {
    drained += chunk.length;
    if (drained > MAX_REJECT_DRAIN_BYTES) abort();
  });
  req.once('end', settle);
  req.once('error', settle);
  req.once('aborted', settle);
  req.once('close', settle);
  timer = setTimeout(abort, REJECT_DRAIN_TIMEOUT_MS);
  if (timer.unref) timer.unref();
  req.resume();
}

/**
 * POST /api/upload：原始二进制请求体（非 multipart、非 JSON），上限 5 MiB。
 * 流式累计字节：识别到图片魔数后才落盘；超限/类型不符/中途断开都会停止写入并删除半成品。
 */
function handleUpload(req, res) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES) {
    rejectAndDrain(req, res, 413, { ok: false, error: 'too_large', message: '图片不能超过 5MB' });
    return;
  }

  let head = Buffer.alloc(0); // 类型识别前的前缀缓冲（最多 12 字节）
  let total = 0;
  let kind = null;
  let target = null; // 已落盘的文件路径（失败/中断时删除）
  let out = null;
  let done = false;

  const cleanup = () => {
    if (out) {
      try { out.destroy(); } catch { /* ignore */ }
      out = null;
    }
    if (target) {
      const file = target;
      target = null;
      try { fs.unlinkSync(file); } catch { /* ignore */ }
    }
  };

  const fail = (status, payload) => {
    if (done) return;
    done = true;
    cleanup();
    try {
      rejectAndDrain(req, res, status, payload);
    } catch { /* 响应已断开，忽略 */ }
  };

  const startFile = () => {
    try {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    } catch {
      fail(500, { ok: false, error: 'internal', message: '无法创建附件目录' });
      return false;
    }
    target = path.join(UPLOAD_DIR, `${crypto.randomUUID()}.${kind.ext}`);
    out = fs.createWriteStream(target, { flags: 'wx' });
    out.on('error', () => fail(500, { ok: false, error: 'internal', message: '写入附件失败' }));
    return true;
  };

  const write = (chunk) => {
    if (out.write(chunk)) return;
    req.pause();
    out.once('drain', () => req.resume());
  };

  req.on('data', (chunk) => {
    if (done) return;
    total += chunk.length;
    if (total > MAX_UPLOAD_BYTES) {
      fail(413, { ok: false, error: 'too_large', message: '图片不能超过 5MB' });
      return;
    }
    if (kind) {
      write(chunk);
      return;
    }
    head = Buffer.concat([head, chunk]);
    const detected = sniffImage(head);
    if (detected === null) {
      fail(415, UNSUPPORTED_IMAGE);
      return;
    }
    if (detected === 'need_more') return;
    kind = detected;
    if (!startFile()) return;
    const prefix = head;
    head = Buffer.alloc(0);
    write(prefix);
  });

  req.on('end', () => {
    if (done) return;
    if (!kind) {
      if (!head.length) {
        fail(400, { ok: false, error: 'empty_body', message: '请求体为空' });
        return;
      }
      const detected = sniffImage(head);
      if (!detected || detected === 'need_more') {
        fail(415, UNSUPPORTED_IMAGE);
        return;
      }
      kind = detected;
      if (!startFile()) return;
      write(head);
      head = Buffer.alloc(0);
    }
    const finishing = out;
    const payload = { ok: true, url: `/api/files/${path.basename(target)}`, mime: kind.mime, size: total };
    finishing.end(() => {
      if (done) return;
      done = true;
      out = null;
      target = null; // 正常完成，保留文件
      json(res, 200, payload);
    });
  });

  req.on('error', () => fail(400, { ok: false, error: 'bad_request', message: '请求读取失败' }, false));
  req.on('aborted', () => {
    if (done) return;
    done = true;
    cleanup();
  });
  res.on('close', () => {
    if (done) return;
    done = true;
    cleanup();
  });
}

/** GET/HEAD /api/files/<uuid>.<ext>：只读上传目录内的白名单图片，失败一律 404 */
function handleFileRequest(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
  let name;
  try {
    name = decodeURIComponent(url.pathname.slice('/api/files/'.length));
  } catch {
    return json(res, 404, { ok: false, error: 'not_found' });
  }
  if (!UPLOAD_NAME_RE.test(name)) return json(res, 404, { ok: false, error: 'not_found' });
  const info = IMAGE_TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()];
  if (!info) return json(res, 404, { ok: false, error: 'not_found' });

  const file = path.join(UPLOAD_DIR, name);
  const rel = path.relative(UPLOAD_DIR, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return json(res, 404, { ok: false, error: 'not_found' });

  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch {
    return json(res, 404, { ok: false, error: 'not_found' });
  }
  if (!stat.isFile()) return json(res, 404, { ok: false, error: 'not_found' });

  res.writeHead(200, {
    'Content-Type': info.mime,
    'Content-Length': String(stat.size),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, max-age=31536000, immutable',
    'Content-Disposition': `inline; filename="${name}"`,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file);
  stream.on('error', () => {
    if (!res.headersSent) json(res, 500, { ok: false, error: 'internal' });
    else res.destroy();
  });
  stream.pipe(res);
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

  // 图片上传（原始二进制，不走 readBody 的 2MB JSON 限制）与同源只读访问
  if (url.pathname === '/api/upload') {
    if (req.method !== 'POST') return methodNotAllowed(res, 'POST');
    return handleUpload(req, res);
  }
  if (url.pathname.startsWith('/api/files/')) return handleFileRequest(req, res, url);

  // Skill 技能管理（.vt-agent/skills/ 统一存储；JSON 请求走 readBody）
  if (url.pathname === '/api/skills') {
    if (req.method === 'GET') return json(res, 200, { ok: true, skills: skills.getAll() });
    if (req.method === 'POST') {
      const body = await readBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json(res, 400, { ok: false, error: 'bad_json', message: '请求体必须是 JSON 对象' });
      }
      const skill = skills.addSkill({
        fileName: body.fileName,
        name: body.name,
        target: body.target,
        content: body.content,
      });
      ws.broadcastState();
      ws.notifySkillsChanged('新增技能');
      return json(res, 200, { ok: true, skill });
    }
    return methodNotAllowed(res, 'GET, POST');
  }
  if (url.pathname.startsWith('/api/skills/')) {
    const skillId = url.pathname.slice('/api/skills/'.length);
    if (!/^skill_\d+$/.test(skillId)) return json(res, 404, { ok: false, error: 'not_found', message: '找不到该技能' });
    if (req.method === 'PATCH') {
      const body = await readBody(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json(res, 400, { ok: false, error: 'bad_json', message: '请求体必须是 JSON 对象' });
      }
      const patch = {};
      for (const key of ['enabled', 'target', 'name']) {
        if (Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key];
      }
      const skill = skills.updateSkill(skillId, patch);
      ws.broadcastState();
      ws.notifySkillsChanged('更新技能');
      return json(res, 200, { ok: true, skill });
    }
    if (req.method === 'DELETE') {
      skills.deleteSkill(skillId);
      ws.broadcastState();
      ws.notifySkillsChanged('删除技能');
      return json(res, 200, { ok: true });
    }
    return methodNotAllowed(res, 'PATCH, DELETE');
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    const s = store.publicState({ messageLimit: 0 });
    return json(res, 200, {
      ok: true,
      version: readVersion(),
      rulesVersion: RULES.VERSION,
      uptimeMs: Date.now() - s.server.startedAt,
      agents: s.agents.length,
      online: s.agents.filter((a) => a.online).length,
      tasks: s.tasks.length,
      notes: s.notes.length,
      skills: s.skills.length,
      totalMessages: s.totalMessages,
      port: runtime.ctx.port,
      httpUrl: runtime.httpUrl(),
      wsUrl: runtime.wsUrl(),
      projectRoot: runtime.projectRoot,
      packaged: runtime.packaged,
      appDir: runtime.appDir,
      update: readUpdateStatus(),
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/shutdown') {
    json(res, 200, { ok: true });
    setTimeout(() => shutdown(0), 120);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/state') {
    const opts = {};
    const full = url.searchParams.get('full') === '1';
    const msgLimit = url.searchParams.get('messages');
    const since = url.searchParams.get('since');
    if (!full) {
      if (msgLimit !== null && Number.isFinite(Number(msgLimit))) opts.messageLimit = Math.max(0, parseInt(msgLimit, 10) || 0);
      if (since !== null && Number.isFinite(Number(since))) opts.sinceSeq = Number(since);
    }
    return json(res, 200, store.publicState(opts));
  }

  // 聊天历史分页（服务端保留完整历史，前端/CLI 按需取更早消息；?before=msg_123&limit=100）
  if (req.method === 'GET' && url.pathname === '/api/messages') {
    const all = store.state.messages;
    const before = url.searchParams.get('before');
    const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') || '100', 10) || 100));
    let end = all.length;
    if (before) {
      const idx = all.findIndex((m) => m.id === before);
      if (idx >= 0) end = idx;
    }
    const start = Math.max(0, end - limit);
    return json(res, 200, {
      messages: all.slice(start, end),
      totalMessages: all.length,
      hasMore: start > 0,
      nextBefore: start > 0 && all[start] ? all[start].id : null,
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/rules')
    return json(res, 200, { version: RULES.VERSION, text: RULES.text(runtimeInfo()) });

  if (req.method === 'GET' && url.pathname === '/api/tools')
    return json(res, 200, {
      about: CAPS.about(runtimeInfo()),
      workspace: { root: runtime.projectRoot },
      endpoint: { ws: runtime.wsUrl(), http: runtime.httpUrl(), port: runtime.ctx.port },
      tools: CAPS.TOOLS,
      cards: CAPS.ROLE_CARDS,
      rulesVersion: RULES.VERSION,
    });

  if (req.method === 'GET' && url.pathname === '/api/save-info') {
    return json(res, 200, {
      saved: persist.meta(),
      autoSaveMs: persist.AUTO_SAVE_MS,
      file: '.vt-agent/state.json',
    });
  }

  return json(res, 404, { ok: false, error: 'not_found' });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      if (err instanceof skills.SkillError) return json(res, err.status, { ok: false, error: err.code, message: err.message });
      if (err instanceof store.RuleError) return json(res, 400, { ok: false, error: err.code, message: err.message });
      console.error('[api] 失败', err);
      json(res, 500, { ok: false, error: 'internal' });
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end('Method Not Allowed');
    return;
  }
  serveStatic(req, res, url.pathname);
});

ws.attach(server);

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) out.push(item.address);
    }
  }
  return out;
}

/** 在 server 上尝试监听 port；成功 resolve，被占用 reject(code=EADDRINUSE) */
function tryListen(port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, HOST);
  });
}

/** 端口不固定：优先用 PORT/VT_PORT 指定值，否则从 8787 起找第一个空闲端口（最多试 200 个） */
async function listenAuto() {
  for (let port = PREFERRED_PORT; port < PREFERRED_PORT + 200; port += 1) {
    try {
      await tryListen(port);
      return port;
    } catch (err) {
      if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') throw err;
    }
  }
  throw new Error(`端口 ${PREFERRED_PORT}~${PREFERRED_PORT + 199} 都被占用，可用环境变量 PORT 指定其他端口`);
}

/** 运行日志同时写到控制台与 .vt-agent/app.log，方便排查 */
function writeAppLog(text) {
  try {
    console.log(`[app] ${text}`);
  } catch {
    /* ignore */
  }
  try {
    fs.mkdirSync(runtime.vtDir, { recursive: true });
    fs.appendFileSync(path.join(runtime.vtDir, 'app.log'), `[${new Date().toISOString()}] ${text}\n`, 'utf8');
  } catch {
    /* ignore */
  }
}

let shuttingDown = false;

/** 关闭服务并退出进程：退出前把当前状态保存到 .vt-agent/state.json（清空后的空团队不写） */
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  persist.stopAutoSave();
  try {
    if (store.hasContent()) {
      const saved = persist.save({ reason: 'shutdown' });
      if (runtime.packaged) writeAppLog(`退出前保存 · ${saved.messageCount} 条聊天 · ${saved.taskCount} 个任务 · ${saved.noteCount} 条记录 · ${saved.agentCount} 位成员`);
    }
  } catch (e) {
    console.error('[persist] 退出前保存失败', e.message);
    if (runtime.packaged) writeAppLog(`退出前保存失败：${e.message}`);
  }
  try {
    server.close();
  } catch {
    /* ignore */
  }
  setTimeout(() => process.exit(code), 150);
}

/**
 * 打包 exe 只做服务器 + H5 服务器：启动后用系统默认浏览器打开 H5 页面（普通浏览器标签页，不是独立 app 窗口），
 * 页面也可以在 VS Code 或其他浏览器里直接访问该地址；关闭页面不会退出服务。设 VT_NO_OPEN=1 可不自动打开。
 */
function openBrowserTab(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (e) {
    writeAppLog(`打开默认浏览器失败：${e.message}`);
  }
}

/** 把本次运行的端口与地址写进 .vt-agent/runtime.json：官方接入器重连时会自动读取它跟随新端口 */
function writeRuntimeFile(port, version) {
  try {
    fs.mkdirSync(runtime.vtDir, { recursive: true });
    const payload = {
      app: 'VirtualTeam',
      version,
      pid: process.pid,
      host: HOST,
      port,
      httpUrl: runtime.httpUrl(),
      wsUrl: runtime.wsUrl(),
      projectRoot: runtime.projectRoot,
      appDir: runtime.appDir,
      startedAt: Date.now(),
    };
    fs.writeFileSync(path.join(runtime.vtDir, 'runtime.json'), JSON.stringify(payload, null, 2), 'utf8');
  } catch (e) {
    console.error('[runtime] 写入 .vt-agent/runtime.json 失败', e.message);
  }
}

// 启动时初始化 Skill 技能目录（首次解压两个默认技能；已有索引直接加载）
try {
  skills.init();
} catch (e) {
  console.error('[skills] 初始化失败：' + e.message);
}

// 启动时自动恢复上次保存的唯一状态（.vt-agent/state.json；兼容旧 snapshot.json）
let restoredMeta = null;
try {
  const saved = persist.read();
  if (saved) {
    store.loadState(saved);
    restoredMeta = persist.metaOf(saved);
  }
} catch (e) {
  console.error('[persist] 读取保存状态失败：' + e.message);
}

listenAuto()
  .then((port) => {
    runtime.setEndpoint(HOST, port);
    const version = readVersion();
    writeRuntimeFile(port, version);
    const gi = runtime.ensureGitignore();
    const agentFiles = materializeAgentFiles();
    const autoMinutes = Math.max(1, Math.round(persist.AUTO_SAVE_MS / 60000));
    persist.startAutoSave({
      onSaved: (m) => {
        if (runtime.packaged) {
          writeAppLog(`自动保存 · ${m.messageCount} 条聊天 · ${m.taskCount} 个任务 · ${m.noteCount} 条记录 · ${m.agentCount} 位成员`);
        }
      },
      onError: (e) => {
        console.error('[persist] 自动保存失败', e.message);
        if (runtime.packaged) writeAppLog(`自动保存失败：${e.message}`);
      },
    });
    const lines = [
      '',
      '  ╭──────────────────────────────────────────────╮',
      `  │  VirtualTeam · ${version.padEnd(29)} │`,
      '  ╰──────────────────────────────────────────────╯',
      '',
      `  控制台      ${runtime.httpUrl()}`,
      ...(HOST === '0.0.0.0' ? lanAddresses().map((ip) => `  局域网      http://${ip}:${port}`) : []),
      `  WebSocket   ${runtime.wsUrl()}`,
      `  项目根目录  ${runtime.projectRoot}`,
      `  规则版本    ${RULES.VERSION}`,
      `  运行目录    ${runtime.vtDir}`,
      `  业务代码    ${runtime.appDir}${runtime.packaged ? '（可热更新：server.cjs + public/ + vt.js）' : '（仓库源码）'}`,
      `  运行端口    ${port}（已写入 .vt-agent/runtime.json，接入器重连会自动跟随）`,
      `  保存文件    ${path.relative(runtime.projectRoot, persist.FILE)}（每 ${autoMinutes} 分钟自动保存，可手动保存/清空；保存即覆盖）`,
      `  上次保存    ${restoredMeta ? `已恢复 ${restoredMeta.messageCount} 条聊天、${restoredMeta.taskCount} 个任务、${restoredMeta.noteCount} 条记录、${restoredMeta.agentCount} 位成员` : '暂无（首次保存后下次启动自动恢复）'}`,
      ...(runtime.packaged ? [`  Git 排除    .gitignore ${gi === 'created' ? '已创建' : gi === 'updated' ? '已更新' : '已包含'}（仅排除 .vt-agent/）`] : []),
      `  接入器      .vt-agent/vt.js${agentFiles.length ? ' 已释放/更新' : ' 已就绪'}`,
      '',
      '  等待 AI 连接。Ctrl+C 结束（会先保存当前状态再退出）；关闭浏览器页面不会停服务器',
      '',
    ];
    console.log(lines.join('\n'));
    const upd = readUpdateStatus();
    if (runtime.packaged) {
      writeAppLog(`启动 ${version} · ${runtime.httpUrl()} · 项目根目录 ${runtime.projectRoot}${upd && upd.message ? ' · 更新：' + upd.message : ''}`);
    }

    // 打包 exe 只做服务器 + H5 服务器：自动用默认浏览器打开页面（可在浏览器或 VS Code 里访问同一地址）；
    // 关掉页面不会退出服务；要停止服务用页面「保存 → 停止服务器」或任务管理器结束 VirtualTeam.exe
    if (runtime.packaged && !process.env.VT_NO_OPEN) {
      openBrowserTab(runtime.httpUrl());
    }
  })
  .catch((err) => {
    console.error('[server] 启动失败：', err.message);
    if (runtime.packaged) writeAppLog(`[server] 启动失败：${err.message}`);
    process.exit(1);
  });

process.on('SIGINT', () => {
  console.log('\n[server] 收到中断，保存当前状态后退出。');
  shutdown(0);
});
process.on('SIGTERM', () => shutdown(0));
