'use strict';

/**
 * 构建 Windows 桌面版（VirtualTeam Desktop）：
 *   1. 在系统临时目录组装最小 Electron 应用（desktop/** + bootstrap/updater.js + 图标 + 最小 package.json）
 *   2. 用 @electron/packager 打成 Windows x64 便携目录（内含自带 Node + Chromium 的 Electron 运行时）
 *   3. 输出到 dist-desktop/VirtualTeamDesktop-win32-x64/VirtualTeamDesktop.exe
 *
 * 约束：
 *   - 旧版浏览器程序与 `npm run build:exe` 完全不变（output 仍在 dist/.vt-agent/VirtualTeam.exe）
 *   - 业务代码/页面不写死进桌面 exe：不进 asar，运行时从项目根 .vt-agent/app/ 热更新加载
 *   - asar 内只允许壳代码、package.json、图标与 Electron 运行时；构建后自动检查，发现业务文件直接失败
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { packager } = require('@electron/packager');
const asar = require('@electron/asar');

const ROOT = path.resolve(__dirname, '..');
const DIST_DESKTOP = path.join(ROOT, 'dist-desktop');
const DESKTOP_NAME = 'VirtualTeamDesktop';
const APP_NAME = 'VirtualTeam Desktop';

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function readVersion() {
  const raw = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  const parts = raw.split('.');
  const semver = parts.length >= 3 ? parts.slice(0, 3).join('.') : raw;
  return { raw, semver };
}

/** 读取 PE 子系统：2 = Windows GUI（无控制台），3 = Windows CUI（控制台） */
function reportSubsystem(exePath) {
  const buf = fs.readFileSync(exePath);
  if (buf.length < 0x40 || buf.toString('ascii', 0, 2) !== 'MZ') throw new Error('不是有效的 PE 文件');
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw new Error('找不到 PE 头');
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  if (magic !== 0x10b && magic !== 0x20b) throw new Error('未知的可选头格式');
  const subsystem = buf.readUInt16LE(opt + 68);
  if (subsystem === 2) return { code: 2, label: '子系统 2(Windows GUI，无控制台黑窗)' };
  if (subsystem === 3) return { code: 3, label: '子系统 3(控制台，显示命令行窗口)' };
  return { code: subsystem, label: `子系统 ${subsystem}` };
}

function listFilesRecursive(dir, base = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) listFilesRecursive(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dst, name);
    const st = fs.statSync(s);
    if (st.isDirectory()) copyTree(s, d);
    else if (st.isFile()) fs.copyFileSync(s, d);
  }
}

