'use strict';

/**
 * 打包脚本：
 *   1. 生成可热更新的业务代码包 release/（会被 git 跟踪并推到 GitHub）
 *        release/app/server.cjs      业务服务端单文件 bundle（含 HTTP + H5 静态服务 + WebSocket + ws 依赖）
 *        release/app/public/         H5 页面源码（index.html / app.js / styles.css / 图片）
 *        release/app/vt.js           官方接入器源码
 *        release/manifest.json       版本号 / releaseId / 每个文件的 sha256 与大小
 *        release/app/version.json    本地已安装版本信息（不列入 manifest.files）
 *   2. 生成轻量启动器 exe（只包含「热更新 + 加载 .vt-agent/app/server.cjs」的引导代码，不内嵌业务源码，保留控制台子系统显示命令行窗口）
 *        dist/.vt-agent/VirtualTeam.exe（保留控制台子系统：双击会显示命令行窗口）
 *        同时复制一份到仓库 .vt-agent/VirtualTeam.exe，并把 release/app 同步到 .vt-agent/app
 *
 * 热更新流程（用户机器上的 VirtualTeam.exe）：
 *   启动 → 5 秒内探测 GitHub 上的 release/manifest.json → 不可达就直接用本地 .vt-agent/app/
 *   → 可达且 releaseId 变化则下载到 .vt-agent/app.next/、校验 sha256 与语法后原子替换 .vt-agent/app/
 *   → 用内嵌 Node 运行时加载执行 .vt-agent/app/server.cjs（只做服务器 + H5 服务器，浏览器/VS Code 访问）
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const AGENT_VT = path.join(ROOT, 'agent', 'vt.js');
const DIST = path.join(ROOT, 'dist');
const RELEASE = path.join(ROOT, 'release');
const RELEASE_APP = path.join(RELEASE, 'app');
const BUNDLE = path.join(DIST, 'bootstrap.cjs');
const BLOB = path.join(DIST, 'sea-prep.blob');
const SEA_CONFIG = path.join(DIST, 'sea-config.json');
const OUT_EXE = path.join(DIST, '.vt-agent', process.env.VT_EXE_NAME || 'VirtualTeam.exe');
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

/** 读取 exe 的 PE 子系统（3 = WINDOWS_CUI 控制台，保持显示控制台窗口，不做 GUI 隐藏） */
function reportSubsystem(exePath) {
  const buf = fs.readFileSync(exePath);
  if (buf.length < 0x40 || buf.toString('ascii', 0, 2) !== 'MZ') throw new Error('不是有效的 PE 文件');
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw new Error('找不到 PE 头');
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  if (magic !== 0x10b && magic !== 0x20b) throw new Error('未知的可选头格式');
  const subsystem = buf.readUInt16LE(opt + 68);
  return subsystem === 3 ? '子系统 3(控制台，显示命令行窗口)' : `子系统 ${subsystem}`;
}

function walk(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) walk(full, base, out);
    else out.push(full);
  }
  return out;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** 发布包中的文本文件统一为 LF，确保 manifest 哈希与 GitHub 上的 Git blob 字节一致（避免 Windows CRLF 导致热更新校验失败） */
const TEXT_EXTS = new Set(['.js', '.cjs', '.mjs', '.json', '.html', '.css', '.md', '.txt', '.svg']);
function normalizeReleaseEol(dir) {
  for (const full of walk(dir)) {
    if (!TEXT_EXTS.has(path.extname(full).toLowerCase())) continue;
    const buf = fs.readFileSync(full);
    const text = buf.toString('utf8');
    if (!text.includes('\r')) continue;
    fs.writeFileSync(full, Buffer.from(text.replace(/\r\n?/g, '\n'), 'utf8'));
  }
}

