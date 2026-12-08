// exemplos/ffmpeg.mjs — mux 1080p, MP3 e clipe com ffmpeg integrado.
import fs from 'node:fs';
import { Ytdl } from '../dist/esm/src/index.js';

const url = process.argv[2] ?? 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
const ytdl = new Ytdl(); // client default: tv

// 1) mux: vídeo + áudio baixados AO MESMO TEMPO, unidos com stream copy
console.log('== mux 720p ==');
const mux = await ytdl.mux(url, {
  output: 'exemplo-mux.mp4',
  parallel: 4,
  video: { quality: 247, filter: 'videoonly' }, // 720p webm
  onProgress: e => {
    if (e.phase === 'download' && e.total) {
      process.stdout.write(`\r  download ${(e.downloaded / e.total * 100).toFixed(0)}%   `);
    }
  },
});
console.log(`\n✓ ${mux.file} (${(fs.statSync(mux.file).size / 1048576).toFixed(1)} MB em ${(mux.elapsedMs / 1000).toFixed(1)}s)`);

// 2) MP3 192k com metadados
console.log('\n== MP3 ==');
const mp3 = await ytdl.audio(url, { output: 'exemplo.mp3', format: 'mp3', bitrate: '192k' });
console.log(`✓ ${mp3.file} (${(fs.statSync(mp3.file).size / 1048576).toFixed(1)} MB)`);

// 3) clipe de 30s a partir de 1:00, sem recodificar
console.log('\n== clipe ==');
const clipe = await ytdl.clip(url, { output: 'exemplo-clipe.mp4', start: 60, duration: 30 });
console.log(`✓ ${clipe.file} (${(fs.statSync(clipe.file).size / 1048576).toFixed(1)} MB)`);
