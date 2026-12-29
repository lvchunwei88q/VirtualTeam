'use strict';

const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');
const runtime = require('./runtime');

/**
 * 唯一一份保存数据：<项目根>/.vt-agent/state.json，保存即覆盖，不需要名字、没有多存档。
 * - 启动时自动读取恢复
 * - 每 10 分钟自动保存（可用 VT_AUTOSAVE_MS 环境变量覆盖，仅测试用）
 * - 也可手动“保存”
 * - “清空”会重置内存状态并删除这份保存数据
 */
const AUTO_SAVE_MS = Number(process.env.VT_AUTOSAVE_MS) > 0
  ? Number(process.env.VT_AUTOSAVE_MS)
  : 10 * 60 * 1000;

const FILE = path.join(runtime.vtDir, 'state.json');

// 旧版数据位置（兼容读取 + 清空时一并删掉，避免清空后又被旧文件复活）
function legacyFiles() {
  const list = [
    path.join(runtime.vtDir, 'snapshot.json'),
    path.join(runtime.projectRoot, 'vt-agent', 'snapshot.json'),
  ];
  const dirs = [
    path.join(runtime.vtDir, 'snapshots'),
    path.join(runtime.projectRoot, 'vt-agent', 'snapshots'),
  ];
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      const names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
      const files = names
        .map((n) => path.join(dir, n))
        .sort((a, b) => {
          try { return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs; } catch { return 0; }
        });
      if (files.length) list.push(files[0]);
    } catch { /* ignore */ }
  }
  return list.filter((p) => p !== FILE);
}

function parseFile(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    return data;
  } catch {
    return null;
  }
}

/** 若还没有 state.json，把旧版 snapshot.json 兼容迁移成 state.json */
function migrateLegacy() {
  if (fs.existsSync(FILE)) return;
  for (const file of legacyFiles()) {
    if (!fs.existsSync(file)) continue;
    const data = parseFile(file);
    if (!data) continue;
    try {
      fs.mkdirSync(path.dirname(FILE), { recursive: true });
      fs.copyFileSync(file, FILE);
    } catch { /* ignore */ }
    return;
  }
}

/** 读取保存数据：主文件 state.json 优先，没有则兼容读取旧 snapshot；不存在返回 null */
function read() {
  migrateLegacy();
  if (!fs.existsSync(FILE)) return null;
  return parseFile(FILE);
}

function metaOf(raw) {
  if (!raw) return null;
  return {
    savedAt: raw.savedAt || raw.createdAt || null,
    savedBy: raw.savedBy || null,
    reason: raw.reason || 'manual',
    directive: raw.directive && raw.directive.text ? raw.directive.text : null,
    messageCount: Array.isArray(raw.messages) ? raw.messages.length : 0,
    taskCount: Array.isArray(raw.tasks) ? raw.tasks.length : 0,
    noteCount: Array.isArray(raw.notes) ? raw.notes.length : 0,
    agentCount: Array.isArray(raw.agents) ? raw.agents.length : 0,
  };
}

/** 当前保存数据的摘要（供界面展示“上次保存”），没有保存过返回 null */
function meta() {
  return metaOf(read());
}

/** 保存当前全部状态到唯一文件 state.json（保存即覆盖） */
function save({ by = null, reason = 'manual' } = {}) {
  const full = store.exportState();
  const payload = {
    app: 'VirtualTeam',
    format: 3,
    savedAt: Date.now(),
    savedBy: by ? { id: by.id || null, name: by.name || null, role: by.role || 'human' } : null,
    reason,
    ...full,
  };
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const tmp = FILE + '.tmp';
  const body = JSON.stringify(payload, null, 2);
  fs.writeFileSync(tmp, body, 'utf8');
  try {
    fs.renameSync(tmp, FILE);
  } catch (e) {
    // Windows 上目标被短暂占用时兜底
    try { fs.unlinkSync(FILE); } catch { /* ignore */ }
    fs.renameSync(tmp, FILE);
  }
  return metaOf(payload);
}

/** 删除保存数据（清空时用）：主文件和旧版兼容文件都清掉，避免重启后旧数据复活 */
function remove() {
  const targets = [FILE, ...legacyFiles()];
  const dirs = [
    path.join(runtime.vtDir, 'snapshots'),
    path.join(runtime.projectRoot, 'vt-agent', 'snapshots'),
  ];
  let removed = false;
  for (const file of targets) {
    try {
      if (fs.existsSync(file)) {
        fs.unlinkSync(file);
        removed = true;
      }
    } catch { /* ignore */ }
  }
  try { if (fs.existsSync(FILE + '.tmp')) fs.unlinkSync(FILE + '.tmp'); } catch { /* ignore */ }
  for (const dir of dirs) {
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        removed = true;
      }
    } catch { /* ignore */ }
  }
  return removed;
}

let autoTimer = null;

/** 定时自动保存；空团队且从未保存过时跳过，避免凭空生成空数据 */
function startAutoSave({ onSaved = null, onError = null } = {}) {
  stopAutoSave();
  autoTimer = setInterval(() => {
    try {
      if (!store.hasContent() && !fs.existsSync(FILE)) return;
      const m = save({ by: null, reason: 'auto' });
      if (typeof onSaved === 'function') onSaved(m);
    } catch (e) {
      if (typeof onError === 'function') onError(e);
    }
  }, AUTO_SAVE_MS);
  if (autoTimer.unref) autoTimer.unref();
}

function stopAutoSave() {
  if (autoTimer) clearInterval(autoTimer);
  autoTimer = null;
}

module.exports = {
  FILE,
  AUTO_SAVE_MS,
  read,
  meta,
  metaOf,
  save,
  remove,
  startAutoSave,
  stopAutoSave,
};