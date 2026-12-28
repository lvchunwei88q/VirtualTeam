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
/** 本软件在项目目录里的唯一文件夹：接入器、存档、接入器运行数据都放这里 */
const vtDir = path.join(projectRoot, 'vt-agent');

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

/** VirtualTeam 自身的运行文件：属于工具，不属于用户的项目，绝不进 Git */
const GITIGNORE_BEGIN = '# >>> VirtualTeam 运行文件（软件自身，不属于项目，禁止提交）>>>';
const GITIGNORE_END = '# <<< VirtualTeam <<<';
const VT_IGNORE_ENTRIES = ['/VirtualTeam.exe', '/vt-agent/'];

/**
 * 打包运行（exe 放进用户项目文件夹）时，保证项目根目录的 .gitignore 里排除了本软件自身的文件。
 * 已有同一标记块则就地刷新；没有则追加；用户自己的忽略规则原样保留。
 * @returns {'created'|'updated'|'unchanged'}
 */
function ensureGitignore() {
  if (!packaged) return 'unchanged';
  const fs = require('node:fs');
  const file = path.join(projectRoot, '.gitignore');
  const block = [GITIGNORE_BEGIN, ...VT_IGNORE_ENTRIES, GITIGNORE_END].join('\n');
  let cur = '';
  try {
    cur = fs.readFileSync(file, 'utf8');
  } catch {
    /* 还没有 .gitignore */
  }
  const a = cur.indexOf(GITIGNORE_BEGIN);
  const b = cur.indexOf(GITIGNORE_END);
  if (a !== -1 && b !== -1 && b > a) {
    const next = cur.slice(0, a) + block + cur.slice(b + GITIGNORE_END.length);
    if (next === cur) return 'unchanged';
    fs.writeFileSync(file, next, 'utf8');
    return 'updated';
  }
  const sep = cur && !cur.endsWith('\n') ? '\n' : '';
  fs.writeFileSync(file, `${cur}${sep}${cur ? '\n' : ''}${block}\n`, 'utf8');
  return cur ? 'updated' : 'created';
}

module.exports = { ctx, packaged, projectRoot, vtDir, setEndpoint, httpUrl, wsUrl, ensureGitignore };