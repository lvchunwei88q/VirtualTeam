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

// 打包时由 scripts/build.js 生成的静态资源内嵌表（index.html / styles.css / app.js / 图标）
// 存在则优先用它，开发模式没有这个文件时走 public/ 目录
let EMBEDDED = null;
try {
  // eslint-disable-next-line global-require
  EMBEDDED = require('./embedded.cjs');
} catch {
  EMBEDDED = null;
}

const ROOT = runtime.projectRoot;
const PUBLIC = path.join(ROOT, 'public');
const HOST = process.env.HOST || '127.0.0.1';
const PREFERRED_PORT = Number(process.env.PORT || process.env.VT_PORT || 0) || 8787;

const runtimeInfo = () => ({
  projectRoot: runtime.projectRoot,
  wsUrl: runtime.wsUrl(),
  httpUrl: runtime.httpUrl(),
});

/**
 * 把官方接入器 vt.js 放到 <项目根目录>/.vt-agent/vt.js（与保存数据、接入器数据同一个文件夹）。
 * 打包形态取内嵌副本；开发形态取仓库里的 agent/vt.js。内容不同才重写。
 */
function materializeAgentFiles() {
  let buf = null;
  if (EMBEDDED && EMBEDDED.files && EMBEDDED.files['/agent/vt.js']) {
    buf = Buffer.from(EMBEDDED.files['/agent/vt.js'], 'base64');
  } else {
    try {
      buf = fs.readFileSync(path.join(__dirname, '..', 'agent', 'vt.js'));
    } catch {
      return [];
    }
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
  if (EMBEDDED && EMBEDDED.version) return EMBEDDED.version;
  try {
    return fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  } catch {
    return '0.0.0.0';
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

  // 打包形态：用内嵌资源
  if (EMBEDDED && EMBEDDED.files && EMBEDDED.files[rel]) {
    const buf = Buffer.from(EMBEDDED.files[rel], 'base64');
    res.writeHead(200, {
      'content-type': MIME[path.extname(rel).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store',
      'content-length': buf.length,
    });
    res.end(buf);
    return;
  }

  const file = path.join(PUBLIC, path.normalize(rel).replace(/^([/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) {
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
    });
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

/** 打包形态没有命令行黑窗：把启动信息/错误记到 .vt-agent/app.log，方便排查 */
function writeAppLog(text) {
  try {
    fs.mkdirSync(runtime.vtDir, { recursive: true });
    fs.appendFileSync(path.join(runtime.vtDir, 'app.log'), `[${new Date().toISOString()}] ${text}\n`, 'utf8');
  } catch {
    /* ignore */
  }
}

let appWindow = null;
let shuttingDown = false;
let windowMode = false;
let humanClients = 0;
let humanHelloLogged = false;
let humanCloseTimer = null;
const WINDOW_CLOSE_GRACE_MS = 5000;

/**
 * 打包 exe 的窗口生命周期：Windows 上 Edge 的启动进程有时会立刻退出（把窗口交接给已有浏览器进程），
 * 所以不能用子进程 exit 判断窗口关闭。改为监听前端页面的 WebSocket（role=human）连接：
 * 所有前端连接断开后等 5 秒（覆盖刷新页面 2.2 秒重连）仍没有连接，才认为窗口已关、退出后台。
 */
ws.setLifecycleHooks({
  onHumanHello() {
    if (!windowMode) return;
    humanClients += 1;
    if (humanCloseTimer) {
      clearTimeout(humanCloseTimer);
      humanCloseTimer = null;
    }
    if (!humanHelloLogged) {
      humanHelloLogged = true;
      writeAppLog('前端页面已连接');
    }
  },
  onHumanClose() {
    if (!windowMode) return;
    humanClients = Math.max(0, humanClients - 1);
    if (humanClients > 0 || shuttingDown) return;
    if (humanCloseTimer) clearTimeout(humanCloseTimer);
    humanCloseTimer = setTimeout(() => {
      humanCloseTimer = null;
      if (humanClients === 0 && !shuttingDown) {
        writeAppLog(`前端页面已关闭（超过 ${WINDOW_CLOSE_GRACE_MS / 1000} 秒未重新连接），后台服务随之退出`);
        shutdown(0);
      }
    }, WINDOW_CLOSE_GRACE_MS);
  },
});

/** 关闭后台服务并退出进程：退出前把当前状态保存到 .vt-agent/state.json（清空后的空团队不写） */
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
    if (appWindow && !appWindow.killed) appWindow.kill();
  } catch {
    /* ignore */
  }
  try {
    server.close();
  } catch {
    /* ignore */
  }
  setTimeout(() => process.exit(code), 150);
}

/**
 * 打包 exe 启动：只开一个独立前端窗口（无地址栏/标签页、无后台命令行黑窗），
 * 由系统自带 Edge/Chrome 的 app 模式承载。
 * 使用 .vt-agent/window-profile 独立配置目录，避免受用户日常浏览器影响；窗口是否关闭由前端 WebSocket 判断（见上方 hooks）。
 */
function openAppWindow(url) {
  try {
    if (process.platform === 'win32') {
      const pf = process.env.ProgramFiles || 'C:\\Program Files';
      const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
      const local = process.env.LOCALAPPDATA || '';
      const candidates = [
        process.env.VT_APP_BROWSER,
        path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        local && path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ].filter(Boolean);
      const profileDir = path.join(runtime.vtDir, 'window-profile');
      for (const exe of candidates) {
        if (!fs.existsSync(exe)) continue;
        try {
          fs.mkdirSync(profileDir, { recursive: true });
          const child = spawn(
            exe,
            [
              `--app=${url}`,
              '--window-size=1460,940',
              '--no-first-run',
              `--user-data-dir=${profileDir}`,
              '--disable-background-mode',
              '--disable-features=Translate,msEdgeStartupBoost',
              '--hide-crash-restore-bubble',
            ],
            { stdio: 'ignore', windowsHide: false }
          );
          return child;
        } catch {
          /* 试下一个 */
        }
      }
      // 兜底：系统默认浏览器打开（无法跟随窗口关闭，后台保持运行）
      spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch (e) {
    writeAppLog(`打开前端窗口失败：${e.message}`);
  }
  return null;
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
      `  运行端口    ${port}（已写入 .vt-agent/runtime.json，接入器重连会自动跟随）`,
      `  保存文件    ${path.relative(runtime.projectRoot, persist.FILE)}（每 ${autoMinutes} 分钟自动保存，可手动保存/清空；保存即覆盖）`,
      `  上次保存    ${restoredMeta ? `已恢复 ${restoredMeta.messageCount} 条聊天、${restoredMeta.taskCount} 个任务、${restoredMeta.noteCount} 条记录、${restoredMeta.agentCount} 位成员` : '暂无（首次保存后下次启动自动恢复）'}`,
      ...(runtime.packaged ? [`  Git 排除    .gitignore ${gi === 'created' ? '已创建' : gi === 'updated' ? '已更新' : '已包含'}（仅排除 .vt-agent/）`] : []),
      `  接入器      .vt-agent/vt.js${agentFiles.length ? ' 已释放/更新' : ' 已就绪'}`,
      ...(runtime.packaged ? [] : ['', '  等待 AI 连接。Ctrl+C 结束（会先保存当前状态再退出）', '']),
      '',
    ];
    console.log(lines.join('\n'));
    if (runtime.packaged) writeAppLog(`启动 ${version} · ${runtime.httpUrl()} · 项目根目录 ${runtime.projectRoot}`);

    // 打包成 exe 双击启动时：只显示前端窗口，关掉窗口后台服务一起退出；设 VT_NO_OPEN=1 可只起后台（测试用）
    if (runtime.packaged && !process.env.VT_NO_OPEN) {
      windowMode = true;
      appWindow = openAppWindow(runtime.httpUrl());
      if (appWindow) {
        // 只记录异常；正常 exit 可能只是 Edge 启动进程交接后退出，不能据此关闭后台
        appWindow.once('error', (err) => {
          writeAppLog(`前端窗口进程错误：${err.message}`);
        });
      } else {
        writeAppLog('没有可用 Edge/Chrome app 窗口，已回退系统默认浏览器（关闭前端页面 5 秒后后台同样退出）');
      }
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
