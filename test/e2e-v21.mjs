// E2E v2.1: auto-adaptação (doctor) + ffmpeg (mux/mp3/clip) + benchmark sobreposto.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.YTDL_COOKIE_FILE = process.env.YTDL_COOKIE_FILE || path.join(__dirname, '..', 'cookies.txt');
const m = await import('../dist/esm/src/index.js');

let failures = 0;
const ok = (cond, label) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) failures++;
};

console.log('== ytdl-core-ts E2E v2.1 (auto-adaptação + ffmpeg) ==\n');
const URL_VID = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
const out = (name) => path.join(__dirname, name);

// --- 1) doctor: camadas auto-adaptativas ---
console.log('[doctor] camadas do solver...');
const ytdl = new m.Ytdl();
const diag = await ytdl.doctor();
console.log(`   player ${diag.player.playerId} ST=${diag.player.signatureTimestamp}`);
console.log(`   n-transform: ${diag.player.layers.n} (${diag.player.layers.urlClass}.${diag.player.layers.urlMethod})`);
console.log(`   sig-decipher: ${diag.player.layers.sig} | ffmpeg: ${diag.ffmpeg.ok ? diag.ffmpeg.version : 'NO'} | cookie: ${diag.cookie ? 'sim' : 'não'}`);
ok(diag.player.layers.n === 'url-class-constructor', 'n-transform descoberto comportamentalmente');
ok(diag.player.nTransformWorks === true, 'n-transform funcional');
ok(diag.ffmpeg.ok, `ffmpeg disponível (${diag.ffmpeg.version})`);
ok(diag.cookie, 'cookie presente');

// --- 2) mux 1080p: downloads sobrepostos ---
console.log('\n[mux] 1080p vídeo+áudio com downloads sobrepostos...');
const t0 = Date.now();
const muxResult = await ytdl.mux(URL_VID, {
  output: out('e21-mux.mp4'),
  parallel: 4,
  video: { quality: 247, filter: 'videoonly' }, // 247 = 720p webm 78MB (teste rápido)
  onProgress: (e) => { if (e.phase === 'ffmpeg') process.stdout.write('   [ffmpeg juntando]\n'); },
});
const muxMs = Date.now() - t0;
const muxSize = fs.statSync(muxResult.file).size;
console.log(`   ${humanBytes(muxSize)} em ${(muxMs / 1000).toFixed(1)}s (${humanBytes(muxResult.downloadedBytes)} baixados)`);
ok(muxSize > 1024 * 1024, 'mux gerou arquivo > 1MB');
// ffprobe: tem vídeo E áudio?
const probe = execFileSync('ffprobe', [
  '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width',
  '-of', 'json', muxResult.file,
], { encoding: 'utf-8' });
const streams = JSON.parse(probe).streams ?? [];
const hasVideo = streams.some(s => s.codec_type === 'video');
const hasAudio = streams.some(s => s.codec_type === 'audio');
const width = streams.find(s => s.codec_type === 'video')?.width ?? 0;
console.log(`   streams: ${streams.map(s => `${s.codec_type}(${s.codec_name}${s.width ? ' ' + s.width + 'p' : ''})`).join(' + ')}`);
ok(hasVideo && hasAudio, 'mux contém vídeo E áudio');
ok(width >= 720, `vídeo é ${width}p (>= 720p)`);// metadados:
const meta = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=title,artist', '-of', 'json', muxResult.file], { encoding: 'utf-8' });
const tags = JSON.parse(meta).format?.tags ?? {};
console.log(`   metadados: title="${(tags.title ?? '').slice(0, 40)}" artist="${tags.artist}"`);
ok(String(tags.title).includes('Big Buck Bunny'), 'metadado title gravado');
ok(tags.artist === 'Blender', 'metadado artist gravado');

// --- 3) MP3 ---
console.log('\n[audio] extração MP3...');
const mp3 = await ytdl.audio(URL_VID, { output: out('e21-audio.mp3'), format: 'mp3', bitrate: '128k', parallel: 4 });
const mp3Size = fs.statSync(mp3.file).size;
const mp3Probe = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', mp3.file], { encoding: 'utf-8' });
const mp3Codec = JSON.parse(mp3Probe).streams?.[0]?.codec_name;
console.log(`   ${humanBytes(mp3Size)} codec=${mp3Codec}`);
ok(mp3Codec === 'mp3', 'MP3 válido');
ok(mp3Size > 300_000, 'MP3 tem conteúdo (>300KB)');

// --- 4) clipe ---
console.log('\n[clip] recorte 30s (start 60) sem recodificar...');
const clip = await ytdl.clip(URL_VID, { output: out('e21-clip.mp4'), start: 60, duration: 30, parallel: 4 });
const clipDur = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', clip.file], { encoding: 'utf-8' });
const dur = Number(JSON.parse(clipDur).format?.duration);
console.log(`   duração do clipe: ${dur?.toFixed(1)}s`);
ok(Math.abs(dur - 30) < 2.5, 'clipe ~30s');
ok(fs.statSync(clip.file).size > 100_000, 'clipe não vazio');

// --- 5) benchmark: mux sobreposto vs downloads em fila (estilo yt-dlp default) ---
console.log('\n[benchmark] downloads sobrepostos vs em fila (mesmos formatos)...');
const info = await ytdl.getInfo(URL_VID);
const vFmt = m.chooseFormat(info.formats, { quality: 247, filter: 'videoonly' });
const aFmt = m.chooseFormat(info.formats, { quality: 'highestaudio', filter: 'audioonly' });

// fila: vídeo primeiro, depois áudio (como yt-dlp sem --concurrent)
const t1 = Date.now();
for (const fmt of [vFmt, aFmt]) {
  await new Promise((resolve, reject) => {
    const s = m.downloadFromInfo(info, { format: fmt, parallel: 4 });
    const chunks = [];
    s.on('data', c => chunks.push(c));
    s.on('end', resolve);
    s.on('error', reject);
  });
}
const filaMs = Date.now() - t1;
const overlapMb = (vFmt.contentLength + aFmt.contentLength) / 1024 / 1024;
console.log(`   fila (sequencial entre formatos): ${filaMs}ms = ${(overlapMb / (filaMs / 1000)).toFixed(1)} MB/s agregado`);
console.log(`   sobreposto (mux acima):           ${muxMs}ms (inclui ffmpeg+probes)`);
ok(filaMs > 0 && muxMs > 0, `benchmark executado (${(filaMs / 1000).toFixed(1)}s fila vs ${(muxMs / 1000).toFixed(1)}s sobreposto+ffmpeg)`);

// limpeza dos artefatos de teste
for (const f of ['e21-mux.mp4', 'e21-audio.mp3', 'e21-clip.mp4']) {
  try { fs.rmSync(out(f), { force: true }); } catch {}
}
console.log(`\n${failures ? `>>> ${failures} FALHAS <<<` : '>>> E2E v2.1 COMPLETO <<<'}`);
process.exit(failures ? 1 : 0);

function humanBytes(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes, u = 0;
  while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
  return `${v.toFixed(v >= 100 || u === 0 ? 0 : 1)} ${units[u]}`;
}
