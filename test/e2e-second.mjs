// Teste de robustez: 2º vídeo (Blender Elephants Dream, outro canal/tamanho) + download de 1MB.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.YTDL_COOKIE_FILE = process.env.YTDL_COOKIE_FILE || path.join(__dirname, '..', 'cookies.txt');
const ytdl = await import('../dist/esm/src/index.js');

const videoUrl = 'https://www.youtube.com/watch?v=TLkA0RELQ1g'; // Elephants Dream
console.log(`vídeo: ${videoUrl}`);
const info = await ytdl.getInfo(videoUrl);
console.log(`título: ${info.videoDetails.title}`);
console.log(`canal: ${info.videoDetails.author.name}`);
console.log(`duração: ${info.videoDetails.lengthSeconds}s | views: ${info.videoDetails.viewCount}`);
console.log(`formatos: ${info.formats.length} | cliente: ${info.client}`);

// download 1MB do melhor vídeo+áudio progressivo (itag 18) ou melhor vídeo
const fmt = ytdl.chooseFormat(info.formats, { filter: 'videoandaudio' })
  ?? ytdl.chooseFormat(info.formats, { quality: 'highestvideo' });
console.log(`baixando itag=${fmt.itag} ${fmt.qualityLabel || ''} ${fmt.mimeType}`);

const out = path.join(__dirname, 'sample2.bin');
const result = await new Promise((resolve, reject) => {
  let total = 0;
  const chunks = [];
  const stream = ytdl.default(videoUrl, { format: fmt });
  const timer = setTimeout(() => { stream.destroy(); resolve({ total, chunks, timeout: true }); }, 120000);
  stream.on('info', (i, f) => console.log(`evento info: itag=${f.itag}`));
  stream.on('data', c => {
    total += c.length;
    chunks.push(c);
    if (total >= 1024 * 1024) {
      clearTimeout(timer);
      stream.destroy();
      resolve({ total, chunks });
    }
  });
  stream.on('error', e => { clearTimeout(timer); reject(e); });
  stream.on('end', () => { clearTimeout(timer); resolve({ total, chunks }); });
});
fs.writeFileSync(out, Buffer.concat(result.chunks));
const head = fs.readFileSync(out).slice(0, 12);
const isWebm = head.slice(0, 4).toString('hex') === '1a45dfa3';
const isMp4 = head.slice(4, 8).toString('ascii') === 'ftyp';
console.log(`baixados: ${result.total} bytes${result.timeout ? ' (timeout)' : ''}`);
console.log(`magic: ${head.toString('hex')} -> WebM=${isWebm} MP4=${isMp4}`);
if (result.total < 512 * 1024 || (!isWebm && !isMp4)) {
  console.log('>>> FALHA NO 2º VÍDEO <<<');
  process.exit(1);
}
console.log('>>> 2º VÍDEO OK: módulo robusto <<<');
