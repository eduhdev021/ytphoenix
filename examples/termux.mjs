// exemplos/termux.mjs — uso no Android/Termux: paths, storage e ambiente.
import fs from 'node:fs';
import path from 'node:path';
import { Ytdl, detectEnvironment } from '../dist/esm/src/index.js';

// 1) ambiente detectado
const env = detectEnvironment();
console.log('ambiente:', {
  termux: env.termux,
  prefix: env.prefix,
  storage: env.sharedStorage ?? '—',
  tmp: env.tmpDir ?? '(os default)',
});

// 2) saída no storage compartilhado quando no Termux, senão cwd
const downloads = env.sharedStorage
  ? path.join(env.sharedStorage, 'Download')
  : process.cwd();
fs.mkdirSync(downloads, { recursive: true });

// 3) download direto para o celular
const ytdl = new Ytdl(); // client default: tv
const url = process.argv[2] ?? 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
const destino = path.join(downloads, 'ytphoenix-exemplo.mp4');
console.log(`\nbaixando para: ${destino}`);
await ytdl.mux(url, { output: destino, parallel: 4 });
console.log('✓ pronto');

// Dica: no Termux o ffmpeg é instalado com `pkg install ffmpeg`.
// O ytphoenix acha sozinho em $PREFIX/bin/ffmpeg (ou YTDL_FFMPEG_PATH).