async function main() {
  const version = readVersion();
  const electronVersion = require('electron/package.json').version;
  const desktopSrc = path.join(ROOT, 'desktop');
  const updaterSrc = path.join(ROOT, 'bootstrap', 'updater.js');
  const iconSrc = path.join(ROOT, 'assets', 'icon.ico');
  if (!fs.existsSync(desktopSrc)) throw new Error('缺少 desktop/ 源码目录');
  if (!fs.existsSync(updaterSrc)) throw new Error('缺少 bootstrap/updater.js');

  // 注意：Windows 跨盘符 rename 会 EPERM（系统临时目录常在 C:，项目在 E:），临时目录必须与产物同盘
  const buildTmpRoot = path.join(ROOT, '.vt-agent', 'desktop-build-tmp');
  fs.mkdirSync(buildTmpRoot, { recursive: true });
  const stage = fs.mkdtempSync(path.join(buildTmpRoot, 'stage-'));
  try {
    // 仅复制壳代码，禁止带入 server/、public/、release/、.vt-agent/ 等业务数据
    copyTree(desktopSrc, path.join(stage, 'desktop'));
    fs.mkdirSync(path.join(stage, 'bootstrap'), { recursive: true });
    fs.copyFileSync(updaterSrc, path.join(stage, 'bootstrap', 'updater.js'));
    let hasIcon = false;
    if (fs.existsSync(iconSrc)) {
      fs.mkdirSync(path.join(stage, 'assets'), { recursive: true });
      fs.copyFileSync(iconSrc, path.join(stage, 'assets', 'icon.ico'));
      hasIcon = true;
    }
    const stagePkg = {
      name: 'virtualteam-desktop',
      productName: DESKTOP_NAME,
      version: version.semver,
      private: true,
      description: 'VirtualTeam Desktop · 热更新桌面客户端（Electron 薄壳）',
      main: 'desktop/main.cjs',
      author: 'VirtualTeam',
      license: 'UNLICENSED',
    };
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(stagePkg, null, 2) + '\n', 'utf8');

    // 构建前先自检 staging：不得出现业务包或运行数据
    const staged = listFilesRecursive(stage);
    const forbiddenStaged = staged.filter((rel) =>
      /(^|\/)(server\.cjs|state\.json|runtime\.json)$/.test(rel) ||
      rel === 'public/index.html' ||
      rel.startsWith('release/') ||
      rel.startsWith('.vt-agent/')
    );
    if (forbiddenStaged.length) throw new Error('桌面壳 staging 混入业务文件：' + forbiddenStaged.join(', '));

    fs.rmSync(DIST_DESKTOP, { recursive: true, force: true });
    fs.mkdirSync(DIST_DESKTOP, { recursive: true });

    const mirror = process.env.ELECTRON_MIRROR || process.env.npm_config_electron_mirror || '';
    const packagerOptions = {
      dir: stage,
      out: DIST_DESKTOP,
      tmpdir: buildTmpRoot,
      name: DESKTOP_NAME,
      executableName: DESKTOP_NAME,
      platform: 'win32',
      arch: 'x64',
      electronVersion,
      asar: true,
      prune: true,
      overwrite: true,
      appVersion: version.semver,
      buildVersion: version.raw,
      icon: hasIcon ? iconSrc : undefined,
      win32metadata: {
        CompanyName: 'VirtualTeam',
        FileDescription: `${APP_NAME} · 保留热更新的 Windows 桌面客户端（无控制台）`,
        ProductName: APP_NAME,
        InternalName: DESKTOP_NAME,
        OriginalFilename: `${DESKTOP_NAME}.exe`,
      },
      quiet: true,
    };
    if (mirror) packagerOptions.download = { mirrorOptions: { mirror } };

    console.log(`[desktop] 开始打包 ${APP_NAME} · v${version.raw} · Electron ${electronVersion} · 仅 win32 x64`);
    const appPaths = await packager(packagerOptions);
    if (!Array.isArray(appPaths) || !appPaths.length) throw new Error('packager 未返回产物路径');
    const appDir = appPaths[appPaths.length - 1];
    const exePath = path.join(appDir, `${DESKTOP_NAME}.exe`);
    if (!fs.existsSync(exePath)) throw new Error('未生成桌面可执行文件：' + exePath);

    // 校验 asar 只包含壳代码，不含业务 server.cjs / public 页面 / 数据
    const asarPath = path.join(appDir, 'resources', 'app.asar');
    if (!fs.existsSync(asarPath)) throw new Error('未生成 resources/app.asar');
    const asarEntries = asar.listPackage(asarPath).map((p) => p.replace(/\\/g, '/').replace(/^\//, ''));
    const asarForbidden = asarEntries.filter((rel) =>
      rel === 'server.cjs' || rel.endsWith('/server.cjs') ||
      rel === 'state.json' || rel.endsWith('/state.json') ||
      rel === 'runtime.json' || rel.endsWith('/runtime.json') ||
      rel === 'public/index.html' || rel.endsWith('/public/index.html') ||
      rel.startsWith('release/') || rel.startsWith('.vt-agent/')
    );
    if (asarForbidden.length) throw new Error('app.asar 混入业务文件：' + asarForbidden.join(', '));
    for (const required of ['desktop/main.cjs', 'desktop/preload.cjs', 'bootstrap/updater.js', 'package.json']) {
      if (!asarEntries.includes(required)) throw new Error('app.asar 缺少必要壳文件：' + required);
    }

    const subsystem = reportSubsystem(exePath);
    if (subsystem.code !== 2) throw new Error(`桌面 exe 应为 GUI 子系统（无控制台），实际为 ${subsystem.label}`);
    const distFiles = listFilesRecursive(appDir);
    const businessInDist = distFiles.filter((rel) => /(^|\/)(server\.cjs|state\.json|runtime\.json)$/.test(rel) || rel.endsWith('/public/index.html'));
    if (businessInDist.length) throw new Error('dist-desktop 产物混入业务文件：' + businessInDist.join(', '));
    const exeStat = fs.statSync(exePath);
    const exeSha = sha256(fs.readFileSync(exePath));
    console.log(`[desktop] 打包完成：${exePath}`);
    console.log(`[desktop] exe ${(exeStat.size / 1024 / 1024).toFixed(1)} MB · sha256 ${exeSha} · ${subsystem.label}`);
    console.log(`[desktop] app.asar ${(fs.statSync(asarPath).size / 1024).toFixed(0)} KB · 壳文件 ${asarEntries.length} 项（无 server.cjs/public/state）`);
    console.log(`[desktop] 产物文件 ${distFiles.length} 个 · 目录 ${appDir}`);
  } finally {
    try { fs.rmSync(stage, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main().catch((err) => {
  console.error('[desktop] 构建失败：', (err && err.stack) || err);
  process.exitCode = 1;
});
