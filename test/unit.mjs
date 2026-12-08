// Testes unitários (sem rede): seleção de cliente, exports, ambiente, dual ESM+CJS.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

let passed = 0;
const ok = (fn, label) => {
  try { fn(); passed++; console.log(`PASS  ${label}`); }
  catch (e) { console.log(`FAIL  ${label}: ${e.message}`); process.exitCode = 1; }
};

console.log('== ytphoenix unit tests ==\n');

// --- seleção de cliente (sem rotação) ---
const esm = await import('../dist/esm/src/index.js');
const { Ytdl } = esm;
const { CLIENTS } = await import('../dist/esm/src/clients.js');

ok(() => {
  assert.equal(new Ytdl().client, 'tv', 'default é tv');
}, 'default client = tv');

ok(() => {
  assert.equal(new Ytdl({ client: 'web_creator' }).client, 'web_creator');
  assert.equal(new Ytdl({ client: 'mweb' }).client, 'mweb');
}, 'opção client respeitada');

ok(() => {
  process.env.YTDL_CLIENT = 'mweb';
  try {
    assert.equal(new Ytdl().client, 'mweb', 'env define o cliente');
    // opção explícita ganha do env
    assert.equal(new Ytdl({ client: 'web_creator' }).client, 'web_creator');
  } finally {
    delete process.env.YTDL_CLIENT;
  }
}, 'YTDL_CLIENT define default; opção ganha do env');

ok(() => {
  assert.throws(() => new Ytdl({ client: 'xpto' }), /Cliente desconhecido/);
}, 'cliente inválido rejeitado com lista de disponíveis');

ok(() => {
  // sem rotação: cliente é fixo por instância, nunca troca sozinho
  const a = new Ytdl({ client: 'tv' });
  const b = new Ytdl({ client: 'web_creator' });
  assert.notEqual(a.client, b.client);
  assert.equal(a.client, 'tv'); // fixo
}, 'cliente é fixo por instância (sem troca automática)');

// --- export surface (nomes do módulo original) ---
ok(() => {
  const names = ['getInfo','chooseFormat','filterFormats','search','searchPlaylistsFn',
    'getPlaylistFn','getSuggestionsFn','getCaptions','getCaptionsSrt','getLiveVariants',
    'downloadFromInfo','readLive','parsePlaylistIdExport','mux','audio','clip','doctor',
    'validateURL','getURLVideoID','getVideoID','validateID','version','download',
    'Ytdl','YtdlError','CaptionFormat','detectEnvironment'];
  const missing = names.filter(n => !(n in esm));
  assert.deepEqual(missing, [], 'faltando: ' + missing.join(','));
  assert.equal(typeof esm.default, 'function');
  assert.equal(esm.version, '2.1.0');
}, 'export surface = nomes do módulo original');

ok(() => {
  assert.equal(esm.validateURL('https://www.youtube.com/watch?v=aqz-KE-bpKQ'), true);
  assert.equal(esm.validateURL('https://example.com'), false);
  assert.equal(esm.getVideoID('https://youtu.be/aqz-KE-bpKQ'), 'aqz-KE-bpKQ');
  assert.equal(esm.validateID('aqz-KE-bpKQ'), true);
  assert.equal(esm.validateID('curto'), false);
}, 'helpers de URL/ID (validação offline)');

ok(() => {
  assert.ok(CLIENTS.tv.directUrls === true);
  assert.equal(CLIENTS.web.nameId, 1);
  assert.ok(Object.keys(CLIENTS).length >= 5);
}, 'definições de clientes consistentes');

// --- ambiente ---
ok(() => {
  const env = esm.detectEnvironment();
  assert.equal(env.termux, false);
  assert.ok(env.ffmpegCandidates.includes('ffmpeg'));
}, 'detectEnvironment no desktop');

ok(() => {
  process.env.TERMUX_VERSION = '0.118';
  process.env.PREFIX = '/data/data/com.termux/files/usr';
  const env = esm.detectEnvironment();
  assert.equal(env.termux, true);
  assert.ok(env.ffmpegCandidates.includes('/data/data/com.termux/files/usr/bin/ffmpeg'));
  delete process.env.TERMUX_VERSION;
  delete process.env.PREFIX;
}, 'detectEnvironment reconhece Termux');

