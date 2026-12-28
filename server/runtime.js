'use strict';

/**
 * 运行时上下文：程序形态、项目根目录、监听地址。
 * - 开发（npm start）：项目根 = 仓库根目录（server/..）
 * - 打包 exe（Node SEA）：项目根 = exe 所在目录，也就是用户的“项目文件夹”
 * 端口不是固定的：由 index.js 探测到空闲端口后通过 setEndpoint 写入这里。
 */

const path = require('node:path');

function detectPackaged() {
  if (process.env.VT_PACKAGED === '1') return true;
  if (process.pkg) return true;
  try {
    // Node 20.7+ 内置模块，普通 node 运行时返回 false
    const sea = require('node:sea');
    if (sea && typeof sea.isSea === 'function' && sea.isSea()) return true;
  } catch {
    /* 旧版 Node 没有 node:sea */
  }
  return false;
}

const packaged = detectPackaged();
const projectRoot = packaged ? path.dirname(process.execPath) : path.join(__dirname, '..');

const ctx = {
  packaged,
  projectRoot,
  host: '127.0.0.1',
  port: 0,
  startedAt: Date.now(),
};

function setEndpoint(host, port) {
  ctx.host = host;
  ctx.port = port;
}

function urlHost() {
  // 监听 0.0.0.0 / :: 时，本机访问用 localhost
  if (!ctx.host || ctx.host === '0.0.0.0' || ctx.host === '::') return 'localhost';
  return ctx.host;
}

function httpUrl() {
  return `http://${urlHost()}:${ctx.port}`;
}

function wsUrl() {
  return `ws://${urlHost()}:${ctx.port}/ws`;
}

module.exports = { ctx, packaged, projectRoot, setEndpoint, httpUrl, wsUrl };