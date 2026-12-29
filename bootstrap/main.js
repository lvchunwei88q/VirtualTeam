'use strict';

/**
 * VirtualTeam 轻量启动器（打包成 VirtualTeam.exe 的唯一代码）
 * 职责：
 *   1. 软件启动后先检查 GitHub 是否可达（最多等 5 秒）；不可达就直接用本地 .vt-agent/app/ 启动
 *   2. 可达则读取远程 release/manifest.json，按 releaseId 判断是否有新版本；有就把业务代码
 *      （server.cjs + public/ + vt.js）下载到 .vt-agent/app.next/，校验哈希后原子替换 .vt-agent/app/
 *   3. 用内嵌 Node 运行时直接加载执行 .vt-agent/app/server.cjs（业务服务端 = HTTP + H5 + WebSocket）
 *
 * exe 本身不内嵌业务源码与页面，只负责热更新和加载外部业务代码；数据（state.json/agents 等）始终留在
 * .vt-agent/ 里由业务服务端管理，热更新不会碰它们。
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const { Module } = require('node:module');
const { spawn } = require('node:child_process');
const runtime = require('../server/runtime');

// 用系统证书库 + Node 内置根证书做 HTTPS 校验：有些电脑装了代理/杀软根证书，Node 自带根证书不认会导致 fetch failed
let SYSTEM_CA = [];
try {
  if (typeof tls.getCACertificates === 'function') SYSTEM_CA = tls.getCACertificates('system') || [];
} catch {
  /* 旧版 Node 没有系统证书 API，退回只用内置根证书 */
}
const TLS_CA = [...tls.rootCertificates, ...SYSTEM_CA];

const REPO = String(process.env.VT_UPDATE_REPO || 'lvchunwei88q/VirtualTeam').trim();
const BRANCH = String(process.env.VT_UPDATE_BRANCH || 'main').trim();
// 用户要求：连不上 GitHub 最多等 5 秒就直接进本地，不卡启动
const CHECK_TIMEOUT_MS = Number(process.env.VT_UPDATE_TIMEOUT_MS) > 0 ? Number(process.env.VT_UPDATE_TIMEOUT_MS) : 5000;
const DOWNLOAD_TIMEOUT_MS = Number(process.env.VT_DOWNLOAD_TIMEOUT_MS) > 0 ? Number(process.env.VT_DOWNLOAD_TIMEOUT_MS) : 30000;
const TOKEN = String(process.env.VT_GITHUB_TOKEN || '').trim();

const STATUS_FILE = path.join(runtime.vtDir, 'update-status.json');
const LOG_FILE = path.join(runtime.vtDir, 'update.log');
const STAGE_DIR = path.join(runtime.vtDir, 'app.next');
const PREV_DIR = path.join(runtime.vtDir, 'app.prev');

function ensureVtDir() {
  fs.mkdirSync(runtime.vtDir, { recursive: true });
}

