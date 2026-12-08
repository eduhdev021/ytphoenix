<div align="center">

# 🔥 ytphoenix

**Downloader do YouTube que renasce das cinzas quando o YouTube muda as regras.**

TypeScript puro · zero dependências em runtime · escolha de cliente InnerTube ·
solver auto-adaptativo · download paralelo · ffmpeg integrado · funciona no Termux ·
**ESM + CommonJS**

[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](tsconfig.json)

**README:** [🇧🇷 Português](#-ytphoenix) · [🇺🇸 English](README.en.md)

</div>

---

## Por que o ytphoenix?

O YouTube muda o player, a ofuscação e os limites de taxa **várias vezes por semana**. Ferramentas como o yt-dlp reagem com update de código — você fica preso até sair versão nova. O ytphoenix reage **em runtime**:

| Recurso | yt-dlp | ytdl-core | ytphoenix |
| --- | --- | --- | --- |
| Adaptação a mudanças do player | ⚠️ update manual | ❌ quebra | ✅ **solver comportamental em camadas** |
| Escolha de cliente InnerTube | ⚠️ client presets | ❌ | ✅ **identidades validadas ao vivo, você escolhe** |
| ESM **e** CommonJS | ❌ | ⚠️ CJS | ✅ **dual, exports map completo** |
| Download paralelo (mesmo formato) | ⚠️ só fragmentos HLS | ❌ | ✅ N conexões, **memória constante** |
| Mux vídeo+áudio | ✅ (fila por padrão) | ❌ | ✅ **downloads sobrepostos** + stream copy |
| MP3 / clipe | ✅ `-x` / `--download-sections` | ❌ | ✅ `--mp3` / `--clip ini,dur` |
| Lives (HLS) | ✅ | ✅ | ✅ async iterator |
| Busca / playlists / legendas | ✅ | ✅ | ✅ inclusive autocomplete |
| **Stalk de canal** | ✅ | ❌ | ✅ **metadados + vídeos/shorts/lives com paginação** |
| Termux (Android) | ⚠️ binário pesado | ✅ | ✅ **detecção de ambiente + paths nativos** |
| Diagnóstico | ⚠️ `--verbose` | ❌ | ✅ `ytphoenix doctor` |
| Dependências | Python + libs | 0 | **0** (só Node ≥ 20) |

> **Cookie:** em IP de datacenter o YouTube exige sessão logada. Exporte seus cookies (`SAPISID`) para `cookies.txt` (formato Netscape) e use `YTDL_COOKIE_FILE`. Em IP residencial funciona sem.

## Instalação

```bash
# direto do repo
git clone https://github.com/eduhdev021/ytphoenix.git
cd ytphoenix
npm install        # só devDependencies (typescript)
npm run build

# usar a CLI global
npm link
ytphoenix doctor
```

## Uso rápido

```js
import { Ytdl } from 'ytphoenix';              // ESM
// const { Ytdl } = require('ytphoenix');     // ou CommonJS — mesmo pacote!

const ytdl = new Ytdl({ client: 'tv' });    // identidade: tv | web_creator | mweb...
const info = await ytdl.getInfo('https://www.youtube.com/watch?v=...');

// stream clássico
ytdl.download(url).pipe(fs.createWriteStream('video.mp4'));

// paralelo (memória constante — não estoura RAM em vídeos grandes)
ytdl.downloadFromInfo(info, { parallel: 8 });

// mux 1080p: vídeo e áudio baixados AO MESMO TEMPO + ffmpeg stream copy
await ytdl.mux(url, { output: 'filme.mp4', parallel: 4 });

// MP3 / m4a / opus / wav / flac
await ytdl.audio(url, { format: 'mp3', bitrate: '192k' });

// clipe de 30s a partir de 1:00, sem recodificar
await ytdl.clip(url, { start: 60, duration: 30 });

// cliente fixo da instância (nunca troca sozinho)
console.log(ytdl.client);

// stalk de canal: metadados + vídeos/shorts/lives com paginação
const canal = await ytdl.getChannel('@NASA', { limit: 15 });
console.log(canal.name, canal.subscriberText, canal.joinedDateText);
console.log(canal.videos[0]);          // { title, viewCount, publishedText... }
console.log(canal.shorts.length, 'shorts');
console.log(canal.lives.filter(v => v.isLive)); // transmitindo agora

// só uma aba, ordenada por views
const populares = await ytdl.getChannel('@NASA', {
  tabs: ['videos'],
  sort: 'popular',                     // latest | popular | oldest
  limit: 30,
});

// diagnóstico completo
console.log(await ytdl.doctor());
```

### CLI

```text
ytphoenix download <url> -o video.mp4 -p 8    # paralelo com 8 conexões
ytphoenix download <url> -m                   # mux vídeo+áudio (ffmpeg)
ytphoenix download <url> --mp3                # extrai áudio
ytphoenix download <url> --clip 60,30         # clipe 30s @1:00
ytphoenix info <url>                          # metadados do vídeo
ytphoenix formats <url>                       # lista de formatos (itags)
ytphoenix search "termo" -n 20                # busca vídeos
ytphoenix playlist <url>                      # lista vídeos da playlist
ytphoenix channel @NASA                       # stalk: metadados + vídeos/shorts/lives
ytphoenix channel @NASA --tab shorts -n 30    # só shorts, 30 itens
ytphoenix channel @NASA --sort popular        # vídeos por ordem de views
ytphoenix channel @NASA --json                # saída JSON completa
ytphoenix subs <url> -l pt --srt              # legendas (VTT/SRT)
ytphoenix live <url-da-live> -o live.ts       # grava live em MPEG-TS (--variants: qualidades)
ytphoenix clients [--client tv]               # identidades + teste ao vivo
ytphoenix doctor                              # diagnóstico completo
```

### Escolha de cliente (sem rotação automática)

O YouTube constrói a reputação do seu IP a partir das identidades que ele vê — **trocar de cliente no mesmo IP mancha o IP**. Por isso não há rotação: você escolhe **uma** identidade e mantém, como um aparelho real. As opções (`tv`, `web_creator`, `mweb`…) foram validadas ao vivo; o comando `clients` lista todas com teste real.

```js
const ytdl = new Ytdl({ client: 'web_creator' }); // por instância
// ou: export YTDL_CLIENT=web_creator             // por ambiente
```

Detalhes e recomendações em [`docs/clients.md`](docs/clients.md).

### Como a auto-adaptação do player funciona

O YouTube renomeia funções e troca a ofuscação do `base.js` a cada update (vimos `Ka/La/jx` → dispatchers XOR → `Ja/qf` numa semana). O ytphoenix **não caça nomes**: roda o player atual numa sandbox `vm`, acha a classe de URL **por estrutura** (prototype `set`/`get`/`clone` + 1 método extra) e **valida comportamentalmente** que o construtor resolve o parâmetro `n`. Quando o YouTube renomear de novo, o ytphoenix acha sozinho. Detalhes em [`docs/`](docs/).

## Termux (Android)

```bash
pkg install nodejs ffmpeg
git clone https://github.com/eduhdev021/ytphoenix.git && cd ytphoenix
npm install && npm run build
node dist/bin/ytdl.js download "URL" -m -o ~/storage/downloads/filme.mp4
```

O ytphoenix detecta o Termux sozinho: usa `$PREFIX/tmp`, acha o ffmpeg em `$PREFIX/bin`, e o `doctor` mostra o storage compartilhado.

## Documentação

- [`docs/architecture.md`](docs/architecture.md) — arquitetura em camadas, fluxo InnerTube, sandbox do base.js
- [`docs/clients.md`](docs/clients.md) — identidades InnerTube: como escolher, quando trocar
- [`docs/benchmark.md`](docs/benchmark.md) — velocidade medida: sequencial vs paralelo, a curva em U do `parallel`, cliente `android` em IP residencial
- [`docs/termux.md`](docs/termux.md) — instalação e uso no Android/Termux
- [`docs/api.md`](docs/api.md) — referência da API completa
- [`examples/`](examples/) — snippets prontos (busca, playlist, live, MP3, mux…)

## Testes

```bash
npm test                    # unit (sem rede): seleção de cliente, exports, dual ESM/CJS
npm run test:e2e            # rede real: getInfo, download, mux, MP3, clipe (precisa cookies.txt)
npm run test:e2e:clients    # rede real: clientes ao vivo + download via require()
```

## Limitações (honestas)

- O throttle **por IP** (comum em datacenter) não é quebrável por nenhum cliente — IP residencial/proxy é o que resolve de verdade. Trocar de identidade no mesmo IP só piora a reputação.
- O YouTube pode exigir PO token para alguns clientes a qualquer momento; o comando `clients` mostra o estado de cada um ao vivo.
- Download de vídeo com DRM não é suportado (e não será).

## Licença

[MIT](LICENSE) © Eduh Develop

> ⚠️ **Uso responsável:** baixe apenas conteúdo próprio ou permitido. Respeite os Termos de Serviço do YouTube e os direitos autorais.
