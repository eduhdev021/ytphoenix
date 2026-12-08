// exemplos/clientes.mjs — escolha de identidade InnerTube (ESM e CJS).
import { Ytdl } from '../dist/esm/src/index.js';
import { createRequire } from 'node:module';

const URL_VID = process.argv[2] ?? 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

// 1) escolha explícita: cada instância tem UMA identidade fixa
const tv = new Ytdl({ client: 'tv' });              // TV Samsung Tizen (recomendado)
const creator = new Ytdl({ client: 'web_creator' }); // YouTube Studio (exige cookie)

console.log(`instância tv:    cliente=${tv.client}`);
console.log(`instância studio: cliente=${creator.client}`);

// 2) via ambiente (default para o processo todo)
process.env.YTDL_CLIENT = 'web_creator';
const viaEnv = new Ytdl();
console.log(`via YTDL_CLIENT:  cliente=${viaEnv.client}`);
delete process.env.YTDL_CLIENT;

// 3) validação: cliente inválido é rejeitado na hora com a lista
try {
  new Ytdl({ client: 'android' });
} catch (e) {
  console.log(`rejeitado: ${e.message}`);
}

// 4) uso real — cada instância baixa com a própria identidade
const info = await tv.getInfo(URL_VID);
console.log(`\ntv → ${info.formats.length} formatos (resposta marcada: ${info.client})`);

// 5) CommonJS no mesmo pacote: require() funciona igual
const require = createRequire(import.meta.url);
const cjs = require('../dist/cjs/src/index.js');
const cjsInst = new cjs.Ytdl({ client: 'tv' });
const cjsInfo = await cjsInst.getInfo(URL_VID);
console.log(`require() CJS → ${cjsInfo.formats.length} formatos (cliente ${cjsInst.client})`);

console.log('\nDica: ytphoenix clients  — lista identidades com teste ao vivo');
