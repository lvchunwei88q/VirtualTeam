'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { URL } = require('node:url');
const { spawn } = require('node:child_process');

const ws = require('./ws');
const store = require('./store');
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

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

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
