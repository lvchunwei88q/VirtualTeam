'use strict';

/**
 * VirtualTeam Desktop · Windows Electron 薄壳主进程
 *
 * 职责：
 *   1. 解析项目根（VT_PROJECT_ROOT > 从 exe 所在目录向上查找包含 .vt-agent 的目录 > exe 同级 .vt-agent）
 *   2. 复用 bootstrap/updater.js 完成热更新（只动 .vt-agent/app/，不动 state/agents/skills/uploads/runtime 等数据）
 *   3. 在 Electron 主进程内加载 .vt-agent/app/server.cjs 启动业务服务（不弹控制台黑窗）
 *   4. 等待 .vt-agent/runtime.json 与 /api/health 就绪后，用安全配置的 BrowserWindow 加载本机页面
 *   5. 单实例锁；关闭窗口时干净停止业务服务（触发保存并关闭 HTTP 服务），不留孤儿进程
 *
 * 业务代码不写死进 exe：asar 内只有壳代码（desktop/** 与 bootstrap/updater.js）+ Electron 运行时。
 */

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { pathToFileURL } = require('node:url');
const { Module } = require('node:module');
const { app, BrowserWindow, Menu, ipcMain } = require('electron');
const { createUpdater } = require('../bootstrap/updater');

const APP_NAME = 'VirtualTeam Desktop';

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 项目根解析：优先环境变量；再从 exe 所在目录向上查找含 .vt-agent 的目录；最后回退 exe 同级 */
function resolveProjectRoot() {
  const envRoot = process.env.VT_PROJECT_ROOT && String(process.env.VT_PROJECT_ROOT).trim();
  if (envRoot) return path.resolve(envRoot);

  const startDir = app.isPackaged ? path.dirname(process.execPath) : path.resolve(__dirname, '..');
  let dir = startDir;
  while (true) {
    const candidate = path.join(dir, '.vt-agent');
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) return dir;
    } catch {
      /* ignore */
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return startDir;
}

const projectRoot = resolveProjectRoot();
const vtDir = path.join(projectRoot, '.vt-agent');
const appDir = path.join(vtDir, 'app');
const desktopLogFile = path.join(vtDir, 'desktop.log');

try { fs.mkdirSync(vtDir, { recursive: true }); } catch { /* ignore */ }
try { app.setName(APP_NAME); } catch { /* ignore */ }
// 单实例锁与浏览器缓存按项目根隔离，运行时数据统一收在 .vt-agent/ 下
const userDataDir = path.join(vtDir, 'desktop-user-data');
try { fs.mkdirSync(userDataDir, { recursive: true }); } catch { /* ignore */ }
try { app.setPath('userData', userDataDir); } catch { /* ignore */ }

function logLine(text) {
  const line = `[${new Date().toISOString()}] ${text}\n`;
  try {
    fs.mkdirSync(vtDir, { recursive: true });
    fs.appendFileSync(desktopLogFile, line, 'utf8');
  } catch {
    /* ignore */
  }
}

// 桌面壳进程内运行：让业务 bundle 的 runtime.js 进入 packaged 形态并使用 .vt-agent/app/
process.env.VT_PACKAGED = '1';
process.env.VT_NO_OPEN = '1';
process.env.VT_DESKTOP = '1';

const updater = createUpdater({
  vtDir,
  appDir,
  env: process.env,
  onLog: (text) => logLine(`[update] ${text}`),
});

let mainWindow = null;
let starting = false;
let businessLoaded = false;
let businessStartedAt = 0;
let serverUrl = null;
let businessStopRequested = false;

process.on('uncaughtException', (err) => {
  logLine(`uncaughtException: ${(err && err.stack) || err}`);
});
process.on('unhandledRejection', (err) => {
  logLine(`unhandledRejection: ${(err && err.stack) || err}`);
});

/** 读取本机 HTTP JSON（用于 /api/health 就绪检查） */
function httpGetJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`HTTP 请求超时（${timeoutMs}ms）`)));
    req.on('error', reject);
  });
}

/**
 * 在 Electron 主进程内加载业务 bundle（与旧 SEA 启动器相同的 Module._compile 方式）。
 * server/runtime.js 以 process.execPath 判断项目根；这里加载期间把 execPath 临时指向
 * <项目根>/.vt-agent/VirtualTeam.exe，使 runtime.js 解析出的 projectRoot/vtDir/appDir 与壳一致。
 */
function loadBusinessServer() {
  const entry = updater.appEntryPath();
  const code = fs.readFileSync(entry, 'utf8');
  const mod = new Module(entry, module);
  mod.filename = entry;
  mod.paths = Module._nodeModulePaths(path.dirname(entry));
  const oldExecPath = process.execPath;
  const fakeExecPath = path.join(projectRoot, '.vt-agent', 'VirtualTeam.exe');
  try {
    Object.defineProperty(process, 'execPath', {
      value: fakeExecPath,
      configurable: true,
      writable: true,
      enumerable: true,
    });
    mod._compile(code, entry);
  } finally {
    try {
      Object.defineProperty(process, 'execPath', {
        value: oldExecPath,
        configurable: true,
        writable: true,
        enumerable: true,
      });
    } catch {
      try { process.execPath = oldExecPath; } catch { /* ignore */ }
    }
  }
  return mod;
}

