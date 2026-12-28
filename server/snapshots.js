'use strict';

const fs = require('node:fs');
const path = require('node:path');
const store = require('./store');
const runtime = require('./runtime');

// 每个项目只有一份存档：固定文件 <项目根目录>/vt-agent/snapshot.json，保存即覆盖
const FILE = path.join(runtime.vtDir, 'snapshot.json');
const LEGACY_DIR = path.join(runtime.vtDir, 'snapshots');

function ensureDir() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
}

function metaOf(raw) {
  return {
    id: 'snapshot',
    label: raw.label || '项目存档',
    createdAt: raw.createdAt,
    savedBy: raw.savedBy || null,
    format: raw.format || 1,
    directive: raw.directive ? raw.directive.text : null,
    messageCount: (raw.messages || []).length,
    taskCount: (raw.tasks || []).length,
    noteCount: (raw.notes || []).length,
    agentCount: (raw.agents || []).length,
  };
}

/** 兼容旧版多文件存档：若还没有 snapshot.json 但旧 snapshots/ 里有文件，取最新一份迁移成唯一存档 */
function migrateLegacy() {
  if (fs.existsSync(FILE)) return;
  try {
    if (!fs.existsSync(LEGACY_DIR)) return;
    const files = fs
      .readdirSync(LEGACY_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(LEGACY_DIR, f), 'utf8'));
          return { f, at: raw.createdAt || 0 };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.at - a.at);
    if (!files.length) return;
    ensureDir();
    fs.copyFileSync(path.join(LEGACY_DIR, files[0].f), FILE);
  } catch {
    /* 迁移失败不影响使用 */
  }
}

function read() {
  migrateLegacy();
  if (!fs.existsSync(FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return null;
  }
}

function meta() {
  const raw = read();
  return raw ? metaOf(raw) : null;
}

/** 保存当前全部状态到唯一存档；已有则直接覆盖，不需要名字 */
function save({ by } = {}) {
  ensureDir();
  const full = store.exportSnapshot();
  const payload = {
    id: 'snapshot',
    format: 2,
    label: '项目存档',
    createdAt: Date.now(),
    savedBy: by ? { id: by.id, name: by.name, role: by.role } : null,
    ...full,
  };
  fs.writeFileSync(FILE, JSON.stringify(payload, null, 2), 'utf8');
  return metaOf(payload);
}

function remove() {
  migrateLegacy();
  if (!fs.existsSync(FILE)) return false;
  fs.unlinkSync(FILE);
  return true;
}

module.exports = { read, meta, save, remove, FILE };