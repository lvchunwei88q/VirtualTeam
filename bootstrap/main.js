'use strict';

/**
 * VirtualTeam 轻量启动器（旧版，打包成 VirtualTeam.exe 的唯一代码）
 * 职责：
 *   1. 软件启动后先检查 GitHub 是否可达（最多等 5 秒）；不可达就直接用本地 .vt-agent/app/ 启动
 *   2. 可达则读取远程 release/manifest.json，按 releaseId 判断是否有新版本；有就把业务代码
 *      （server.cjs + public/ + vt.js）下载到 .vt-agent/app.next/，校验哈希后原子替换 .vt-agent/app/
 *   3. 用内嵌 Node 运行时直接加载执行 .vt-agent/app/server.cjs（业务服务端 = HTTP + H5 + WebSocket）
 *
 * exe 本身不内嵌业务源码与页面，只负责热更新和加载外部业务代码；数据（state.json/agents 等）始终留在
 * .vt-agent/ 里由业务服务端管理，热更新不会碰它们。
 *
 * 热更新核心逻辑已抽到 bootstrap/updater.js，供旧浏览器版 SEA 启动器加载使用，保持旧版行为不变。
 */

const fs = require('node:fs');
const path = require('node:path');
const { Module } = require('node:module');
const { spawn } = require('node:child_process');
const runtime = require('../server/runtime');
const { createUpdater } = require('./updater');

const updater = createUpdater({
  vtDir: runtime.vtDir,
  appDir: runtime.appDir,
  env: process.env,
  onLog: (text) => {
    try {
      console.log(`[update] ${text}`);
    } catch {
      /* ignore */
    }
  },
});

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
  const file = updater.appEntryPath();
  const code = fs.readFileSync(file, 'utf8');
  const mod = new Module(file, module);
  mod.filename = file;
  mod.paths = Module._nodeModulePaths(path.dirname(file));
  mod._compile(code, file);
  return mod;
}

(async () => {
  try { process.title = 'VirtualTeam'; } catch { /* ignore */ }
  try { fs.mkdirSync(runtime.vtDir, { recursive: true }); } catch { /* ignore */ }
  try {
    await updater.checkAndUpdate();
  } catch (e) {
    updater.log('更新检查异常：' + ((e && e.message) || e));
  }

  if (!updater.hasLocalApp()) {
    if (updater.tryRestorePrevApp()) { /* 回退成功 */ }
  }

  if (!updater.hasLocalApp()) {
    const msg = '没有找到本地业务代码 .vt-agent/app/server.cjs，且无法从 GitHub 拉取更新。';
    updater.log(msg);
    updater.writeStatus({ reachable: false, updated: false, message: msg });
    updater.writeErrorPage(msg);
    const page = path.join(runtime.vtDir, 'error.html');
    if (!process.env.VT_NO_OPEN) openDefaultBrowser('file:///' + page.replace(/\\/g, '/'));
    process.exit(1);
  }

  try {
    loadBusinessServer();
  } catch (e) {
    updater.log('加载业务服务端失败：' + ((e && e.stack) || e));
    // 新版本若有运行时错误，下一次启动可回退；本次也立即尝试回退一次
    if (updater.tryRestorePrevApp()) {
      try {
        loadBusinessServer();
        return;
      } catch (e2) {
        updater.log('回退后仍然加载失败：' + ((e2 && e.stack) || e2));
      }
    }
    const msg = '加载业务服务端失败：' + ((e && e.message) || e);
    updater.writeStatus({ reachable: false, updated: false, message: msg });
    updater.writeErrorPage(msg);
    const page = path.join(runtime.vtDir, 'error.html');
    if (!process.env.VT_NO_OPEN) openDefaultBrowser('file:///' + page.replace(/\\/g, '/'));
    process.exit(1);
  }
})();
