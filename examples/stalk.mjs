// exemplos/stalk.mjs — stalk de canal: metadados + vídeos/shorts/lives.
import { Ytdl } from '../dist/esm/src/index.js';

const ytdl = new Ytdl(); // client default: tv

const canal = await ytdl.getChannel('@NASA', { limit: 5 });
console.log(`== ${canal.name}${canal.verified ? ' ✔' : ''} (${canal.handle}) ==`);
console.log(`inscritos: ${canal.subscriberText} | vídeos: ${canal.videoCountText}`);
console.log(`views totais: ${canal.viewCountText} | criado em: ${canal.joinedDateText}`);
if (canal.country) console.log(`país: ${canal.country}`);
if (canal.links.length > 0) console.log(`links: ${canal.links.map(l => l.url).join(', ')}`);

console.log('\n== últimos vídeos ==');
for (const v of canal.videos) {
  console.log(`  [${v.lengthSeconds ?? '?'}s] ${v.title} — ${v.viewCount ?? '?'} views (${v.publishedText})`);
}

console.log('\n== shorts ==');
for (const s of canal.shorts) {
  console.log(`  ${s.title} — ${s.viewCount ?? '?'} views → ${s.url}`);
}

console.log('\n== lives ==');
for (const l of canal.lives) {
  console.log(`  ${l.isLive ? '🔴 AO VIVO' : '⚫ encerrada'} — ${l.title}`);
}

// só vídeos, ordenados por popularidade
const populares = await ytdl.getChannel('@NASA', { tabs: ['videos'], sort: 'popular', limit: 3 });
console.log('\n== top 3 por views ==');
for (const v of populares.videos) {
  console.log(`  ${v.viewCount?.toLocaleString('pt-BR')} views — ${v.title}`);
}
