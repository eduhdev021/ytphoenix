// audit-docs.mjs — cruza a superfície real do módulo (exports, opções, CLI,
// envs) com o que está documentado em README.md, README.en.md e docs/*.md.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const read = f => {
  const p = path.join(root, f);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
};

let gaps = 0;
const gap = (where, what) => { console.log(`GAP  ${where}: ${what}`); gaps++; };

// ---- 1) exports reais (do build ESM) ----
const esm = await import(path.join(root, 'dist/esm/src/index.js'));
const exportNames = Object.keys(esm).sort();
console.log(`== exports reais (${exportNames.length}) ==\n${exportNames.join(', ')}\n`);

// ---- 2) documentação existente ----
const docs = {
  'README.md': read('README.md'),
  'README.en.md': read('README.en.md'),
  'docs/api.md': read('docs/api.md'),
  'docs/clients.md': read('docs/clients.md'),
  'docs/architecture.md': read('docs/architecture.md'),
  'CHANGELOG.md': read('CHANGELOG.md'),
};
const allDocs = Object.entries(docs).map(([f, c]) => ({ file: f, content: c }));

// exports que nunca aparecem em nenhuma doc
const mentioned = new Set(allDocs.flatMap(d => d.content.split(/\W+/)));
const undocumented = exportNames.filter(n => {
  // ignora sufixos triviais e nomes compostos já cobertos
  for (const s of ['Fn', 'Export']) {
    if (n.endsWith(s) && mentioned.has(n.slice(0, -s.length))) return false;
  }
  return !mentioned.has(n) && !mentioned.has(n.replace(/([A-Z])/g, '_$1').toLowerCase());
});
if (undocumented.length) gap('exports', `não documentados em lugar nenhum: ${undocumented.join(', ')}`);

// ---- 3) opções do YtdlOptions (do types.ts) ----
const types = read('src/types.ts');
const optBlock = types.match(/interface YtdlOptions \{([\s\S]*?)\n\}/)?.[1] ?? '';
const options = [...optBlock.matchAll(/^\s{2}(\w+)\??:/gm)].map(m => m[1]);
console.log(`== YtdlOptions (${options.length}) ==\n${options.join(', ')}\n`);
for (const opt of options) {
  const inApi = docs['docs/api.md'].includes(`\`${opt}\``);
  if (!inApi) gap('docs/api.md', `opção \`${opt}\` do YtdlOptions não documentada`);
}

// ---- 4) envs usados no código ----
const srcFiles = fs.readdirSync(path.join(root, 'src')).concat(['../bin/ytdl.ts']);
const envs = new Set();
for (const f of fs.readdirSync(path.join(root, 'src'))) {
  const c = read(`src/${f}`);
  for (const m of c.matchAll(/process\.env\.(YTDL_\w+)/g)) envs.add(m[1]);
}
const binSrc = fs.readFileSync(path.join(root, 'bin/ytdl.ts'), 'utf8');
for (const m of binSrc.matchAll(/process\.env\.(YTDL_\w+)/g)) envs.add(m[1]);
console.log(`== envs (${envs.size}) ==\n${[...envs].join(', ')}\n`);
for (const e of envs) {
  const anywhere = allDocs.some(d => d.content.includes(e));
  if (!anywhere) gap('docs', `env ${e} usado no código mas não documentado`);
}

// ---- 5) comandos e flags da CLI (do help real da CLI compilada) ----
const { execFileSync } = await import('node:child_process');
let helpText = '';
try { helpText = execFileSync('node', [path.join(root, 'dist/esm/bin/ytdl.js'), '--help'], { encoding: 'utf8' }); }
catch (e) { helpText = e.stdout ?? ''; }
const cliCmds = [...new Set([...helpText.matchAll(/^  (\w[\w-]*)\s/gm)].map(m => m[1]))]
  .filter(c => !['baixa', 'saída', 'qual', 'filtro', 'conexões', 'export'].includes(c));
console.log(`== comandos CLI (help real) ==\n${cliCmds.join(', ')}\n`);
const readmeCliLine = docs['README.md'].split('\n').find(l => l.includes('ytphoenix info|')) ?? '';
for (const c of cliCmds) {
  const r = docs['README.md'];
  const covered = r.includes('ytphoenix ' + c + ' ')
    || r.includes('ytphoenix ' + c + '\n')
    || r.includes('ytphoenix ' + c + ' <')
    || r.includes('ytphoenix ' + c + ' [')
    || r.includes('ytphoenix ' + c + ' --')
    || r.includes('ytphoenix ' + c + '\r')
    || readmeCliLine.includes('|' + c + '|')
    || readmeCliLine.startsWith('ytphoenix ' + c + '|')
    || readmeCliLine.includes('ytphoenix ' + c + '|')
    || r.includes('`' + c + '`');
  if (!covered) gap('README.md', 'comando CLI ' + c + ' ausente');
}

// ---- 6) métodos públicos da classe Ytdl ----
const indexSrc = read('src/index.ts');
const methods = [...indexSrc.matchAll(/^ {2}(?:async )?(\w+)\([^)]*\)\s*(:|$| \{)/gm)]
  .map(m => m[1])
  .filter(n => !['constructor'].includes(n));
console.log(`== métodos Ytdl ==\n${methods.join(', ')}\n`);
for (const m of methods) {
  // presente se aparecer como `método(` na assinatura da tabela ou menção solta
  if (!docs['docs/api.md'].includes(m + '(') && !docs['docs/api.md'].includes('`' + m + '`')) {
    gap('docs/api.md', 'método `' + m + '` não documentado');
  }
}

console.log(gaps === 0 ? '\n>>> DOCUMENTAÇÃO COMPLETA <<<' : `\n>>> ${gaps} lacunas <<<`);
process.exit(gaps ? 1 : 0);
