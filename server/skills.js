'use strict';

const fs = require('node:fs');
const path = require('node:path');
const runtime = require('./runtime');

/**
 * Skill 技能存储（.vt-agent/skills/）：
 * - 每个技能一个 Markdown 内容文件 <id>.md；元数据统一在同目录 index.json。
 * - 默认内置技能与队长上传的技能使用完全相同的字段、目录与管理能力，不设 builtIn 特殊标记。
 * - 写盘用临时文件 + rename 原子保存 index.json；失败时清理/回滚新增或删除的文件。
 */

const DIR = path.join(runtime.vtDir, 'skills');
const INDEX_FILE = path.join(DIR, 'index.json');
const MAX_CONTENT_BYTES = 65536; // 单文件 UTF-8 ≤ 64KB
const MAX_TOTAL_BYTES = 262144; // 全部技能内容总大小 ≤ 256KB
const MAX_SKILLS = 20; // 技能总数 ≤ 20
const TARGETS = ['manager', 'worker', 'all'];
const NAME_MAX = 80;
const DESC_MAX = 120;
const FILE_NAME_MAX = 200;
const ID_RE = /^skill_\d+$/;

class SkillError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'SkillError';
    this.status = status;
    this.code = code;
  }
}

const fail = (status, code, message) => {
  throw new SkillError(status, code, message);
};

const DEFAULT_SKILLS = [
  {
    name: '复述确认再开工',
    target: 'manager',
    fileName: '复述确认再开工.md',
    content: [
      '# 复述确认再开工',
      '',
      '人类队长下达新方向、新需求或修改意见时，先不要创建任务、派活或开工。先用自己话复述目标、范围、关键约束、不做什么、验收标准与初步计划，并向队长确认（有歧义时给出选项）；只有队长明确确认后，才拆任务、发 task.create 并组织团队开工。',
      '',
    ].join('\n'),
  },
  {
    name: '遇问题先报经理',
    target: 'worker',
    fileName: '遇问题先报经理.md',
    content: [
      '# 遇问题先报经理',
      '',
      '员工执行任务遇到需求歧义、验收标准不清、方案冲突、阻塞风险、依赖缺失、超出任务范围或需要改变既有计划时，先暂停并 @经理 汇报：遇到什么问题、已经查过/尝试过什么、可选方案与建议；等经理拍板，不自行实施，让经理随时掌握全局。',
      '',
    ].join('\n'),
  },
  {
    name: '严格审核不糊弄',
    target: 'all',
    fileName: '严格审核不糊弄.md',
    content: [
      '# 严格审核不糊弄',
      '',
      '所有 AI 严禁糊弄、走过场或“没证据就通过”：',
      '',
      '- 开发者必须先自检（自己先审查自己写的对不对），但作者本人不能给自己最终 approve，也不能自己给自己发门禁通过；',
      '- 另一位 AI（CI / 独立审核者 / 测试）必须独立复核并给出结构化结果（approve / reject + 问题列表 + 证据），不能只在聊天里说“没问题”；',
      '- 测试与复核要多测几遍、换边界与反例复测，不能只跑一遍就下结论；',
      '- 若问题本次出现、下次执行又消失或复现不稳定，必须如实报告经理；多次测试仍无法定位或无法解决，报告经理汇总后由经理报告队长；',
      '- 发现问题必须写清文件与行号、复现步骤、实际/期望结果与证据，不得淡化、隐瞒或带病放行；',
      '- 任务提交验收必须附验收证据：改动文件 / commit、自检命令 + 退出码 + 输出摘要、测试结果、UI 截图或接口返回、风险与回滚说明；',
      '- CI / 独立复核不通过必须如实写明 FAIL 与原因并阻断发布，经理不得绕过测试 / CI 失败强行通过；',
      '- 任何 AI 未收到 kicked 或明确下线指令前，不得以“已待命 / 保持等待”结束回合，必须保持 wait 循环，断联也要自动重连继续等待。',
      '',
    ].join('\n'),
  },
  {
    name: '多AI协作使用Git工作树',
    target: 'all',
    fileName: '多AI协作使用Git工作树.md',
    content: [
      '# 多 AI 协作使用 Git 工作树',
      '',
      '多个 AI 同时修改同一个项目或同一个文件时，禁止直接在主工作区并发编辑，必须使用 Git 工作树（git worktree）隔离：',
      '',
      '- 动手前先确认主工作区状态与当前基线 commit；每个 AI 从同一基线创建自己的临时分支与独立 worktree（建议放在 `.vt-agent/worktrees/<任务id>-<名字>` 或项目外临时目录，绝不提交进 Git）；',
      '- 在各自 worktree 内修改、自检、测试并 commit（提交信息写清任务 id）；主工作区保持干净，不直接覆盖别人的文件；',
      '- 同一文件同一时间由一位 AI 负责落盘；需要多人接力时，等上一位完成提交/合并后，下一位先同步最新主线再改；',
      '- 改动完成后按任务流程交付并合并回主项目：先同步主项目最新提交，再合并/cherry-pick 自己的提交；有冲突由合并者解决并复测，不能强行覆盖；',
      '- 合并完成后立即清理：`git worktree remove <路径>` 并删除已合并的临时分支，确认无残留 worktree、临时目录或未提交改动，并经经理/审核确认；',
      '- 不提交 `.vt-agent/`，不擅自 force push 或改写已推送历史；合并与清理结果要在回报里写清 worktree 路径、分支、commit 哈希与清理结果。',
      '',
      '适用范围：多个 AI 并行修改同一项目/同一文件时强制使用；单 AI 独占文件的小修可沿用普通流程，但推荐并行代码任务统一使用 worktree。',
    ].join('\n'),
  },
];

