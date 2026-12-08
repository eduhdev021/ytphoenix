// E2E do módulo ytdl-core-ts: getInfo + chooseFormat + download real com magic bytes.
// Uso: node test/e2e.mjs [videoUrl] [cookieFile]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const videoUrl = process.argv[2] || 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
const cookieFile = process.argv[3] || process.env.YTDL_COOKIE_FILE || path.join(__dirname, '..', 'cookies.txt');

if (!fs.existsSync(cookieFile)) {
  console.error(`arquivo de cookies não encontrado: ${cookieFile}`);
  process.exit(1);
}
process.env.YTDL_COOKIE_FILE = cookieFile;

const ytdl = await import('../dist/esm/src/index.js');

const ok = (cond, label) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) process.exitCode = 1;
  return cond;
};

console.log(`== ytdl-core-ts E2E ==`);
console.log(`vídeo: ${videoUrl}`);
console.log(`cookies: ${path.basename(cookieFile)}\n`);

// --- API utilitária ---
ok(ytdl.validateURL(videoUrl), 'validateURL aceita URL de watch');
ok(ytdl.getVideoID(videoUrl) === 'aqz-KE-bpKQ', `getVideoID -> ${ytdl.getVideoID(videoUrl)}`);
ok(ytdl.validateID('aqz-KE-bpKQ') && !ytdl.validateID('curto'), 'validateID');
ok(ytdl.getURLVideoID('https://youtu.be/aqz-KE-bpKQ') === 'aqz-KE-bpKQ', 'getURLVideoID com youtu.be');

// --- getInfo ---
console.log('\ngetInfo()...');
const info = await ytdl.getInfo(videoUrl);
ok(!!info.videoDetails.title, `título: "${info.videoDetails.title}"`);
ok(!!info.videoDetails.author?.name, `canal: "${info.videoDetails.author?.name}"`);
ok(info.videoDetails.lengthSeconds > 0, `duração: ${info.videoDetails.lengthSeconds}s`);
ok(typeof info.videoDetails.viewCount === 'number', `views: ${info.videoDetails.viewCount}`);
ok(info.formats.length > 0, `formatos: ${info.formats.length}`);
ok(info.formats.every(f => typeof f.url === 'string' && f.url.startsWith('https://')), 'todos os formatos têm URL https');

// --- chooseFormat ---
const best = ytdl.chooseFormat(info.formats, { quality: 'highest' });
ok(!!best?.itag, `chooseFormat highest -> itag=${best.itag} ${best.qualityLabel || ''} ${best.mimeType}`);
const audio = ytdl.chooseFormat(info.formats, { quality: 'highestaudio', filter: 'audioonly' });
ok(!!audio?.itag, `chooseFormat highestaudio/audioonly -> itag=${audio.itag}`);
const filtered = ytdl.filterFormats(info.formats, 'videoonly');
ok(Array.isArray(filtered) && filtered.length > 0, `filterFormats videoonly -> ${filtered.length}`);

// --- URL tem n transformado? ---
const n = new URL(best.url).searchParams.get('n');
ok(!!n, `URL tem param n ("${n?.slice(0, 12)}...")`);

// --- download de bytes reais (256KB) ---
console.log('\ndownload (primeiros 256KB)...');
const out = path.join(__dirname, 'sample.bin');
const bytes = await new Promise((resolve, reject) => {
  let total = 0;
  const chunks = [];
  const stream = ytdl.default(videoUrl, { quality: 'highestaudio', filter: 'audioonly', dlChunkSize: 1024 * 1024 });
  const timer = setTimeout(() => { stream.destroy(); resolve({ total, chunks, timeout: true }); }, 90000);
  stream.on('data', c => {
    total += c.length;
    chunks.push(c);
    if (total >= 256 * 1024) {
      clearTimeout(timer);
      stream.destroy();
      resolve({ total, chunks });
    }
  });
  stream.on('error', e => { clearTimeout(timer); reject(e); });
  stream.on('end', () => { clearTimeout(timer); resolve({ total, chunks }); });
});
ok(bytes.total >= 64 * 1024, `baixados ${bytes.total} bytes${bytes.timeout ? ' (timeout, ok parcial)' : ''}`);
fs.writeFileSync(out, Buffer.concat(bytes.chunks));
const head = fs.readFileSync(out).slice(0, 12);
const isWebm = head.slice(0, 4).toString('hex') === '1a45dfa3';
const isMp4 = head.slice(4, 8).toString('ascii') === 'ftyp';
ok(isWebm || isMp4, `magic bytes válidos (WebM=${isWebm} MP4=${isMp4}): ${head.toString('hex')}`);

console.log(`\n${process.exitCode ? '>>> E2E COM FALHAS <<<' : '>>> E2E COMPLETO: MÓDULO YTDL-CORE-TS FUNCIONANDO <<<'}`);