function log(text) {
  try {
    ensureVtDir();
    fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${text}\n`, 'utf8');
  } catch {
    /* ignore */
  }
  try {
    console.log(`[update] ${text}`);
  } catch {
    /* ignore */
  }
}

function writeStatus(patch) {
  try {
    ensureVtDir();
    const prev = readStatus() || {};
    fs.writeFileSync(STATUS_FILE, JSON.stringify({ ...prev, ...patch, checkedAt: new Date().toISOString() }, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
}

function readStatus() {
  try {
    return JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function authHeaders(accept) {
  const h = {
    'Cache-Control': 'no-cache',
    'User-Agent': 'VirtualTeam-Updater',
    Accept: accept || '*/*',
  };
  if (TOKEN) h.Authorization = `Bearer ${TOKEN}`;
  return h;
}

function cacheBust(url) {
  return `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`;
}

/** 更新源：raw / jsdelivr / fastly 三镜像 + GitHub Contents API（raw/CDN 被墙时 API 往往仍可访问） */
function updateSources() {
  const custom = String(process.env.VT_UPDATE_BASE || '').trim().replace(/\/+$/, '');
  if (custom) {
    return [{
      name: '自定义源',
      manifestUrl: `${custom}/manifest.json`,
      fileUrl: (rel) => `${custom}/app/${rel.split('/').map(encodeURIComponent).join('/')}`,
    }];
  }
  const raw = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/release`;
  const jsd = `https://cdn.jsdelivr.net/gh/${REPO}@${BRANCH}/release`;
  const fastly = `https://fastly.jsdelivr.net/gh/${REPO}@${BRANCH}/release`;
  const api = `https://api.github.com/repos/${REPO}/contents/release`;
  const ref = `?ref=${encodeURIComponent(BRANCH)}`;
  return [
    { name: 'raw.githubusercontent', manifestUrl: `${raw}/manifest.json`, fileUrl: (rel) => `${raw}/app/${rel.split('/').map(encodeURIComponent).join('/')}` },
    { name: 'jsdelivr', manifestUrl: `${jsd}/manifest.json`, fileUrl: (rel) => `${jsd}/app/${rel.split('/').map(encodeURIComponent).join('/')}` },
    { name: 'fastly.jsdelivr', manifestUrl: `${fastly}/manifest.json`, fileUrl: (rel) => `${fastly}/app/${rel.split('/').map(encodeURIComponent).join('/')}` },
    { name: 'api.github.com', manifestUrl: `${api}/manifest.json${ref}`, fileUrl: (rel) => `${api}/app/${rel.split('/').map(encodeURIComponent).join('/')}${ref}` },
  ];
}

function safeRelPath(rel) {
  const p = String(rel || '').replace(/\\/g, '/');
  if (!p || p.startsWith('/') || p.includes('\0')) throw new Error('非法文件路径：' + rel);
  const segs = p.split('/');
  if (segs.some((s) => !s || s === '.' || s === '..')) throw new Error('非法文件路径：' + rel);
  return p;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function readLocalMeta() {
  try {
    return JSON.parse(fs.readFileSync(path.join(runtime.appDir, 'version.json'), 'utf8'));
  } catch {
    return null;
  }
}

function appEntryPath() {
  return path.join(runtime.appDir, 'server.cjs');
}

function hasLocalApp() {
  return fs.existsSync(appEntryPath());
}

/** 并发限制的 map */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** 简单 HTTPS/HTTP GET（自动跟随重定向、带超时、使用系统+内置根证书），返回完整 Buffer */
function httpGetBuffer(url, headers, timeoutMs, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      return reject(new Error('非法地址：' + url));
    }
    const isHttps = u.protocol === 'https:';
    if (!isHttps && u.protocol !== 'http:') return reject(new Error('不支持的协议：' + u.protocol));
    const opts = {
      method: 'GET',
      headers: { ...headers, 'Accept-Encoding': 'identity' },
    };
    if (isHttps) opts.ca = TLS_CA;
    const req = (isHttps ? https : http).request(u, opts, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
        res.resume();
        const next = new URL(res.headers.location, u).toString();
        return resolve(httpGetBuffer(next, headers, timeoutMs, redirectsLeft - 1));
      }
      if (status < 200 || status >= 300) {
        res.resume();
        return reject(new Error(`HTTP ${status}`));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`连接 GitHub 超时（${timeoutMs}ms）`));
    });
    req.on('error', reject);
    req.end();
  });
}

/** 探测单个源的 manifest；整体超时 timeoutMs */
async function probeSource(source, timeoutMs) {
  try {
    const buf = await httpGetBuffer(cacheBust(source.manifestUrl), authHeaders('application/vnd.github.raw'), timeoutMs);
    const manifest = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''));
    const entry = (manifest && manifest.entry) || 'server.cjs';
    if (!manifest || manifest.app !== 'VirtualTeam' || !manifest.releaseId || !manifest.files || !manifest.files[entry]) {
      throw new Error('manifest 格式不正确');
    }
    return { ok: true, source, manifest };
  } catch (e) {
    const msg = (e && e.message) || String(e);
    return { ok: false, error: msg.includes('超时') ? msg : (msg === 'fetch failed' ? '网络连接失败' : msg) };
  }
}

