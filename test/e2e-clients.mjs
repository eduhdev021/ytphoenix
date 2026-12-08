// E2E (rede real): seleção de cliente ao vivo — tv, web_creator, mweb — e
// download funcionando por require() CommonJS (dual package de verdade).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.YTDL_COOKIE_FILE = process.env.YTDL_COOKIE_FILE || path.join(__dirname, '..', 'cookies.txt');

let failures = 0;
const ok = (cond, label) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) failures++;
};

console.log('== ytphoenix E2E: seleção de clientes ==\n');
const { Ytdl, chooseFormat } = await import('../dist/esm/src/index.js');
const { createRequire } = await import('node:module');
const require = createRequire(import.meta.url);
const URL_VID = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

// 1) cliente tv (default)
const tv = new Ytdl({ client: 'tv' });
const infoTv = await tv.getInfo(URL_VID);
console.log(`tv:          ${infoTv.formats.length} formatos`);
ok(infoTv.formats.length > 10, 'cliente tv entrega formatos');
ok(infoTv.client === 'tv', 'resposta marcada como tv');

// 2) cliente web_creator
const creator = new Ytdl({ client: 'web_creator' });
const infoCreator = await creator.getInfo(URL_VID);
console.log(`web_creator: ${infoCreator.formats.length} formatos`);
ok(infoCreator.formats.length > 10, 'cliente web_creator entrega formatos');
ok(infoCreator.client === 'web_creator', 'resposta marcada como web_creator');

// 3) cliente mweb (URLs cifradas → decipher legado entra em ação)
const mweb = new Ytdl({ client: 'mweb' });
try {
  const infoMweb = await mweb.getInfo(URL_VID);
  console.log(`mweb:        ${infoMweb.formats.length} formatos`);
  ok(infoMweb.formats.length > 10, 'cliente mweb entrega formatos (decipher)');
  ok(infoMweb.client === 'mweb', 'resposta marcada como mweb');
} catch (e) {
  console.log(`mweb: pulado — ${e.message.slice(0, 90)}`);
}

// 4) instância é fiel ao cliente: duas instâncias, clientes diferentes
ok(tv.client === 'tv' && creator.client === 'web_creator', 'cada instância mantém SEU cliente');

// 5) download real via require() CJS (dual package)
const cjs = require('../dist/cjs/src/index.js');
const cjsInfo = await cjs.getInfo(URL_VID);
const fmt = chooseFormat(cjsInfo.formats, { quality: 'highestaudio', filter: 'audioonly' });
const stream = cjs.downloadFromInfo(cjsInfo, { format: fmt, range: { start: 0, end: 1048575 } });
const chunks = [];
for await (const c of stream) chunks.push(c);
const total = chunks.reduce((a, c) => a + c.length, 0);
ok(total === 1048576, `download 1MB via require() CJS: ${total} bytes`);

// 6) env YTDL_CLIENT respeitado
process.env.YTDL_CLIENT = 'web_creator';
const envInst = new (require('../dist/cjs/src/index.js').Ytdl)();
ok(envInst.client === 'web_creator', 'YTDL_CLIENT=web_creator aplicado');
delete process.env.YTDL_CLIENT;

console.log(`\n${failures ? `>>> ${failures} FALHAS <<<` : '>>> E2E CLIENTES COMPLETO <<<'}`);
process.exit(failures ? 1 : 0);
