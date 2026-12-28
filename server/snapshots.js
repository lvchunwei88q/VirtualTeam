'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const store = require('./store');
const runtime = require('./runtime');

// 存档放在项目根目录的 data/snapshots（exe 形态下就是 exe 所在目录）
const DIR = path.join(runtime.projectRoot, 'data', 'snapshots');

function ensureDir() {
  fs.mkdirSync(DIR, { recursive: true });
}

function safeId(id) {
  return /^[A-Za-z0-9_-]{4,64}$/.test(String(id || ''));
}

function list() {
  ensureDir();
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json'));
  return files
    .map((file) => {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'));
        return {
          id: raw.id,
          label: raw.label,
          createdAt: raw.createdAt,
          noteCount: (raw.notes || []).length,
          agentCount: (raw.agents || []).length,
          directive: raw.directive ? raw.directive.text : null,
        };
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

function save({ label, by }) {
  ensureDir();
  const stamp = new Date();
  const id = `${stamp.toISOString().replace(/[-:]/g, '').replace(/\..+/, '')}-${crypto.randomBytes(3).toString('hex')}`;
  const s = store.state;
  const payload = {
    id,
    label: String(label || '').trim() || `存档 ${stamp.toLocaleString('zh-CN')}`,
    createdAt: Date.now(),
    savedBy: by ? { id: by.id, name: by.name, role: by.role } : null,
    directive: s.directive,
    notes: s.notes,
    agents: s.agents.map((a) => ({
      name: a.name,
      role: a.role,
      duty: a.duty,
      caps: a.caps,
      doneCount: a.doneCount,
    })),
  };
  fs.writeFileSync(path.join(DIR, `${id}.json`), JSON.stringify(payload, null, 2), 'utf8');
  return { id: payload.id, label: payload.label, createdAt: payload.createdAt, noteCount: payload.notes.length, agentCount: payload.agents.length };
}

function read(id) {
  if (!safeId(id)) return null;
  const file = path.join(DIR, `${id}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function remove(id) {
  if (!safeId(id)) return false;
  const file = path.join(DIR, `${id}.json`);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}

module.exports = { list, save, read, remove, DIR };
