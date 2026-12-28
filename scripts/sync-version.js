'use strict';

/**
 * 把 VERSION 同步进 package.json。
 * vcalc 产出四段版本（0.12.3.4），npm 的 version 只认三段，取前三段。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const versionFile = path.join(ROOT, 'VERSION');
const pkgFile = path.join(ROOT, 'package.json');

if (!fs.existsSync(versionFile)) {
  console.error('[sync-version] 缺少 VERSION，先运行 vcalc write');
  process.exit(1);
}

const full = fs.readFileSync(versionFile, 'utf8').trim();
if (!/^\d+(\.\d+){3}$/.test(full)) {
  console.error(`[sync-version] VERSION 格式不是四段数字：${full}`);
  process.exit(1);
}

const semver = full.split('.').slice(0, 3).join('.');
const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));

if (pkg.version === semver) {
  console.log(`[sync-version] 已是最新：${full} → ${semver}`);
  process.exit(0);
}

pkg.version = semver;
fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
console.log(`[sync-version] VERSION ${full} → package.json ${semver}`);