/** 生成 release/ 热更新包：业务服务端 bundle + H5 页面 + vt.js + manifest.json */
async function buildRelease(version) {
  fs.rmSync(RELEASE, { recursive: true, force: true });
  fs.mkdirSync(RELEASE_APP, { recursive: true });

  // 1) 业务服务端打成单文件 CJS（所有依赖打包进去，启动器直接加载；只依赖 Node 内置模块）
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server', 'index.js')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(RELEASE_APP, 'server.cjs'),
    external: ['bufferutil', 'utf-8-validate'],
    logLevel: 'warning',
  });

  // 2) 官方接入器与 H5 源码
  fs.copyFileSync(AGENT_VT, path.join(RELEASE_APP, 'vt.js'));
  fs.cpSync(PUBLIC, path.join(RELEASE_APP, 'public'), { recursive: true });

  // 统一 LF 后再计算清单与哈希，防止 Windows CRLF 工作区与 GitHub LF 内容字节不一致
  normalizeReleaseEol(RELEASE_APP);

  // 3) 计算文件清单与 releaseId（内容哈希；只要业务代码/页面/版本变化就会触发更新）
  const files = {};
  for (const full of walk(RELEASE_APP)) {
    const rel = path.relative(RELEASE_APP, full).split(path.sep).join('/');
    if (rel === 'version.json') continue;
    const buf = fs.readFileSync(full);
    files[rel] = { sha256: sha256(buf), size: buf.length };
  }
  const sorted = Object.keys(files).sort();
  const releaseId = sha256([version, ...sorted.map((rel) => `${rel}:${files[rel].sha256}`)].join('\n'));
  const builtAt = new Date().toISOString();

  // 4) 本地版本信息 + 远程 manifest（manifest.files 不含 version.json，启动器下载后自行写入）
  fs.writeFileSync(
    path.join(RELEASE_APP, 'version.json'),
    JSON.stringify({ app: 'VirtualTeam', version, releaseId, builtAt }, null, 2) + '\n',
    'utf8'
  );
  const manifest = {
    app: 'VirtualTeam',
    version,
    releaseId,
    builtAt,
    entry: 'server.cjs',
    files,
  };
  fs.writeFileSync(path.join(RELEASE, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log(`[build] 热更新包 release/ · v${version} · ${sorted.length} 个文件 · releaseId=${releaseId.slice(0, 12)}`);
  return { version, releaseId, builtAt, files: sorted };
}

/** 生成轻量启动器 exe（热更新 + 加载外部业务代码） */
async function buildBootstrapExe(version) {
  fs.mkdirSync(DIST, { recursive: true });
  fs.mkdirSync(path.dirname(OUT_EXE), { recursive: true });

  await esbuild.build({
    entryPoints: [path.join(ROOT, 'bootstrap', 'main.js')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: BUNDLE,
    logLevel: 'warning',
  });
  console.log(`[build] 启动器 bundle  ${path.relative(ROOT, BUNDLE)}  ${(fs.statSync(BUNDLE).size / 1024).toFixed(0)} KB`);

  fs.writeFileSync(
    SEA_CONFIG,
    JSON.stringify(
      {
        main: BUNDLE,
        output: BLOB,
        disableExperimentalSEAWarning: true,
        useSnapshot: false,
        useCodeCache: false,
      },
      null,
      2
    ),
    'utf8'
  );
  execFileSync(process.execPath, ['--experimental-sea-config', SEA_CONFIG], { stdio: 'inherit' });
  console.log(`[build] SEA blob  ${(fs.statSync(BLOB).size / 1024).toFixed(0)} KB`);

  fs.copyFileSync(process.execPath, OUT_EXE);
  const iconPath = path.join(ROOT, 'assets', 'icon.ico');
  if (fs.existsSync(iconPath)) {
    const { rcedit } = require('rcedit');
    const ver4 = /^\d+\.\d+\.\d+\.\d+$/.test(version) ? version : `${version}.0`;
    await rcedit(OUT_EXE, {
      icon: iconPath,
      'file-version': ver4,
      'product-version': ver4,
      'version-string': {
        ProductName: 'VirtualTeam',
        FileDescription: 'VirtualTeam · AI 虚拟团队指挥台（服务器 + 热更新启动器，显示控制台）',
        CompanyName: 'VirtualTeam',
        InternalName: 'VirtualTeam',
        OriginalFilename: 'VirtualTeam.exe',
      },
    });
    console.log('[build] 已写入 exe 图标与版本信息');
  } else {
    console.log('[build] 未找到 assets/icon.ico，跳过图标写入');
  }

  const { inject } = require('postject');
  await inject(OUT_EXE, 'NODE_SEA_BLOB', fs.readFileSync(BLOB), {
    sentinelFuse: FUSE,
    overwrite: true,
  });
  const sub = reportSubsystem(OUT_EXE);
  console.log(`[build] 启动器 exe 已完成（${sub}）  ${OUT_EXE}  ${(fs.statSync(OUT_EXE).size / 1024 / 1024).toFixed(1)} MB`);

  // 同步到仓库 .vt-agent/：方便本地直接运行打包布局（.vt-agent 被 git 忽略；不覆盖 state.json 等数据）
  if (!process.env.VT_NO_ROOT_COPY) {
    const vtDir = path.join(ROOT, '.vt-agent');
    fs.mkdirSync(vtDir, { recursive: true });
    const appDest = path.join(vtDir, 'app');
    fs.rmSync(appDest, { recursive: true, force: true });
    fs.cpSync(RELEASE_APP, appDest, { recursive: true });
    const rootExe = path.join(vtDir, path.basename(OUT_EXE));
    try {
      fs.copyFileSync(OUT_EXE, rootExe);
      console.log(`[build] 已同步到 ${rootExe} 与 ${appDest}`);
    } catch (e) {
      if (e && e.code === 'EBUSY') {
        console.log(`[build] 注意：${rootExe} 正在运行，跳过覆盖（新产物在 ${OUT_EXE}；关闭正在运行的软件后可重新 build）`);
      } else {
        throw e;
      }
    }
  }
}

async function main() {
  const version = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  await buildRelease(version);
  await buildBootstrapExe(version);
  // 旧版内嵌资源表不再生成；如残留则清掉，避免误导
  try { fs.rmSync(path.join(ROOT, 'server', 'embedded.cjs'), { force: true }); } catch { /* ignore */ }
}

main().catch((err) => {
  console.error('[build] 失败：', err.message);
  process.exitCode = 1;
});