/** 轮询 .vt-agent/runtime.json（pid 与 startedAt 必须匹配本次加载）并确认 /api/health ok */
async function waitForServer(startedAt, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  const runtimeFile = path.join(vtDir, 'runtime.json');
  let lastErr = '尚未写入 runtime.json';
  while (Date.now() < deadline) {
    try {
      const info = JSON.parse(fs.readFileSync(runtimeFile, 'utf8'));
      if (info && info.pid === process.pid && Number(info.port) > 0 && Number(info.startedAt) >= startedAt - 500) {
        const url = `http://127.0.0.1:${info.port}`;
        try {
          const health = await httpGetJson(`${url}/api/health`, 1500);
          if (health && health.ok === true) {
            return { url, port: Number(info.port), version: health.version || null };
          }
          lastErr = '/api/health 返回异常';
        } catch (e) {
          lastErr = `health 检查失败：${(e && e.message) || e}`;
        }
      }
    } catch (e) {
      lastErr = (e && e.message) || String(e);
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`等待业务服务就绪超时（${timeoutMs}ms）：${lastErr}`);
}

async function ensureBusiness() {
  if (serverUrl) return serverUrl;
  if (businessLoaded) {
    const info = await waitForServer(businessStartedAt || Date.now(), 30000);
    serverUrl = info.url;
    return serverUrl;
  }

  logLine(`开始启动流程：pid=${process.pid} exe=${process.execPath} projectRoot=${projectRoot} appDir=${appDir}`);
  try {
    await updater.checkAndUpdate();
  } catch (e) {
    logLine(`更新检查异常（继续本地启动）：${(e && e.message) || e}`);
  }

  if (!updater.hasLocalApp()) {
    if (updater.tryRestorePrevApp()) logLine('本地业务代码缺失，已回退到 app.prev');
  }
  if (!updater.hasLocalApp()) {
    throw new Error('没有找到本地业务代码 .vt-agent/app/server.cjs，且无法从 GitHub 拉取更新。');
  }

  businessStartedAt = Date.now();
  try {
    loadBusinessServer();
    businessLoaded = true;
    logLine('业务服务端 bundle 已加载，等待端口与 health 就绪…');
  } catch (e) {
    logLine(`加载业务服务端失败：${(e && e.stack) || e}`);
    if (updater.tryRestorePrevApp()) {
      try {
        businessStartedAt = Date.now();
        loadBusinessServer();
        businessLoaded = true;
        logLine('已回退 app.prev 并重新加载业务服务端');
      } catch (e2) {
        logLine(`回退后仍然加载失败：${(e2 && e2.stack) || e2}`);
        throw new Error(`加载业务服务端失败：${(e2 && e2.message) || e2}`);
      }
    } else {
      throw new Error(`加载业务服务端失败：${(e && e.message) || e}`);
    }
  }

  const info = await waitForServer(businessStartedAt, 30000);
  serverUrl = info.url;
  logLine(`业务服务就绪：${serverUrl}（端口 ${info.port}，version=${info.version || '?'}）`);
  return serverUrl;
}

function writeDesktopErrorPage(message) {
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>VirtualTeam 启动失败</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #050607; color: #dedee5; font: 14px/1.75 "Segoe UI", system-ui, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
  main { width: min(680px, calc(100vw - 48px)); padding: 28px 32px; border: 1px solid #242833; border-radius: 14px; background: #0c0d11; }
  h1 { margin: 0 0 12px; font-size: 18px; font-weight: 600; color: #f0f0f5; }
  p { margin: 8px 0; color: #adadb8; }
  pre { white-space: pre-wrap; word-break: break-word; background: #07080b; border: 1px solid #1d2029; border-radius: 8px; padding: 12px; color: #d9b8ff; font: 12px/1.6 "JetBrains Mono", Consolas, monospace; }
  button { margin-top: 14px; border: 1px solid #7c4dff; background: #7c4dff; color: #fff; border-radius: 8px; padding: 8px 18px; font-size: 13px; cursor: pointer; }
  button:hover { background: #8d62ff; }
  code { color: #d9b8ff; }
</style></head>
<body><main>
  <h1>VirtualTeam Desktop 启动失败</h1>
  <p>无法加载本地业务代码，或业务服务未能在规定时间内就绪。</p>
  <pre>${escapeHtml(message)}</pre>
  <p>本地业务代码目录应为 <code>.vt-agent/app/</code>（包含 <code>server.cjs</code>）。请检查网络/热更新源，或把软件压缩包里的 <code>.vt-agent/</code> 重新解压覆盖（不会动 <code>state.json</code> 等数据）。</p>
  <p>诊断日志：<code>${escapeHtml(path.relative(projectRoot, desktopLogFile))}</code>、<code>.vt-agent/update.log</code>、<code>.vt-agent/app.log</code></p>
  <button id="retry" type="button">重试启动</button>
</main>
<script>
  document.getElementById('retry').addEventListener('click', function () {
    if (window.vtDesktop && typeof window.vtDesktop.retry === 'function') window.vtDesktop.retry();
  });
</script>
</body></html>`;
  const file = path.join(vtDir, 'desktop-error.html');
  try {
    fs.mkdirSync(vtDir, { recursive: true });
    fs.writeFileSync(file, html, 'utf8');
  } catch (e) {
    logLine(`写入错误页失败：${(e && e.message) || e}`);
  }
  return file;
}

/** 仅允许两种页面：本地错误页（file:）与本次业务服务同源的本机 HTTP 地址 */
function setNavigationPolicy(win, targetUrl) {
  const isErrorPage = targetUrl.startsWith('file:');
  let allowedOrigin = null;
  if (!isErrorPage) {
    try { allowedOrigin = new URL(targetUrl).origin; } catch { allowedOrigin = null; }
  }
  win.__vtNavPolicy = { isErrorPage, allowedOrigin };
}

function isAllowedNavigation(win, target) {
  try {
    const policy = win.__vtNavPolicy || {};
    const u = new URL(target);
    if (policy.isErrorPage) return u.protocol === 'file:';
    return Boolean(policy.allowedOrigin) && u.origin === policy.allowedOrigin;
  } catch {
    return false;
  }
}

function createWindow(targetUrl) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    setNavigationPolicy(mainWindow, targetUrl);
    mainWindow.loadURL(targetUrl).catch((e) => logLine(`loadURL 失败：${e.message}`));
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return mainWindow;
  }

  const iconPath = path.join(__dirname, '..', 'assets', 'icon.ico');
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#050607',
    title: APP_NAME,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
    },
  });
  mainWindow = win;
  setNavigationPolicy(win, targetUrl);

  win.once('ready-to-show', () => {
    if (win.isDestroyed()) return;
    if (process.env.VT_DESKTOP_START_MINIMIZED === '1') win.showInactive();
    else win.show();
  });
  win.webContents.setWindowOpenHandler((details) => {
    logLine(`已阻止新窗口：${details && details.url}`);
    return { action: 'deny' };
  });
  const guardNavigation = (event, targetUrl) => {
    if (!isAllowedNavigation(win, targetUrl)) {
      event.preventDefault();
      logLine(`已阻止导航：${targetUrl}`);
    }
  };
  win.webContents.on('will-navigate', guardNavigation);
  win.webContents.on('will-redirect', guardNavigation);
  win.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (isMainFrame) logLine(`页面加载失败：${errorCode} ${errorDescription} ${validatedURL}`);
  });
  win.webContents.on('render-process-gone', (event, details) => {
    logLine(`渲染进程退出：reason=${details && details.reason} exitCode=${details && details.exitCode}`);
  });
  win.on('closed', () => {
    logLine('主窗口已关闭');
    if (mainWindow === win) mainWindow = null;
  });
  win.loadURL(targetUrl).catch((e) => logLine(`loadURL 失败：${e.message}`));
  return win;
}

function showErrorPage(message) {
  const file = writeDesktopErrorPage(message);
  createWindow(pathToFileURL(file).toString());
}

async function startApplication() {
  if (starting) return;
  starting = true;
  try {
    const url = await ensureBusiness();
    createWindow(url);
  } catch (e) {
    logLine(`启动失败：${(e && e.stack) || e}`);
    showErrorPage((e && e.message) || String(e));
  } finally {
    starting = false;
  }
}

function installIpc() {
  ipcMain.on('vt-desktop:retry', (event) => {
    if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
    logLine('用户点击「重试启动」');
    startApplication();
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  logLine('检测到已有实例在运行，本次启动退出并聚焦已有窗口');
  app.quit();
} else {
  app.on('second-instance', () => {
    logLine('检测到重复启动，聚焦已有窗口');
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  app.on('before-quit', (event) => {
    if (businessLoaded && !businessStopRequested) {
      businessStopRequested = true;
      event.preventDefault();
      logLine('应用退出：停止业务服务并保存状态');
      let signaled = false;
      try {
        process.emit('SIGTERM');
        signaled = true;
      } catch (e) {
        logLine(`向业务服务转发 SIGTERM 失败：${(e && e.message) || e}`);
      }
      if (!signaled) {
        app.exit(0);
        return;
      }
      // 业务 shutdown 正常会在 150ms 内保存并 process.exit(0)；若未退出则兜底
      setTimeout(() => {
        logLine('业务服务未在限定时间内退出，强制退出桌面壳');
        try { app.exit(0); } catch { /* ignore */ }
      }, 2500);
    } else if (!businessLoaded) {
      logLine('应用退出（业务服务尚未加载）');
    }
  });

  app.whenReady().then(() => {
    try { Menu.setApplicationMenu(null); } catch { /* ignore */ }
    installIpc();
    logLine(`${APP_NAME} 启动 · ${process.versions.electron ? 'Electron ' + process.versions.electron : ''} · root=${projectRoot}`);
    startApplication();
  }).catch((e) => {
    logLine(`whenReady 异常：${(e && e.stack) || e}`);
    showErrorPage((e && e.message) || String(e));
  });
}