// --- dual: CJS require() ---
ok(() => {
  assert.ok(fs.existsSync(path.join(__dirname, '../dist/cjs/src/index.js')), 'build cjs existe');
  assert.ok(fs.existsSync(path.join(__dirname, '../dist/cjs/package.json')), 'marcador commonjs existe');
  const marker = JSON.parse(fs.readFileSync(path.join(__dirname, '../dist/cjs/package.json'), 'utf8'));
  assert.equal(marker.type, 'commonjs');
}, 'build CJS existe com marcador {type: commonjs}');

ok(() => {
  const cjs = require('../dist/cjs/src/index.js');
  const names = ['getInfo','chooseFormat','parsePlaylistIdExport','mux','audio','clip',
    'doctor','download','Ytdl','YtdlError','version','validateURL','detectEnvironment'];
  const missing = names.filter(n => !(n in cjs));
  assert.deepEqual(missing, [], 'faltando no CJS: ' + missing.join(','));
  assert.equal(typeof cjs.default, 'function', 'default export é função');
  assert.equal(cjs.version, '2.1.0');
  assert.equal(new cjs.Ytdl({ client: 'web_creator' }).client, 'web_creator');
}, 'require() CJS: mesmos exports, mesmo comportamento');

ok(() => {
  // exports map do package.json aponta para os builds certos
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
  assert.equal(pkg.exports['.'].import, './dist/esm/src/index.js');
  assert.equal(pkg.exports['.'].require, './dist/cjs/src/index.js');
  assert.equal(pkg.main, 'dist/cjs/src/index.js');
}, 'package.json exports map dual');

// --- stalk de canal: exports e parse de input (sem rede) ---
const discovery = await import('../dist/esm/src/discovery.js');

ok(() => {
  assert.ok(typeof esm.getChannelFn === 'function', 'getChannelFn exportada');
  assert.ok(typeof esm.Ytdl.prototype.getChannel === 'function', 'método getChannel na classe');
}, 'stalk: getChannel/getChannelFn exportados (ESM)');

ok(() => {
  const cjs = require('../dist/cjs/src/index.js');
  assert.ok(typeof cjs.getChannelFn === 'function', 'getChannelFn no CJS');
  assert.ok(typeof new cjs.Ytdl().getChannel === 'function', 'método getChannel no CJS');
}, 'stalk: exports no CJS');

ok(() => {
  const { parseChannelInput } = discovery;
  assert.equal(parseChannelInput('UCLA_DiR1FfKNvjuUpBHmylQ').isChannel, true);
  assert.equal(parseChannelInput('UCLA_DiR1FfKNvjuUpBHmylQ').url, 'https://www.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ');
  assert.equal(parseChannelInput('@NASA').isChannel, true);
  assert.equal(parseChannelInput('@NASA').url, 'https://www.youtube.com/@NASA');
  assert.equal(parseChannelInput('https://www.youtube.com/@NASA/videos').isChannel, true);
  assert.equal(parseChannelInput('https://www.youtube.com/@NASA/videos').url, 'https://www.youtube.com/@NASA/videos');
  assert.equal(parseChannelInput('youtube.com/c/NASA').isChannel, true);
  assert.equal(parseChannelInput('https://www.youtube.com/user/nasa').isChannel, true);
  assert.equal(parseChannelInput('https://m.youtube.com/@NASA?si=abc').isChannel, true);
  assert.equal(parseChannelInput('https://vimeo.com/x').isChannel, false);
  assert.equal(parseChannelInput('https://www.youtube.com/watch?v=aqz-KE-bpKQ').isChannel, false);
  assert.equal(parseChannelInput('qualquer texto').isChannel, false);
}, 'stalk: parseChannelInput aceita UC/@/c/user/URL e rejeita o resto');

ok(() => {
  // vídeo NÃO pode virar canal: watch/shorts/watch?v= são URLs de vídeo
  assert.equal(discovery.parseChannelInput('https://www.youtube.com/shorts/aqz-KE-bpKQ').isChannel, false);
}, 'stalk: URL de shorts de VÍDEO não é canal');

console.log(`\n${process.exitCode ? '>>> FALHAS <<<' : `>>> ${passed} testes OK <<<`}`);