/** 同时请求各镜像的 manifest，整体超时 timeoutMs（默认 5 秒）；任一成功即返回 */
function probeManifest(sources, timeoutMs) {
  return new Promise((resolve) => {
    let finished = false;
    let pending = sources.length;
    let lastErr = 'timeout';
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      resolve({ ok: false, error: `连接 GitHub 超时（${timeoutMs}ms）` });
    }, timeoutMs);

    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(result);
    };

    sources.forEach((source) => {
      probeSource(source, timeoutMs).then((r) => {
        if (finished) return;
        if (r.ok) return finish(r);
        lastErr = r.error;
        pending -= 1;
        if (pending <= 0) finish({ ok: false, error: lastErr });
      });
    });
  });
}

async function fetchBuffer(url, timeoutMs) {
  try {
    return await httpGetBuffer(cacheBust(url), authHeaders('application/vnd.github.raw'), timeoutMs);
  } catch (e) {
    if (e && e.message && e.message.includes('超时')) throw e;
    throw new Error((e && e.message) || String(e));
  }
}

/** 校验下载好的 server.cjs 语法，避免坏包替换掉可用版本 */
function validateStagedApp(stage, manifest) {
  const entry = manifest.entry || 'server.cjs';
  const entryFile = path.join(stage, safeRelPath(entry));
  if (!fs.existsSync(entryFile)) throw new Error('更新包缺少 ' + entry);
  const code = fs.readFileSync(entryFile, 'utf8');
  // 只做语法检查，不执行
  new vm.Script(code, { filename: entryFile });
}

