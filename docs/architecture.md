# Arquitetura

O ytphoenix fala direto com a **API privada InnerTube** do YouTube (a mesma que os apps oficiais usam), sem browser e sem dependências.

## Visão em camadas

```
┌────────────────────────────────────────────────────────────┐
│  API pública (index.ts)  ·  CLI (bin/ytdl.ts)              │
├────────────────────────────────────────────────────────────┤
│  rotation.ts   — pool de clientes + scores + cooldown      │
├────────────────────────────────────────────────────────────┤
│  info.ts       — resolveInfo: playback + metadados         │
│  innertube.ts  — POST /youtubei/v1/player|search|browse    │
│  clients.ts    — identidades (TVHTML5, WEB_CREATOR, MWEB…) │
│  cookie.ts     — SAPISIDHASH (SHA1) + DATASYNC_ID          │
├────────────────────────────────────────────────────────────┤
│  sig.ts        — sandbox vm do base.js: n-transform +      │
│                  decipher (SOLVER AUTO-ADAPTATIVO)         │
│  formats.ts    — parse de adaptiveFormats + decipherUrl    │
├────────────────────────────────────────────────────────────┤
│  download.ts   — sequencial, paralelo N-conexões com spill │
│                  em disco (memória constante), retry 403   │
│  hls.ts        — lives: master playlist + segmentos TS     │
│  ffmpeg.ts     — mux sobreposto, MP3, clipe, Termux        │
└────────────────────────────────────────────────────────────┘
```

## Fluxo de um `getInfo`

1. `rotation.pick()` escolhe o cliente mais saudável do pool;
2. `loadPlayer()` baixa o `base.js` atual e prepara o solver na sandbox;
3. `POST /youtubei/v1/player` com o contexto do cliente + `signatureTimestamp`;
4. `parseFormats` normaliza `adaptiveFormats`; `decipherUrl` aplica n-transform/decipher quando a URL vem cifrada;
5. sucesso/falha alimenta o score da rotação (`recordSuccess`/`recordFailure`);
6. metadados completos vêm de um segundo player (cliente WEB) quando o cliente de playback os omite.

## O solver auto-adaptativo (sig.ts)

O YouTube assina as URLs de duas formas: `signatureCipher` (embaralha a assinatura) e o parâmetro `n` (transformação que evita HTTP 403 após expiração). Ambas são implementadas por funções ofuscadas no `base.js` que mudam a cada update.

O ytphoenix resolve em **camadas**:

| Camada | O que faz | Quando usa |
| --- | --- | --- |
| 0 | Clientes InnerTube (tv) entregam URLs já decifradas | hoje, sempre |
| 1 | **n-transform comportamental**: acha a classe de URL por estrutura (proto `set`/`get`/`clone` + 1 método extra) no namespace `g` do player e valida que `new Classe(url).get("n")` devolve o `n` transformado | quando a URL tem `n=` |
| 2 | decipher legado (dispatchers com seletores extraídos por âncoras semânticas) | se algum cliente voltar a cifrar URLs |

**Por que é à prova de renomeação:** nenhum nome de função é fixado. Vimos o player rolar de `4478f82b` (`Ka/La/jx`) para `65ba00d2` (dispatchers XOR + `mz/rf`) e voltar — o solver resolveu os dois layouts sem mudança de código. O `doctor` mostra qual estratégia venceu e qual classe/método foi descoberto.

## Sandbox do base.js

O `base.js` (3 MB) roda num `vm.Context` com stubs de browser (DOM, navigator, fetch rejeitando, etc.). Um hook injetado no fim da closure principal expõe o namespace `g` do player. A descoberta estrutural varre `g.*` procurando a classe com o prototype certo e testa o construtor com um `n` de prova — validação 100% comportamental.

## Download paralelo com memória constante

`downloadFormatParallel` divide o `contentLength` em N partes baixadas simultâneas. Cada parte **vaza para arquivo temporário** (`$PREFIX/tmp` no Termux) em chunks de leitura — a RAM usada é O(chunk), não O(arquivo). Isso permite o mux rodar **dois** downloads paralelos sem estourar memória (bug real encontrado no desenvolvimento: OOM em vídeo 4K com o design antigo de buffers em RAM).

O retry de 403/429 refaz o `getInfo` (URL fresca — e possivelmente cliente novo, via rotação) e retoma a parte que falhou.

## Arquivos

| Arquivo | Papel |
| --- | --- |
| `src/index.ts` | API pública (`Ytdl`), exports estilo ytdl-core |
| `src/rotation.ts` | `ClientRotation` + `ThrottleDetector` |
| `src/clients.ts` | Identidades InnerTube (pool validado ao vivo) |
| `src/innertube.ts` | cliente da API privada |
| `src/cookie.ts` | cookie Netscape/header + SAPISIDHASH |
| `src/sig.ts` | solver auto-adaptativo + `doctor` |
| `src/formats.ts` | parse/decifração de formatos |
| `src/info.ts` | `resolveInfo` (playback + metadados) |
| `src/download.ts` | downloads sequencial/paralelo |
| `src/hls.ts` | lives |
| `src/captions.ts` | legendas (vtt/srv3/json3/srt) |
| `src/discovery.ts` | busca, playlists, sugestões |
| `src/ffmpeg.ts` | mux/MP3/clipe + ambiente Termux |
| `src/http.ts` | fetch com timeout por chunk |
