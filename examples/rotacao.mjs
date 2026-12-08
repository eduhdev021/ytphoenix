// exemplos/rotacao.mjs — anti-throttle: pool de clientes, fallback manual, diagnóstico.
import { Ytdl, ClientRotation, ThrottleDetector } from '../dist/src/index.js';

const ytdl = new Ytdl(); // rotação ativa por padrão

// 1) ver a saúde do pool
console.log('pool inicial:', ytdl.rotationReport().map(r => r.key).join(', '));

// 2) getInfo alimenta os scores automaticamente
const info = await ytdl.getInfo('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
console.log(`vencedor: ${info.client} (${info.formats.length} formatos)`);
console.log('saúde:', ytdl.rotationReport()
  .map(r => `${r.key}=${Math.round(r.score)}`)
  .join(' | '));

// 3) uso manual do motor de rotação (ex.: no seu próprio loop de downloads)
const rot = new ClientRotation({ cooldownMs: 3 * 60_000 });
let client = rot.pick();
console.log(`\ncliente escolhido: ${client}`);
rot.recordFailure(client, 403); // limitado…
rot.recordFailure(client, 403); // …duas vezes → cooldown
const proximo = rot.pick();
console.log(`após 403×2: próximo = ${proximo} (o ${client} esfriou)`);

// 4) detector de throttle em um download
const detector = new ThrottleDetector(1.5, 15_000);
const stream = ytdl.downloadFromInfo(info, {
  filter: 'audioonly',
  quality: 'highestaudio',
  onProgress: ({ downloaded }) => {
    const mbps = downloaded / 1048576 / 1; // simplificação: taxa média
    if (detector.sample(mbps)) {
      console.log('throttle detectado — o pool vai preferir outro cliente');
    }
  },
});
let bytes = 0;
for await (const chunk of stream) bytes += chunk.length;
console.log(`download: ${(bytes / 1048576).toFixed(1)} MB`);

// 5) diagnóstico completo
console.log('\n== doctor ==');
const diag = await ytdl.doctor();
console.log('player:', diag.player.playerId, '| n-transform:', diag.player.layers.n);
console.log('ffmpeg:', diag.ffmpeg.ok ? diag.ffmpeg.version : 'ausente');
console.log('ambiente:', diag.environment.termux ? 'Termux' : 'desktop');
