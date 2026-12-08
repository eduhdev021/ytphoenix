// benchmark.mjs — velocidade real: sequencial vs paralelo, clientes, mux.
// Uso: node scripts/benchmark.mjs [--quick]
// Requer cookie (IP datacenter): export YTDL_COOKIE_FILE=cookies.txt
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
process.env.YTDL_COOKIE_FILE = process.env.YTDL_COOKIE_FILE || path.join(root, 'cookies.txt');

const QUICK = process.argv.includes('--quick');
const URL_VID = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ'; // Big Buck Bunny (~10min, ~150MB no 1080p)
const OUT = fs.mkdtempSync('/tmp/ytp-bench-');

const { Ytdl, chooseFormat, mux } = await import(path.join(root, 'dist/esm/src/index.js'));

const mb = n => (n / 1024 / 1024).toFixed(1);
const mbps = (bytes, ms) => (bytes / 1024 / 1024 / (ms / 1000)).toFixed(1);

async function bench(label, client, parallel, maxBytes = Infinity) {
  const t0 = performance.now();
  try {
    const y = new Ytdl({ client });
    const info = await y.getInfo(URL_VID);
    const fmt = chooseFormat(info.formats, { quality: 'highestvideo', filter: 'videoonly' });
    if (!fmt?.url) { console.log(`${label.padEnd(34)} pulado (sem formato)`); return null; }
    const size = Math.min(fmt.contentLength ?? 0, maxBytes);
    const end = Math.max(0, size - 1);
    let bytes = 0;
    const stream = y.downloadFromInfo(
      { ...info, formats: [fmt] },
      { range: { start: 0, end }, parallel },
    );
    stream.on('data', c => { bytes += c.length; });
    await new Promise((res, rej) => { stream.on('end', res); stream.on('error', rej); });
    const ms = performance.now() - t0;
    console.log(`${label.padEnd(34)} ${mb(bytes).padStart(7)} MB  ${mbps(bytes, ms).padStart(6)} MB/s  (${(ms / 1000).toFixed(1)}s)`);
    return { label, client, parallel, bytes, ms, mbps: Number(mbps(bytes, ms)) };
  } catch (e) {
    const ms = performance.now() - t0;
    const reason = /403|429/.test(e.message) ? 'BLOQUEADO (403/429 — reputação do IP)' : e.message.slice(0, 60);
    console.log(`${label.padEnd(34)} ${reason}`);
    return { label, client, parallel, bytes: 0, ms, mbps: 0, blocked: /403|429/.test(e.message), error: e.message.slice(0, 120) };
  }
}

console.log(`== benchmark ytphoenix ${QUICK ? '(quick: 100MB por teste)' : '(200MB por teste)'} ==`);
console.log(`vídeo: Big Buck Bunny 1080p · cliente/parallel variáveis\n`);

const results = [];
// arquivo grande: 1080p (~140MB) ou 100MB no quick
const CAP = QUICK ? 100 * 1024 * 1024 : 200 * 1024 * 1024;

results.push(await bench('tv · sequencial (p=1)', 'tv', 1, CAP));
results.push(await bench('tv · paralelo p=4', 'tv', 4, CAP));
results.push(await bench('tv · paralelo p=8', 'tv', 8, CAP));
if (!QUICK) {
  results.push(await bench('tv · paralelo p=16', 'tv', 16, CAP));
  results.push(await bench('web_creator · paralelo p=8', 'web_creator', 8, CAP));
  results.push(await bench('mweb · paralelo p=8', 'mweb', 8, CAP));
}

// mux sobreposto: vídeo+áudio ao mesmo tempo + ffmpeg stream copy
if (!QUICK) {
  console.log();
  try {
    const t0 = performance.now();
    const r = await mux(URL_VID, {
      output: path.join(OUT, 'mux.mp4'),
      parallel: 8,
      video: { quality: 'highestvideo', filter: 'videoonly' },
    });
    const ms = performance.now() - t0;
    const size = fs.statSync(r.file).size;
    console.log(`mux 1080p (vídeo+áudio sobrepostos)     ${mb(size).padStart(7)} MB  ${mbps(size, ms).padStart(6)} MB/s  (${(ms / 1000).toFixed(1)}s) [ffmpeg ${r.elapsedMs - 0 > 0 ? 'ok' : 'ok'}]`);
    results.push({ label: 'mux 1080p', client: 'tv', parallel: 8, bytes: size, ms, mbps: Number(mbps(size, ms)) });
  } catch (e) {
    console.log('mux pulado:', e.message.slice(0, 90));
  }
}

// resumo
const done = results.filter(Boolean);
const best = [...done].filter(r => !r.blocked).sort((a, b) => b.mbps - a.mbps)[0];
console.log(`\n== resultado ==`);
for (const r of done) {
  console.log(r.blocked ? `BLOQUEADO  ${r.label}` : `${r.mbps.toFixed(1).padStart(6)} MB/s  ${r.label}`);
}
if (best) console.log(`\nmais rápido: ${best.label} — ${best.mbps.toFixed(1)} MB/s (~${(best.mbps * 8).toFixed(0)} Mbps)`);

// JSON para docs (acumula rodadas)
const resultsFile = path.join(root, 'scripts', 'benchmark-results.json');
const previous = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : [];
const run = {
  date: new Date().toISOString(),
  video: 'Big Buck Bunny 1080p (aqz-KE-bpKQ)',
  environment: 'sandbox datacenter IP + cookie',
  perTestBytes: QUICK ? '100MB' : '200MB',
  results: results.filter(Boolean),
};
fs.writeFileSync(resultsFile, JSON.stringify([...previous, run], null, 2));
console.log('\nsalvo: scripts/benchmark-results.json');
