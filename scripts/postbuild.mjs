// postbuild.mjs — pós-build do pacote dual:
//   1. dist/cjs/package.json com {"type":"commonjs"}
//   2. shebang no bin da CLI ESM
//   3. verificação rápida de sanidade (arquivos-chave existem)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

// 1. marca dist/cjs como CommonJS
const cjsMarker = path.join(root, 'dist/cjs/package.json');
fs.writeFileSync(cjsMarker, JSON.stringify({ type: 'commonjs' }, null, 2) + '\n');

// 2. shebang na CLI ESM
const bin = path.join(root, 'dist/esm/bin/ytdl.js');
if (fs.existsSync(bin)) {
  const src = fs.readFileSync(bin, 'utf8');
  if (!src.startsWith('#!')) fs.writeFileSync(bin, '#!/usr/bin/env node\n' + src);
  fs.chmodSync(bin, 0o755);
}

// 3. sanidade
const required = [
  'dist/esm/src/index.js',
  'dist/esm/src/index.d.ts',
  'dist/esm/bin/ytdl.js',
  'dist/cjs/src/index.js',
  'dist/cjs/package.json',
];
const missing = required.filter(f => !fs.existsSync(path.join(root, f)));
if (missing.length > 0) {
  console.error('postbuild: faltando', missing);
  process.exit(1);
}
console.log('postbuild ok: dual ESM (dist/esm) + CommonJS (dist/cjs)');
