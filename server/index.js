'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { URL } = require('node:url');

const ws = require('./ws');
const store = require('./store');
const snapshots = require('./snapshots');
const RULES = require('./rules');
const CAPS = require('./capabilities');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';

function readVersion() {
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
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, store.publicState());

  if (req.method === 'GET' && url.pathname === '/api/rules')
    return json(res, 200, { version: RULES.VERSION, text: RULES.TEXT });

  if (req.method === 'GET' && url.pathname === '/api/tools')
    return json(res, 200, { about: CAPS.ABOUT, tools: CAPS.TOOLS, rulesVersion: RULES.VERSION });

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

server.listen(PORT, HOST, () => {
  const version = readVersion();
  const lines = [
    '',
    '  ╭──────────────────────────────────────────────╮',
    `  │  VirtualTeam · ${version.padEnd(29)} │`,
    '  ╰──────────────────────────────────────────────╯',
    '',
    `  控制台      http://localhost:${PORT}`,
    ...(HOST === '0.0.0.0' ? lanAddresses().map((ip) => `  局域网      http://${ip}:${PORT}`) : []),
    `  WebSocket   ws://localhost:${PORT}/ws`,
    `  规则版本    ${RULES.VERSION}`,
    `  存档目录    ${snapshots.DIR}`,
    '',
    '  等待 AI 连接。Ctrl+C 结束（内存状态随之清空）',
    '',
  ];
  console.log(lines.join('\n'));
});

process.on('SIGINT', () => {
  console.log('\n[server] 收到中断，内存状态丢弃，退出。');
  process.exit(0);
});