async function downloadUpdate(probe) {
  const { source, manifest } = probe;
  const entries = Object.entries(manifest.files || {});
  if (!entries.length) throw new Error('manifest 里没有文件');

  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  fs.mkdirSync(STAGE_DIR, { recursive: true });

  await mapLimit(entries, 4, async ([relRaw, meta]) => {
    const rel = safeRelPath(relRaw);
    const info = meta || {};
    if (!info.sha256) throw new Error('manifest 缺少哈希：' + rel);
    const url = source.fileUrl(rel);
    const buf = await fetchBuffer(url, DOWNLOAD_TIMEOUT_MS);
    const actual = sha256(buf);
    if (actual !== String(info.sha256).toLowerCase()) {
      throw new Error(`文件校验失败：${rel}`);
    }
    if (info.size && Number(info.size) !== buf.length) {
      throw new Error(`文件大小不符：${rel}`);
    }
    const target = path.join(STAGE_DIR, rel.split('/').join(path.sep));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, buf);
  });

  validateStagedApp(STAGE_DIR, manifest);

  const stageMeta = {
    app: 'VirtualTeam',
    version: manifest.version || '0.0.0.0',
    releaseId: manifest.releaseId,
    builtAt: manifest.builtAt || null,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(STAGE_DIR, 'version.json'), JSON.stringify(stageMeta, null, 2), 'utf8');

  // 原子切换：app -> app.prev，app.next -> app；失败则回滚，旧版本始终可用
  fs.rmSync(PREV_DIR, { recursive: true, force: true });
  let movedOld = false;
  try {
    if (fs.existsSync(runtime.appDir)) {
      fs.renameSync(runtime.appDir, PREV_DIR);
      movedOld = true;
    }
    fs.renameSync(STAGE_DIR, runtime.appDir);
  } catch (e) {
    if (movedOld && !fs.existsSync(runtime.appDir) && fs.existsSync(PREV_DIR)) {
      try { fs.renameSync(PREV_DIR, runtime.appDir); } catch { /* ignore */ }
    }
    try { fs.rmSync(STAGE_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
    throw e;
  }
}

/** 启动前检查并热更新；任何失败都不阻塞启动（除非本地根本没有业务代码） */
async function checkAndUpdate() {
  const started = Date.now();
  const local = readLocalMeta();
  const sources = updateSources();
  const probe = await probeManifest(sources, CHECK_TIMEOUT_MS);
  const durationMs = Date.now() - started;

  if (!probe.ok) {
    // 连不上 GitHub：5 秒内直接进入本地
    log(`GitHub 不可达（${durationMs}ms：${probe.error}），直接使用本地代码 ${local ? local.version : ''}`);
    writeStatus({
      reachable: false,
      updated: false,
      currentVersion: local ? local.version : null,
      previousVersion: null,
      releaseId: local ? local.releaseId : null,
      source: null,
      message: 'GitHub 不可达，已直接使用本地代码',
      durationMs,
    });
    return { updated: false, reachable: false };
  }

  const remote = probe.manifest;
  const entry = remote.entry || 'server.cjs';
  if (local && local.releaseId === remote.releaseId && hasLocalApp()) {
    log(`GitHub 可达（${probe.source.name}），本地已是最新 ${remote.version || local.version}（releaseId=${String(remote.releaseId).slice(0, 12)}，${durationMs}ms）`);
    writeStatus({
      reachable: true,
      updated: false,
      source: probe.source.name,
      currentVersion: local.version,
      previousVersion: null,
      remoteVersion: remote.version || null,
      releaseId: local.releaseId,
      message: '已是最新版本',
      durationMs,
    });
    return { updated: false, reachable: true };
  }

  try {
    let chosen = probe;
    let lastDownloadErr = null;
    log(`发现新版本 ${chosen.manifest.version || '?'}（本地 ${local ? local.version : '无'}，源 ${chosen.source.name}），开始下载…`);
    try {
      await downloadUpdate(chosen);
    } catch (firstErr) {
      lastDownloadErr = firstErr;
      log(`源 ${chosen.source.name} 下载失败（${(firstErr && firstErr.message) || firstErr}），尝试其他可用通道…`);
      chosen = null;
      // 某个镜像的 manifest 能通但下载文件被拦时，依次重试其他通道；GitHub API 放最前
      const rest = sources
        .filter((s) => s !== probe.source)
        .sort((a, b) => Number(b.name === 'api.github.com') - Number(a.name === 'api.github.com'));
      for (const src of rest) {
        const alt = await probeSource(src, CHECK_TIMEOUT_MS);
        if (!alt.ok) continue;
        try {
          await downloadUpdate(alt);
          chosen = alt;
          break;
        } catch (e) {
          lastDownloadErr = e;
          log(`源 ${src.name} 下载失败（${(e && e.message) || e}），继续尝试…`);
        }
      }
      if (!chosen) throw lastDownloadErr || firstErr;
    }
    const remoteUsed = chosen.manifest;
    const next = readLocalMeta();
    log(`热更新完成 → ${next ? next.version : (remoteUsed.version || '?')}（releaseId=${String(remoteUsed.releaseId).slice(0, 12)}，源 ${chosen.source.name}）`);
    writeStatus({
      reachable: true,
      updated: true,
      source: chosen.source.name,
      currentVersion: next ? next.version : (remoteUsed.version || null),
      previousVersion: local ? local.version : null,
      remoteVersion: remoteUsed.version || null,
      releaseId: remoteUsed.releaseId,
      message: '已热更新到最新代码',
      durationMs: Date.now() - started,
    });
    return { updated: true, reachable: true };
  } catch (e) {
    const msg = (e && e.message) || String(e);
    log(`热更新失败：${msg}；保留本地代码继续启动`);
    writeStatus({
      reachable: true,
      updated: false,
      currentVersion: local ? local.version : null,
      previousVersion: null,
      remoteVersion: remote.version || null,
      releaseId: local ? local.releaseId : null,
      source: probe.source.name,
      message: '热更新失败，继续使用本地代码：' + msg,
      durationMs: Date.now() - started,
    });
    return { updated: false, reachable: true, error: msg };
  }
}

function writeErrorPage(message) {
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>VirtualTeam 启动失败</title>
<style>body{background:#050607;color:#d7e0e8;font:14px/1.7 system-ui,sans-serif;padding:40px}h1{font-size:18px}code{background:#11161c;padding:2px 6px;border-radius:4px;color:#2fe3c2}pre{white-space:pre-wrap;background:#0b1015;border:1px solid #1d2833;border-radius:8px;padding:14px}</style></head>
<body><h1>VirtualTeam 启动失败</h1><p>${escapeHtml(message)}</p>
<p>本地业务代码目录：<code>.vt-agent/app/</code>，可把软件压缩包里的 <code>.vt-agent/</code> 整个文件夹重新解压覆盖（不会动 <code>state.json</code> 等数据）。</p>
<p>也可以检查 GitHub 仓库 <code>${escapeHtml(REPO)}</code> 是否可访问。</p></body></html>`;
  const file = path.join(runtime.vtDir, 'error.html');
  try { fs.mkdirSync(runtime.vtDir, { recursive: true }); fs.writeFileSync(file, html, 'utf8'); } catch { /* ignore */ }
  return file;
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function openDefaultBrowser(url) {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch { /* ignore */ }
}

/** 用 SEA 内嵌的 Node 运行时加载执行外部业务服务端 bundle（所有依赖已打进 server.cjs） */
function loadBusinessServer() {
  const file = appEntryPath();
  const code = fs.readFileSync(file, 'utf8');
  const mod = new Module(file, module);
  mod.filename = file;
  mod.paths = Module._nodeModulePaths(path.dirname(file));
  mod._compile(code, file);
  return mod;
}

function tryRestorePrevApp() {
  if (!fs.existsSync(PREV_DIR) || !fs.existsSync(path.join(PREV_DIR, 'server.cjs'))) return false;
  try {
    if (fs.existsSync(runtime.appDir)) {
      const broken = path.join(runtime.vtDir, 'app.broken');
      fs.rmSync(broken, { recursive: true, force: true });
      fs.renameSync(runtime.appDir, broken);
    }
    fs.renameSync(PREV_DIR, runtime.appDir);
    log('已回退到上一版本 app.prev');
    return true;
  } catch (e) {
    log('回退上一版本失败：' + ((e && e.message) || e));
    return false;
  }
}

(async () => {
  try { process.title = 'VirtualTeam'; } catch { /* ignore */ }
  ensureVtDir();
  try {
    await checkAndUpdate();
  } catch (e) {
    log('更新检查异常：' + ((e && e.message) || e));
  }

  if (!hasLocalApp()) {
    if (tryRestorePrevApp()) { /* 回退成功 */ }
  }

  if (!hasLocalApp()) {
    const msg = '没有找到本地业务代码 .vt-agent/app/server.cjs，且无法从 GitHub 拉取更新。';
    log(msg);
    writeStatus({ reachable: false, updated: false, message: msg });
    const page = writeErrorPage(msg);
    if (!process.env.VT_NO_OPEN) openDefaultBrowser('file:///' + page.replace(/\\/g, '/'));
    process.exit(1);
  }

  try {
    loadBusinessServer();
  } catch (e) {
    log('加载业务服务端失败：' + ((e && e.stack) || e));
    // 新版本若有运行时错误，下一次启动可回退；本次也立即尝试回退一次
    if (tryRestorePrevApp()) {
      try {
        loadBusinessServer();
        return;
      } catch (e2) {
        log('回退后仍然加载失败：' + ((e2 && e2.stack) || e2));
      }
    }
    const msg = '加载业务服务端失败：' + ((e && e.message) || e);
    writeStatus({ reachable: false, updated: false, message: msg });
    const page = writeErrorPage(msg);
    if (!process.env.VT_NO_OPEN) openDefaultBrowser('file:///' + page.replace(/\\/g, '/'));
    process.exit(1);
  }
})();