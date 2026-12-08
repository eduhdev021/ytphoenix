// exemplos/busca.mjs — busca, playlist, sugestões e legendas.
import { Ytdl } from '../dist/esm/src/index.js';

const ytdl = new Ytdl(); // client default: tv

// 1) busca com limite
const resultados = await ytdl.search('big buck bunny', { limit: 5 });
console.log('== busca ==');
for (const v of resultados) {
  console.log(`  ${v.title} — ${v.author.name} (${v.lengthSeconds}s, ${v.viewCount ?? '?'} views)`);
}

// 2) autocomplete
const sugestoes = await ytdl.getSuggestions('big buck');
console.log('\n== sugestões ==');
console.log(' ', sugestoes.slice(0, 5).join(' | '));

// 3) playlist completa (primeira encontrada)
const playlists = await ytdl.searchPlaylists('big buck bunny');
if (playlists[0]) {
  const pl = await ytdl.getPlaylist(playlists[0].id, { limit: 10 });
  console.log(`\n== playlist: ${pl.title} (${pl.itemCount} vídeos) ==`);
  for (const item of pl.items.slice(0, 5)) {
    console.log(`  ${item.title} (${item.lengthSeconds}s)`);
  }
}

// 4) legendas
try {
  const srt = await ytdl.getCaptions('https://www.youtube.com/watch?v=aqz-KE-bpKQ', {
    lang: 'en',
    format: 'srt',
  });
  console.log(`\n== legendas EN (srt): ${srt.length} caracteres ==`);
  console.log(srt.slice(0, 200));
} catch (e) {
  console.log('\n(legendas: vídeo sem faixa solicitada —', e.message.slice(0, 60), ')');
}
