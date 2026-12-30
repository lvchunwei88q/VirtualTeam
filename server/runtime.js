'use strict';

const path = require('node:path');
const fs = require('node:fs');

/** 打包形态：node SEA 或 pkg；开发态直接 node server/index.js */
function detectPackaged() {
  if (process.env.VT_PACKAGED === '1') return true;
  if (process.env.VT_PACKAGED === '0') return false;
  if (process.pkg) return true;
  try {
    const sea = require('node:sea');
    if (sea && typeof sea.isSea === 'function' && sea.isSea()) return true;
  } catch {
    /* node:sea 仅在 Node 20+ 存在 */
  }
  return false;
}

/**
 * 新布局：软件自身和全部运行数据统一放在 <项目根目录>/.vt-agent/ 里。
 *   <项目根>/.vt-agent/VirtualTeam.exe   轻量启动器：热更新检查 + 加载 app/ 里的业务代码
 *   <项目根>/.vt-agent/app/server.cjs    可热更新的业务服务端（单文件 bundle）
 *   <项目根>/.vt-agent/app/public/       可热更新的 H5 页面源码（index.html/app.js/styles.css/图片）
 *   <项目根>/.vt-agent/app/vt.js         官方接入器源文件（启动时释放到 .vt-agent/vt.js）
 *   <项目根>/.vt-agent/vt.js             官方接入器（AI 直接调用这个路径）
 *   <项目根>/.vt-agent/runtime.json      本次运行的端口/地址
 *   <项目根>/.vt-agent/state.json        唯一一份保存数据（自动/手动保存，保存即覆盖）
 *   <项目根>/.vt-agent/agents/           接入器槽位数据
 * 项目根目录本身只保留项目自己的文件，不再出现 exe 和 vt-agent/。
 */
const VT_DIR_NAME = '.vt-agent';

const packaged = detectPackaged();
let projectRoot;
let vtDir;
let appDir;

if (packaged) {
  const exeDir = path.dirname(process.execPath);
  if (path.basename(exeDir) === VT_DIR_NAME) {
    vtDir = exeDir;
    projectRoot = path.dirname(exeDir);
  } else {
    projectRoot = exeDir;
    vtDir = path.join(projectRoot, VT_DIR_NAME);
  }
  // 打包形态：业务源码与 H5 页面全部在 .vt-agent/app/，可由热更新整包替换
  appDir = path.join(vtDir, 'app');
} else {
  projectRoot = path.join(__dirname, '..');
  vtDir = path.join(projectRoot, VT_DIR_NAME);
  // 开发形态：直接使用仓库里的源码
  appDir = projectRoot;
}
const publicDir = path.join(appDir, 'public');
const vtSourceFile = packaged ? path.join(appDir, 'vt.js') : path.join(projectRoot, 'agent', 'vt.js');

/** 兼容旧布局：<项目根>/vt-agent/ 里如有旧存档/接入器数据，复制进 .vt-agent/ 后把旧目录收进 .vt-agent/legacy-backup */
function migrateLegacyLayout() {
  const legacy = path.join(projectRoot, 'vt-agent');
  if (path.resolve(legacy) === path.resolve(vtDir)) return;
  if (!fs.existsSync(legacy)) return;
  try {
    if (!fs.statSync(legacy).isDirectory()) return;
    const names = fs.readdirSync(legacy);
    if (!names.length) {
      try { fs.rmdirSync(legacy); } catch { /* ignore */ }
      return;
    }
    fs.mkdirSync(vtDir, { recursive: true });
    // 旧 state.json（优先）或旧 snapshot.json → 新 state.json；新文件已存在时不覆盖
    const legacyState = path.join(legacy, 'state.json');
    const legacySnap = path.join(legacy, 'snapshot.json');
    const stateFile = path.join(vtDir, 'state.json');
    if (!fs.existsSync(stateFile)) {
      if (fs.existsSync(legacyState)) fs.copyFileSync(legacyState, stateFile);
      else if (fs.existsSync(legacySnap)) fs.copyFileSync(legacySnap, stateFile);
    }
    // 旧 agents/ → 新 agents/（已存在的文件不覆盖）
    const srcAgents = path.join(legacy, 'agents');
    const dstAgents = path.join(vtDir, 'agents');
    if (fs.existsSync(srcAgents) && fs.statSync(srcAgents).isDirectory()) {
      fs.mkdirSync(dstAgents, { recursive: true });
      for (const name of fs.readdirSync(srcAgents)) {
        const src = path.join(srcAgents, name);
        const dst = path.join(dstAgents, name);
        if (fs.existsSync(dst)) continue;
        try {
          if (fs.statSync(src).isDirectory()) fs.cpSync(src, dst, { recursive: true });
          else fs.copyFileSync(src, dst);
        } catch { /* ignore */ }
      }
    }
    // 旧目录搬到 .vt-agent/legacy-backup，保持项目根目录干净且不丢数据
    const backup = path.join(vtDir, 'legacy-backup');
    try {
      if (!fs.existsSync(backup)) fs.renameSync(legacy, backup);
      else fs.rmSync(legacy, { recursive: true, force: true });
    } catch { /* 旧进程还占用时下次启动再搬 */ }
  } catch {
    /* 迁移失败不阻塞启动，保留旧目录 */
  }
}
migrateLegacyLayout();

