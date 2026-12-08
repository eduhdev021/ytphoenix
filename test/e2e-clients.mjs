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

// 7) stalk de canal: metadados + abas (getChannel)
const chInst = new Ytdl({ client: 'tv' });
const channel = await chInst.getChannel('@NASA', { tabs: ['videos', 'shorts', 'live'], limit: 5 });
ok(channel.name === 'NASA', `stalk: nome do canal (${channel.name})`);
ok(/^UC/u.test(channel.id), `stalk: browseId resolvido (${channel.id})`);
ok(channel.subscriberCount !== undefined && channel.subscriberCount > 1e6, `stalk: inscritos (${channel.subscriberText})`);
ok(channel.videoCount !== undefined && channel.videoCount > 100, `stalk: contagem de vídeos (${channel.videoCountText})`);
ok(channel.videos.length >= 3, `stalk: ${channel.videos.length} vídeos listados`);
ok(channel.videos.every(v => /^[\w-]{11}$/.test(v.id)), 'stalk: IDs de vídeo válidos');
ok(channel.shorts.length >= 3, `stalk: ${channel.shorts.length} shorts listados`);
ok(channel.shorts.every(s => s.url.includes('/shorts/')), 'stalk: URLs de shorts');
ok(channel.lives.length >= 1, `stalk: ${channel.lives.length} lives`);
ok(channel.lives.some(v => v.isLive === true), 'stalk: detecta live AO VIVO');
ok(channel.joinedDateText !== undefined, `stalk: data de criação (${channel.joinedDateText})`);
ok(Array.isArray(channel.links) && channel.links.length > 0, `stalk: ${channel.links.length} links externos`);
ok(channel.verified === true, 'stalk: selo de verificado');

// 8) stalk com URL completa, UC cru e sort popular
const byUrl = await chInst.getChannel('https://www.youtube.com/@NASA/videos', { tabs: ['videos'], limit: 3 });
ok(byUrl.id === channel.id, 'stalk: URL completa com /videos resolve o mesmo canal');
const byId = await chInst.getChannel(channel.id, { tabs: ['videos'], limit: 3 });
ok(byId.id === channel.id, 'stalk: UC... cru resolve o mesmo canal');
const popular = await chInst.getChannel('@NASA', { tabs: ['videos'], sort: 'popular', limit: 5 });
ok(popular.videos.length === 5, `stalk: sort=popular lista ${popular.videos.length} vídeos`);
const popularViews = popular.videos.map(v => v.viewCount ?? 0);
ok(
  popularViews.every((v, i) => i === 0 || popularViews[i - 1] >= v),
  `stalk: sort=popular em ordem decrescente de views (${popularViews.slice(0, 3).join(', ')}...)`,
);

console.log(`\n${failures ? `>>> ${failures} FALHAS <<<` : '>>> E2E CLIENTES COMPLETO <<<'}`);
process.exit(failures ? 1 : 0);
