const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist');
const pagesBase = '/haquaso-game';

async function copyTree(source, destination) {
  await fs.mkdir(destination, { recursive: true });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) await copyTree(from, to);
    else await fs.copyFile(from, to);
  }
}

async function rewriteRootPaths(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await rewriteRootPaths(file);
      continue;
    }
    if (!/\.(?:html|css|js|json|webmanifest)$/i.test(entry.name)) continue;
    const source = await fs.readFile(file, 'utf8');
    const rewritten = source.replace(/(^|["'(=\s])\/(src|assets|vendor)\//g, `$1${pagesBase}/$2/`);
    if (rewritten !== source) await fs.writeFile(file, rewritten);
  }
}

async function build() {
  await fs.rm(output, { recursive: true, force: true });
  await copyTree(path.join(root, 'public'), output);
  await copyTree(path.join(root, 'node_modules/three'), path.join(output, 'vendor/three'));
  await rewriteRootPaths(output);
  await fs.writeFile(path.join(output, '.nojekyll'), '');
}

build().catch((error) => {
  console.error('GitHub Pages 建置失敗：', error);
  process.exitCode = 1;
});
