// 打包成可以放進另一個網站的版本（接進 LevelVest 的迷你遊戲用）。
// 跟 build-pages.js 一樣：所有 /src、/assets、/vendor 開頭的網址改成相對路徑，
// 讓遊戲放在 /games/handy-arsenal/ 底下時，用誰的網址（Vite dev、Vercel、GitHub Pages）都找得到檔案。
const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const publicDir = path.join(root, 'public');
const output = path.join(root, 'dist-embed');

async function copyTree(source, destination) {
  await fs.mkdir(destination, { recursive: true });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else await fs.copyFile(from, to);
  }
}

async function rewriteRelative(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await rewriteRelative(file);
      continue;
    }
    if (!/\.(?:html|css|js|json|webmanifest)$/i.test(entry.name)) continue;
    const source = await fs.readFile(file, 'utf8');
    const rewritten = source.replace(/(^|["'(=\s])\/(src|assets|vendor)\//g, '$1./$2/');
    if (rewritten !== source) await fs.writeFile(file, rewritten);
  }
}

// 只帶遊戲用得到的檔案：工具頁、示範頁、給 node 跑的檢查腳本都不需要
const SKIP_FILES = new Set(['forge-demo.html', 'package.json']);
const SKIP_EXT = /\.(?:mjs|cjs)$/;

async function copyGame(source, destination) {
  await fs.mkdir(destination, { recursive: true });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    if (entry.name === 'tools') continue;
    if (SKIP_FILES.has(entry.name) || SKIP_EXT.test(entry.name)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) await copyGame(from, to);
    else await fs.copyFile(from, to);
  }
}

async function build() {
  await fs.rm(output, { recursive: true, force: true });
  await copyGame(publicDir, output);
  await rewriteRelative(output);
  // 只用得到的 three.js 部分：核心、兩個 loader、骨架動畫工具與 GLTF 解壓縮
  const three = path.join(root, 'node_modules/three');
  const keep = [
    'build/three.module.js',
    'package.json',
    'LICENSE',
    'examples/jsm/loaders/GLTFLoader.js',
    'examples/jsm/utils/BufferGeometryUtils.js',
    'examples/jsm/utils/SkeletonUtils.js',
    'examples/jsm/libs/meshopt_decoder.module.js',
  ];
  for (const rel of keep) {
    const to = path.join(output, 'vendor/three', rel);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(path.join(three, rel), to);
  }
}

build().catch((error) => {
  console.error('打包失敗：', error);
  process.exit(1);
});
