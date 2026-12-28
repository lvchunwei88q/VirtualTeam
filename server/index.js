'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { URL } = require('node:url');
const { spawn } = require('node:child_process');

const ws = require('./ws');
const store = require('./store');
const snapshots = require('./snapshots');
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
 * 打包形态：把内嵌的官方接入器释放到 <项目根目录>/agent/vt.js，
 * AI 才能在项目里直接执行 node agent/vt.js start / wait / send。
 * 内容不同才重写；开发形态（无内嵌表）直接用仓库里的 agent/vt.js。
 */
function materializeAgentFiles() {
  if (!EMBEDDED || !EMBEDDED.files) return [];
  const written = [];
  for (const [rel, b64] of Object.entries(EMBEDDED.files)) {
    if (!rel.startsWith('/agent/')) continue;
    const target = path.join(ROOT, rel.replace(/^\/+/, ''));
    try {
      const buf = Buffer.from(b64, 'base64');
      if (fs.existsSync(target) && fs.readFileSync(target).equals(buf)) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf);
      written.push(rel.replace(/^\/+/, ''));
    } catch (e) {
      console.error('[agent] 释放接入器失败', rel, e.message);
    }
  }
  return written;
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
    const s = store.publicState();
    return json(res, 200, {
      ok: true,
      version: readVersion(),
      rulesVersion: RULES.VERSION,
      uptimeMs: Date.now() - s.server.startedAt,
      agents: s.agents.length,
      online: s.agents.filter((a) => a.online).length,
      tasks: s.tasks.length,
      notes: s.notes.length,
      port: runtime.ctx.port,
      httpUrl: runtime.httpUrl(),
      wsUrl: runtime.wsUrl(),
      projectRoot: runtime.projectRoot,
      packaged: runtime.packaged,
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, store.publicState());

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

  if (req.method === 'GET' && url.pathname === '/api/snapshots') return json(res, 200, { snapshots: snapshots.list() });

  if (req.method === 'POST' && url.pathname === '/api/snapshots') {
    const body = await readBody(req);
    const meta = snapshots.save({ label: body.label, by: { id: 'http', name: 'HTTP', role: 'human' } });
    store.system(`已生成存档「${meta.label}」：${meta.noteCount} 条记录、${meta.agentCount} 位成员索引`);
    ws.broadcastState();
    return json(res, 200, { ok: true, snapshot: meta, snapshots: snapshots.list() });
  }

  if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'snapshots' && parts[3] === 'load') {
    const snapshot = snapshots.read(parts[2]);
    if (!snapshot) return json(res, 404, { ok: false, error: 'no_snapshot' });
    store.loadSnapshot(snapshot);
    ws.broadcastState();
    return json(res, 200, { ok: true, snapshot: { id: snapshot.id, label: snapshot.label } });
  }

  if (req.method === 'DELETE' && parts[0] === 'api' && parts[1] === 'snapshots' && parts[2]) {
    const ok = snapshots.remove(parts[2]);
    return json(res, ok ? 200 : 404, { ok });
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

function openBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    /* 打不开浏览器不算错误，URL 已打印在控制台 */
  }
}

listenAuto()
  .then((port) => {
    runtime.setEndpoint(HOST, port);
    const gi = runtime.ensureGitignore();
    const agentFiles = materializeAgentFiles();
    const version = readVersion();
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
      `  存档目录    ${snapshots.DIR}`,
      ...(runtime.packaged ? [`  Git 排除    .gitignore ${gi === 'created' ? '已创建' : gi === 'updated' ? '已更新' : '已包含'}（exe / dist / data / logs / agent 不入库）`] : []),
      ...(runtime.packaged ? [`  接入器      agent/vt.js${agentFiles.length ? ' 已释放/更新' : ' 已就绪'}`] : []),
      ...(runtime.packaged ? [] : ['', '  等待 AI 连接。Ctrl+C 结束（内存状态随之清空）', '']),
      '',
    ];
    console.log(lines.join('\n'));

    // 打包成 exe 双击启动时自动打开控制台；设 VT_NO_OPEN=1 可关闭
    if (runtime.packaged && !process.env.VT_NO_OPEN) openBrowser(runtime.httpUrl());
  })
  .catch((err) => {
    console.error('[server] 启动失败：', err.message);
    process.exit(1);
  });

process.on('SIGINT', () => {
  console.log('\n[server] 收到中断，内存状态丢弃，退出。');
  process.exit(0);
});
process.on('SIGTERM', () => process.exit(0));