// 内存镜像：meta 仅保存元数据；content 始终从磁盘 <id>.md 读取（确保以文件系统为唯一真源）
let current = { counter: 0, metas: [] };

function idNum(id) {
  const m = String(id || '').match(/^skill_(\d+)$/);
  return m ? Number(m[1]) : 0;
}

function contentFile(id) {
  return path.join(DIR, `${id}.md`);
}

function sortedMetas() {
  return current.metas
    .slice()
    .sort((a, b) => idNum(a.id) - idNum(b.id))
    .map((m) => ({ ...m }));
}

function readContent(meta) {
  try {
    return fs.readFileSync(contentFile(meta.id), 'utf8');
  } catch {
    return null;
  }
}

function fullOf(meta) {
  const content = readContent(meta);
  if (content === null) return null;
  return { ...meta, content };
}

function computeDescription(content) {
  const lines = String(content || '').split('\n');
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (/^#{1,6}(\s|$)/.test(t) || t.startsWith('#')) continue;
    return t.slice(0, DESC_MAX);
  }
  return '';
}

function normalizeContent(raw) {
  if (raw === undefined || raw === null) fail(400, 'empty_content', '技能文件不能为空');
  if (typeof raw !== 'string') fail(400, 'bad_content', '技能内容必须是 UTF-8 文本');
  const content = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (content.includes('\0')) fail(400, 'bad_content', '技能内容包含非法字符');
  if (!content.trim()) fail(400, 'empty_content', '技能文件不能为空');
  return content;
}

function validateFileName(raw) {
  const s = String(raw ?? '').trim().replace(/\\/g, '/');
  const base = path.posix.basename(s);
  if (!base || base === '.' || base === '..') fail(415, 'unsupported_file', '仅支持 .md / .markdown 技能文件');
  if (!/\.(?:md|markdown)$/i.test(base)) fail(415, 'unsupported_file', '仅支持 .md / .markdown 技能文件');
  if (base.length > FILE_NAME_MAX) fail(400, 'bad_file_name', '技能文件名过长');
  return base;
}

function defaultNameOf(fileName) {
  return fileName.replace(/\.(?:md|markdown)$/i, '').trim();
}