const VT_IGNORE_MARK_START = '# >>> VirtualTeam runtime files (software itself, do not commit) >>>';
const VT_IGNORE_MARK_END = '# <<< VirtualTeam runtime files <<<';
// 旧版中文标记块：仅用于启动时把旧项目 .gitignore 里的旧块原地迁移为英文块
const VT_IGNORE_MARK_START_LEGACY = '# >>> VirtualTeam 运行文件（软件自身，不属于项目，禁止提交）>>>';
const VT_IGNORE_MARK_END_LEGACY = '# <<< VirtualTeam <<<';
const VT_IGNORE_ENTRIES = ['/.vt-agent/'];

/** 本次运行的地址信息（server.listen 成功前 port 为 0） */
const ctx = { host: '127.0.0.1', port: 0 };
function setEndpoint(host, port) {
  ctx.host = host || '127.0.0.1';
  ctx.port = Number(port) || 0;
}
function displayHost() {
  return ctx.host === '0.0.0.0' || ctx.host === '::' ? '127.0.0.1' : ctx.host;
}
function httpUrl() {
  return `http://${displayHost()}:${ctx.port}`;
}
function wsUrl() {
  return `ws://${displayHost()}:${ctx.port}/ws`;
}

/** 确保项目根目录的 .gitignore 里有一段稳定的 VirtualTeam 忽略块（只排除 .vt-agent/） */
function ensureGitignore() {
  const file = path.join(projectRoot, '.gitignore');
  const blockLines = [VT_IGNORE_MARK_START, ...VT_IGNORE_ENTRIES, VT_IGNORE_MARK_END];
  try {
    let cur = '';
    let exists = false;
    try {
      cur = fs.readFileSync(file, 'utf8');
      exists = true;
    } catch {
      /* 不存在则新建 */
    }
    const lines = cur.split(/\r?\n/);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();

    // 找出所有完整标记块（新英文块 + 旧中文块），兼容旧块迁移并避免重复块
    const blocks = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      let endMark = null;
      if (line === VT_IGNORE_MARK_START) endMark = VT_IGNORE_MARK_END;
      else if (line === VT_IGNORE_MARK_START_LEGACY) endMark = VT_IGNORE_MARK_END_LEGACY;
      if (!endMark) continue;
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== endMark) j++;
      if (j < lines.length) {
        blocks.push({ start: i, end: j });
        i = j;
      }
    }

    if (blocks.length) {
      // 就地在第一段标记块的位置写入最新英文块；其余旧块/重复块整段移除，用户其他规则不动
      const first = blocks[0];
      const skip = new Set();
      for (const r of blocks) for (let i = r.start; i <= r.end; i++) skip.add(i);
      const out = [];
      for (let i = 0; i < lines.length; i++) {
        if (i === first.start) {
          out.push(...blockLines);
          continue;
        }
        if (skip.has(i)) continue;
        out.push(lines[i]);
      }
      const next = out.join('\n') + '\n';
      if (next === cur) return 'present';
      fs.writeFileSync(file, next, 'utf8');
      return 'updated';
    }

    // 没有新/旧标记块：保留原有规则并追加英文块
    const trimmed = lines.join('\n').replace(/\s+$/, '');
    const next = (trimmed ? trimmed + '\n\n' : '') + blockLines.join('\n') + '\n';
    fs.writeFileSync(file, next, 'utf8');
    return exists ? 'updated' : 'created';
  } catch (e) {
    console.error('[gitignore] update failed: ' + e.message);
    return 'error';
  }
}

module.exports = {
  packaged,
  projectRoot,
  vtDir,
  appDir,
  publicDir,
  vtSourceFile,
  VT_DIR_NAME,
  ctx,
  setEndpoint,
  httpUrl,
  wsUrl,
  ensureGitignore,
  VT_IGNORE_ENTRIES,
  VT_IGNORE_MARK_START,
  VT_IGNORE_MARK_END,
};
