'use strict';

/**
 * 打包脚本：把 VirtualTeam 打成单文件 Windows exe（Node SEA）。
 *
 *   npm run build:exe   →  dist/.vt-agent/VirtualTeam.exe（并复制一份到仓库 .vt-agent/VirtualTeam.exe）
 *
 * 流程：
 *   1. 把 public/ 下的静态资源 + VERSION + agent/vt.js 生成内嵌表 server/embedded.cjs
 *   2. esbuild 把 server/index.js 连同依赖（ws 等）打成单文件 dist/vt.cjs
 *   3. 用 node --experimental-sea-config 生成 SEA blob
 *   4. 复制当前 node.exe 为 dist/.vt-agent/VirtualTeam.exe，用 postject 注入 blob
 *   5. 用 rcedit 把 assets/icon.ico 与产品版本信息写进 exe（替换 Node 默认图标）
 * 产物是独立的可执行文件，放到任意项目文件夹的 .vt-agent/ 里双击即可：
 *   - 项目根目录 = .vt-agent 的上一级目录（AI 会从 welcome.workspace.root 拿到这个路径）
 *   - 软件与全部运行数据都在 .vt-agent/ 里，项目根目录不放软件文件
 *   - 端口不固定：从 8787 起自动找空闲端口，并以独立应用窗口（无地址栏/标签页）打开控制台
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const DIST = path.join(ROOT, 'dist');
const EMBEDDED = path.join(ROOT, 'server', 'embedded.cjs');
const BUNDLE = path.join(DIST, 'vt.cjs');
const BLOB = path.join(DIST, 'sea-prep.blob');
const SEA_CONFIG = path.join(DIST, 'sea-config.json');
const OUT_EXE = path.join(DIST, '.vt-agent', process.env.VT_EXE_NAME || 'VirtualTeam.exe');
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';

/** 把 exe 的 PE 子系统改成 WINDOWS_GUI(2)：启动时只出现前端窗口，不再弹命令行黑窗 */
function setGuiSubsystem(exePath) {
  const buf = fs.readFileSync(exePath);
  if (buf.length < 0x40 || buf.toString('ascii', 0, 2) !== 'MZ') throw new Error('不是有效的 PE 文件');
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw new Error('找不到 PE 头');
  const opt = pe + 24;
  const magic = buf.readUInt16LE(opt);
  if (magic !== 0x10b && magic !== 0x20b) throw new Error('未知的可选头格式');
  const subsystemOff = opt + 68; // PE32 与 PE32+ 的 Subsystem 都在可选头偏移 68
  const before = buf.readUInt16LE(subsystemOff);
  if (before === 2) return '已是 GUI';
  buf.writeUInt16LE(2, subsystemOff);
  fs.writeFileSync(exePath, buf);
  return `子系统 ${before} → 2(GUI)`;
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

function buildEmbedded() {
  const files = {};
  for (const full of walk(PUBLIC)) {
    const rel = '/' + path.relative(PUBLIC, full).split(path.sep).join('/');
    files[rel] = fs.readFileSync(full).toString('base64');
  }
  // 官方接入器：打包时内嵌，exe 启动时释放到 <项目根目录>/.vt-agent/vt.js
  const vtPath = path.join(ROOT, 'agent', 'vt.js');
  if (fs.existsSync(vtPath)) files['/agent/vt.js'] = fs.readFileSync(vtPath).toString('base64');
  const version = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  fs.writeFileSync(EMBEDDED, `module.exports = ${JSON.stringify({ version, files })};\n`, 'utf8');
  return { count: Object.keys(files).length, version };
}

async function main() {
  fs.mkdirSync(DIST, { recursive: true });
  fs.mkdirSync(path.dirname(OUT_EXE), { recursive: true });

  // 1. 内嵌静态资源
  const embedded = buildEmbedded();
  console.log(`[build] 内嵌资源 ${embedded.count} 个，版本 ${embedded.version}`);

  // 2. 打成单文件 CJS（ws 的可选原生依赖标为 external，有 try/catch 兜底）
  await esbuild.build({
    entryPoints: [path.join(ROOT, 'server', 'index.js')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: BUNDLE,
    external: ['bufferutil', 'utf-8-validate'],
    logLevel: 'warning',
  });
  console.log(`[build] 服务端 bundle  ${path.relative(ROOT, BUNDLE)}  ${(fs.statSync(BUNDLE).size / 1024).toFixed(0)} KB`);

  // 3. SEA 配置 + blob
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

  // 4. 复制 node.exe，先替换图标（Node 默认图标 → 项目自己的 V 标）并写入产品信息
  //    注意：必须在 postject 注入之前做——postject 注入后的 exe 用 rcedit 改资源会卡死
  fs.copyFileSync(process.execPath, OUT_EXE);
  const iconPath = path.join(ROOT, 'assets', 'icon.ico');
  if (fs.existsSync(iconPath)) {
    const { rcedit } = require('rcedit');
    // rcedit 的版本号要求 4 段数字
    const ver4 = /^\d+\.\d+\.\d+\.\d+$/.test(embedded.version) ? embedded.version : `${embedded.version}.0`;
    await rcedit(OUT_EXE, {
      icon: iconPath,
      'file-version': ver4,
      'product-version': ver4,
      'version-string': {
        ProductName: 'VirtualTeam',
        FileDescription: 'VirtualTeam · AI 虚拟团队指挥台',
        CompanyName: 'VirtualTeam',
        InternalName: 'VirtualTeam',
        OriginalFilename: 'VirtualTeam.exe',
      },
    });
    console.log('[build] 已写入 exe 图标与版本信息');
  } else {
    console.log('[build] 未找到 assets/icon.ico，跳过图标写入');
  }

  // 5. 注入 SEA blob（postject 只追加 NODE_SEA_BLOB 资源，保留已有图标资源）
  const { inject } = require('postject');
  await inject(OUT_EXE, 'NODE_SEA_BLOB', fs.readFileSync(BLOB), {
    sentinelFuse: FUSE,
    overwrite: true,
  });
  // 6. 改成 Windows GUI 子系统：双击 exe 不弹命令行黑窗，只显示前端应用窗口
  const sub = setGuiSubsystem(OUT_EXE);
  console.log(`[build] 已完成（${sub}）  ${OUT_EXE}  ${(fs.statSync(OUT_EXE).size / 1024 / 1024).toFixed(1)} MB`);

  // 顺手在仓库 .vt-agent/ 放一份，方便直接双击；项目根目录不再放 exe
  if (!process.env.VT_NO_ROOT_COPY && path.dirname(OUT_EXE) !== path.join(ROOT, '.vt-agent')) {
    const rootDir = path.join(ROOT, '.vt-agent');
    fs.mkdirSync(rootDir, { recursive: true });
    const rootExe = path.join(rootDir, path.basename(OUT_EXE));
    fs.copyFileSync(OUT_EXE, rootExe);
    console.log(`[build] 已复制到 ${rootExe}`);
  }
}

main()
  .catch((err) => {
    console.error('[build] 失败：', err.message);
    process.exitCode = 1;
  })
  .finally(() => {
    // 清理内嵌表，避免开发模式读到过期资源
    try {
      fs.rmSync(EMBEDDED, { force: true });
    } catch {
      /* ignore */
    }
  });