function validateName(raw, selfId) {
  const name = String(raw ?? '').trim();
  if (!name) fail(400, 'bad_name', '技能名称不能为空');
  if (name.length > NAME_MAX) fail(400, 'bad_name', `技能名称不能超过 ${NAME_MAX} 字`);
  const dup = current.metas.some((m) => m.id !== selfId && m.name === name);
  if (dup) fail(409, 'duplicate_name', '已有同名技能，请修改名称');
  return name;
}

function validateTarget(target) {
  if (!TARGETS.includes(target)) fail(400, 'bad_target', '适用范围只能是 manager / worker / all');
  return target;
}

function writeIndexAtomic(metas, counter) {
  fs.mkdirSync(DIR, { recursive: true });
  const payload = {
    version: 1,
    counters: { skill: counter },
    skills: metas
      .slice()
      .sort((a, b) => idNum(a.id) - idNum(b.id))
      .map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        target: m.target,
        enabled: !!m.enabled,
        fileName: m.fileName,
        size: m.size,
        createdAt: m.createdAt,
        updatedAt: m.updatedAt,
      })),
  };
  const tmp = path.join(DIR, `.index.json.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  try {
    fs.renameSync(tmp, INDEX_FILE);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {
      /* ignore */
    }
    throw err;
  }
}

function seedDefaults() {
  fs.mkdirSync(DIR, { recursive: true });
  const now = Date.now();
  const metas = [];
  const written = [];
  try {
    DEFAULT_SKILLS.forEach((item, i) => {
      const id = `skill_${i + 1}`;
      const content = normalizeContent(item.content);
      const file = contentFile(id);
      fs.writeFileSync(file, content, 'utf8');
      written.push(file);
      metas.push({
        id,
        name: item.name,
        description: computeDescription(content),
        target: item.target,
        enabled: true,
        fileName: item.fileName,
        size: Buffer.byteLength(content, 'utf8'),
        createdAt: now,
        updatedAt: now,
      });
    });
    writeIndexAtomic(metas, metas.length);
  } catch (err) {
    for (const file of written) {
      try {
        fs.unlinkSync(file);
      } catch {
        /* ignore */
      }
    }
    throw err;
  }
  current = { counter: metas.length, metas };
}

/**
 * 已有实例启动/加载时补种缺失的默认技能：按名称判重，不重复、不覆盖用户已有同名技能（用户改动原样保留）。
 */
function seedMissingDefaults() {
  const existingNames = new Set(current.metas.map((m) => m.name));
  const missing = DEFAULT_SKILLS.filter((item) => !existingNames.has(item.name));
  if (!missing.length) return;
  fs.mkdirSync(DIR, { recursive: true });
  const metas = [...current.metas];
  const written = [];
  let counter = current.counter;
  const nowTs = Date.now();
  try {
    for (const item of missing) {
      if (metas.length >= MAX_SKILLS) break;
      const used = new Set(metas.map((m) => idNum(m.id)));
      let n = counter + 1;
      while (used.has(n) || fs.existsSync(contentFile(`skill_${n}`))) n += 1;
      const id = `skill_${n}`;
      const content = normalizeContent(item.content);
      const file = contentFile(id);
      fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx' });
      written.push(file);
      metas.push({
        id,
        name: item.name,
        description: computeDescription(content),
        target: item.target,
        enabled: true,
        fileName: item.fileName,
        size: Buffer.byteLength(content, 'utf8'),
        createdAt: nowTs,
        updatedAt: nowTs,
      });
      counter = n;
    }
    if (metas.length !== current.metas.length) {
      writeIndexAtomic(metas, counter);
      current = { counter, metas };
    }
  } catch (err) {
    for (const file of written) {
      try {
        fs.unlinkSync(file);
      } catch {
        /* ignore */
      }
    }
    // 补种默认技能失败不阻断服务启动；下次启动会再尝试
  }
}

/** 启动初始化：首次创建目录并解压默认技能；已有索引按索引加载并补种缺失默认技能，不覆盖用户改动 */
function init() {
  fs.mkdirSync(DIR, { recursive: true });
  if (!fs.existsSync(INDEX_FILE)) {
    seedDefaults();
    return;
  }
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    if (!saved || !Array.isArray(saved.skills)) throw new Error('index.json 缺少 skills 数组');
  } catch (err) {
    // 索引损坏：备份后重建默认技能，避免服务无法启动
    try {
      fs.renameSync(INDEX_FILE, `${INDEX_FILE}.corrupt-${Date.now()}`);
    } catch {
      /* ignore */
    }
    seedDefaults();
    return;
  }
  const metas = [];
  const seen = new Set();
  for (const raw of saved.skills) {
    if (!raw || typeof raw !== 'object') continue;
    if (!ID_RE.test(String(raw.id || '')) || seen.has(raw.id)) continue;
    const content = readContent({ id: raw.id });
    if (content === null) continue; // 缺失内容文件的条目忽略
    const fileName = (() => {
      try {
        return validateFileName(raw.fileName || `${raw.id}.md`);
      } catch {
        return `${raw.id}.md`;
      }
    })();
    const name = String(raw.name || '').trim() || fileName.replace(/\.(?:md|markdown)$/i, '') || raw.id;
    const size = Buffer.byteLength(content, 'utf8');
    const createdAt = Number(raw.createdAt) || Date.now();
    metas.push({
      id: raw.id,
      name: name.slice(0, NAME_MAX),
      description: typeof raw.description === 'string' ? raw.description.slice(0, DESC_MAX) : computeDescription(content),
      target: TARGETS.includes(raw.target) ? raw.target : 'all',
      enabled: raw.enabled !== false,
      fileName,
      size,
      createdAt,
      updatedAt: Number(raw.updatedAt) || createdAt,
    });
    seen.add(raw.id);
  }
  metas.sort((a, b) => idNum(a.id) - idNum(b.id));
  if (metas.length > MAX_SKILLS) metas.length = MAX_SKILLS;
  const counter = Math.max(Number(saved.counters && saved.counters.skill) || 0, metas.reduce((m, x) => Math.max(m, idNum(x.id)), 0));
  current = { counter, metas };
  // 已有实例补齐缺失的默认技能（含「严格审核不糊弄」「多AI协作使用Git工作树」；按名称不重复、不覆盖用户改动）
  seedMissingDefaults();
  // 清理掉缺失/被截断条目时，同步回写索引
  try {
    writeIndexAtomic(current.metas, current.counter);
  } catch {
    /* 回写失败不阻断服务启动，下次变更时还会再写 */
  }
}

/** 清空全部数据时调用：删除技能目录内容并重新解压默认技能 */
function reset() {
  fs.rmSync(DIR, { recursive: true, force: true });
  seedDefaults();
}

function skillsMeta() {
  return sortedMetas();
}

function getAll() {
  return sortedMetas()
    .map(fullOf)
    .filter(Boolean);
}

function skillsFor(role) {
  const allowed = role === 'manager' ? ['manager', 'all'] : role === 'worker' ? ['worker', 'all'] : role === 'human' ? TARGETS : [];
  return sortedMetas()
    .filter((m) => m.enabled && allowed.includes(m.target))
    .map(fullOf)
    .filter(Boolean);
}

function findMeta(id) {
  if (!ID_RE.test(String(id || ''))) return null;
  return current.metas.find((m) => m.id === id) || null;
}

function addSkill({ fileName, name, target, content }) {
  const cleanFile = validateFileName(fileName);
  const cleanContent = normalizeContent(content);
  const size = Buffer.byteLength(cleanContent, 'utf8');
  if (size > MAX_CONTENT_BYTES) fail(413, 'too_large', '技能文件不能超过 64KB');
  const cleanTarget = validateTarget(target);
  const rawName = name !== undefined && name !== null && String(name).trim() ? name : defaultNameOf(cleanFile);
  const cleanName = validateName(rawName, null);
  if (current.metas.length >= MAX_SKILLS) {
    fail(413, 'too_many', `技能数量已达上限（最多 ${MAX_SKILLS} 个技能）`);
  }
  const total = current.metas.reduce((sum, m) => sum + (Number(m.size) || 0), 0);
  if (total + size > MAX_TOTAL_BYTES) {
    fail(413, 'total_too_large', `全部技能总大小不能超过 256KB（当前已用 ${total} 字节，本次 ${size} 字节，上限 ${MAX_TOTAL_BYTES} 字节）`);
  }
  let n = current.counter + 1;
  const used = new Set(current.metas.map((m) => idNum(m.id)));
  while (used.has(n) || fs.existsSync(contentFile(`skill_${n}`))) n += 1;
  const id = `skill_${n}`;
  const file = contentFile(id);
  const now = Date.now();
  const meta = {
    id,
    name: cleanName,
    description: computeDescription(cleanContent),
    target: cleanTarget,
    enabled: true,
    fileName: cleanFile,
    size,
    createdAt: now,
    updatedAt: now,
  };
  const nextMetas = [...current.metas, meta];
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(file, cleanContent, { encoding: 'utf8', flag: 'wx' });
  } catch {
    fail(500, 'internal', '写入技能文件失败');
  }
  try {
    writeIndexAtomic(nextMetas, n);
  } catch {
    try {
      fs.unlinkSync(file);
    } catch {
      /* ignore */
    }
    fail(500, 'internal', '保存技能索引失败');
  }
  current = { counter: Math.max(current.counter, n), metas: nextMetas };
  return { ...meta, content: cleanContent };
}

function updateSkill(id, patch = {}) {
  const meta = findMeta(id);
  if (!meta) fail(404, 'not_found', '找不到该技能');
  const nextMeta = { ...meta };
  let changed = false;
  if (Object.prototype.hasOwnProperty.call(patch, 'enabled')) {
    if (typeof patch.enabled !== 'boolean') fail(400, 'bad_enabled', 'enabled 必须是布尔值');
    if (nextMeta.enabled !== patch.enabled) {
      nextMeta.enabled = patch.enabled;
      changed = true;
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'target')) {
    const target = validateTarget(patch.target);
    if (nextMeta.target !== target) {
      nextMeta.target = target;
      changed = true;
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'name')) {
    const name = validateName(patch.name, id);
    if (nextMeta.name !== name) {
      nextMeta.name = name;
      changed = true;
    }
  }
  if (!changed) return { ...meta };
  nextMeta.updatedAt = Date.now();
  const nextMetas = current.metas.map((m) => (m.id === id ? nextMeta : m));
  try {
    writeIndexAtomic(nextMetas, current.counter);
  } catch {
    fail(500, 'internal', '保存技能索引失败');
  }
  current = { ...current, metas: nextMetas };
  return { ...nextMeta };
}

function deleteSkill(id) {
  const meta = findMeta(id);
  if (!meta) fail(404, 'not_found', '找不到该技能');
  const file = contentFile(id);
  const nextMetas = current.metas.filter((m) => m.id !== id);
  try {
    writeIndexAtomic(nextMetas, current.counter);
  } catch {
    fail(500, 'internal', '保存技能索引失败');
  }
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    // 回滚索引，避免索引与磁盘不一致
    try {
      writeIndexAtomic(current.metas, current.counter);
    } catch {
      /* ignore */
    }
    fail(500, 'internal', '删除技能文件失败');
  }
  current = { ...current, metas: nextMetas };
  return true;
}

module.exports = {
  DIR,
  INDEX_FILE,
  MAX_CONTENT_BYTES,
  MAX_TOTAL_BYTES,
  MAX_SKILLS,
  TARGETS,
  SkillError,
  init,
  reset,
  skillsMeta,
  skillsFor,
  getAll,
  addSkill,
  updateSkill,
  deleteSkill,
};