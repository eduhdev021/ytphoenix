// exemplos/basico.mjs — início rápido: info + download + escolha de formato.
import fs from 'node:fs';
import { Ytdl, chooseFormat } from '../dist/esm/src/index.js';

const url = process.argv[2] ?? 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
const ytdl = new Ytdl({ client: 'tv' }); // identidade fixa (tv é o default)

// 1) metadados + formatos
const info = await ytdl.getInfo(url);
console.log(`▶ ${info.videoDetails.title}`);
console.log(`  canal: ${info.videoDetails.author.name}`);
console.log(`  formatos: ${info.formats.length} (cliente: ${info.client})`);

// 2) escolher formato
const melhorVideo = chooseFormat(info.formats, { quality: 'highest', filter: 'videoandaudio' });
console.log(`  escolhido: itag ${melhorVideo.itag} ${melhorVideo.qualityLabel ?? ''} ${melhorVideo.mimeType}`);

// 3) baixar com progresso
await new Promise((resolve, reject) => {
  const stream = ytdl.downloadFromInfo(info, {
    format: melhorVideo,
    onProgress: ({ downloaded, total }) => {
      const pct = total ? ((downloaded / total) * 100).toFixed(1) : '?';
      process.stdout.write(`\r  ${pct}% (${(downloaded / 1048576).toFixed(1)} MB)   `);
    },
  });
  stream.pipe(fs.createWriteStream('exemplo.mp4'));
  stream.on('end', resolve);
  stream.on('error', reject);
});
console.log('\n✓ salvo em exemplo.mp4');
