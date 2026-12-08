// E2E da rotação de clientes (rede real): pool ao vivo, fallback, download.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.YTDL_COOKIE_FILE = process.env.YTDL_COOKIE_FILE || path.join(__dirname, '..', 'cookies.txt');

let failures = 0;
const ok = (cond, label) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) failures++;
};

console.log('== ytphoenix E2E: rotação de clientes ==\n');
const m = await import('../dist/src/index.js');
const URL_VID = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

// 1) instância com rotação padrão
const ytdl = new m.Ytdl();
const pool = ytdl.rotationReport();
console.log('pool inicial:', pool.map(r => `${r.key}(${Math.round(r.score)})`).join(', '));
ok(pool.length >= 3, `pool tem ${pool.length} clientes`);

// 2) getInfo ao vivo — alimenta score do vencedor
const info = await ytdl.getInfo(URL_VID);
console.log(`\nvencedor: ${info.client} com ${info.formats.length} formatos`);
ok(info.formats.length > 10, 'getInfo retornou formatos');
const after = ytdl.rotationReport().find(r => r.key === info.client);
ok(after.successes >= 1, `score do vencedor ${info.client} alimentado (ok=${after.successes})`);

// 3) fallback: pool só com clientes inválidos + um válido — o válido vence
const weird = new m.Ytdl({ clients: ['tv_lg', 'tv'] });
const info2 = await weird.getInfo(URL_VID);
console.log(`fallback tv_lg→tv: vencedor ${info2.client}`);
ok(info2.client === 'tv', 'cliente inválido é pulado, válido vence');
const lgHealth = weird.rotationReport().find(r => r.key === 'tv_lg');
ok(lgHealth.failures >= 1, `tv_lg registrado como falha (fail=${lgHealth.failures})`);

// 4) download real de 1 MB com a rotação
const fmt = m.chooseFormat(info.formats, { quality: 'highestaudio', filter: 'audioonly' });
const stream = m.downloadFromInfo(info, { format: fmt, range: { start: 0, end: 1048575 } });
const chunks = [];
for await (const c of stream) chunks.push(c);
const total = chunks.reduce((a, c) => a + c.length, 0);
ok(total === 1048576, `download 1MB via rotação: ${total} bytes`);

// 5) rotação manual (API pública): falha artificial move o pick
const { ClientRotation } = m;
const rot = new ClientRotation();
const first = rot.pick();
rot.recordFailure(first, 403);
rot.recordFailure(first, 403);
const second = rot.pick();
console.log(`\nrotação manual: ${first} (403×2) → ${second}`);
ok(second !== first, 'cliente penalizado sai da frente');

// 6) doctor com rotação
const diag = await ytdl.doctor();
console.log(`\ndoctor: player ${diag.player.playerId} | ffmpeg ${diag.ffmpeg.version} | rot ${diag.rotation.length} clientes | termux=${diag.environment.termux}`);
ok(diag.rotation.length >= 3, 'doctor reporta o pool');
ok(diag.ffmpeg.ok, 'doctor acha ffmpeg');

console.log(`\n${failures ? `>>> ${failures} FALHAS <<<` : '>>> E2E ROTAÇÃO COMPLETO <<<'}`);
process.exit(failures ? 1 : 0);
