# API

Módulo dual: `import { Ytdl } from 'ytphoenix'` (ESM) ou `const { Ytdl } = require('ytphoenix')` (CommonJS) — zero dependências, Node ≥ 20.

Mesmos nomes de export nos dois formatos (`getInfo`, `chooseFormat`, `parsePlaylistIdExport`, `version`, default function…).

## Classe `Ytdl`

```ts
new Ytdl(options?: YtdlOptions)
```

| Opção | Tipo | Default | Descrição |
| --- | --- | --- | --- |
| `cookie` | `string` | env | header pronto ou arquivo Netscape |
| `client` | `string` | `'tv'` | identidade InnerTube fixa (ver [`clients.md`](clients.md)) |
| `clients` | `string[]` | `['tv','web_creator',...]` | ordem de tentativa se `client` não for dado |
| `lang` / `country` | `string` | `en`/`US` | hl/gl do InnerTube |
| `fetch` | `typeof fetch` | global | injeta fetch custom (proxy!) |
| `timeoutMs` | `number` | 30000 | timeout por requisição/chunk |

Env vars:

| Var | Uso |
| --- | --- |
| `YTDL_COOKIE` | header `Cookie:` pronto (sessão logada) |
| `YTDL_COOKIE_FILE` | caminho de arquivo Netscape |
| `YTDL_CLIENT` | cliente default da instância (`tv`, `web_creator`…) |
| `YTDL_FFMPEG_PATH` | caminho do binário ffmpeg (ex.: Termux: `$PREFIX/bin/ffmpeg`) |

### Métodos

| Método | Retorna | Descrição |
| --- | --- | --- |
| `getInfo(link, signal?)` | `VideoInfo` | metadados + formatos com URL pronta |
| `download(link, options?)` | `Readable` | stream (emite `info`) — API clássica |
| `downloadFromInfo(info, options?)` | `Readable` | idem, a partir de info |
| `mux(link, options?)` | `FfmpegResult` | vídeo+áudio: downloads **sobrepostos** + ffmpeg `-c copy` |
| `audio(link, options?)` | `FfmpegResult` | MP3/m4a/opus/wav/flac |
| `clip(link, options?)` | `FfmpegResult` | recorte start/duration sem recodificar |
| `search(query, {limit})` | `SearchVideo[]` | busca (paginação automática) |
| `searchPlaylists(query)` | `PlaylistSummary[]` | busca de playlists |
| `getPlaylist(idOrUrl, {limit})` | `PlaylistInfo` | playlist completa |
| `getChannel(idOrUrl, {tabs, sort, limit})` | `ChannelInfo` | **stalk de canal**: metadados + vídeos/shorts/lives com paginação |
| `getSuggestions(query)` | `string[]` | autocomplete |
| `getCaptions(link, {lang, format})` | `string` | legendas — `format`: `CaptionFormat.Vtt\|Srv3\|Json3` |
| `getCaptionsSrt(link, {lang})` | `string` | legendas convertidas para SRT |
| `getCaptionEvents(link, {lang})` | `{start, duration, text}[]` | eventos com timing (json3) |
| `getLiveVariants(link)` | `HlsVariant[]` | qualidades de uma live |
| `readLive(link, opts)` | `AsyncGenerator<Uint8Array>` | bytes MPEG-TS da live |
| `doctor()` | `object` | diagnóstico: player (camadas), ffmpeg, cookie, cliente, ambiente |
| `client` | `string` (getter) | identidade fixa desta instância |

### `DownloadOptions` (herda `ChooseFormatOptions`)

| Opção | Default | Descrição |
| --- | --- | --- |
| `quality` | `highest` | `highest\|lowest\|highestaudio\|highestvideo\|<itag>` |
| `filter` | — | `video\|videoonly\|audio\|audioonly\|videoandaudio` ou predicado |
| `format` | — | formato exato (vence quality/filter) |
| `range` | — | `{start, end}` bytes (partial download) |
| `dlChunkSize` | 10 MiB | chunk ranged do modo sequencial |
| `highWaterMark` | 512 KiB | backpressure do stream de saída |

### `MuxOptions` / `AudioOptions` / `ClipOptions`

`mux`: `{ output, parallel: 4, video?: ChooseFormatOptions, audio?: ChooseFormatOptions, start?, duration?, metadata?, onProgress, signal }`
`audio`: `{ output, format: 'mp3'|'m4a'|'opus'|'wav'|'flac', bitrate?, parallel, start?, duration?, metadata?, onProgress, signal }`
`clip`: `{ output, start, duration, parallel, onProgress, signal }`

Downloads internos usam `retries: 3` por padrão (403/429 refazem a URL via
`getInfo` antes de retomar). `parallel` máximo: 16 conexões.

## Standalone (estilo ytdl-core)

```js
import {
  ytdl, getInfo, chooseFormat, filterFormats, downloadFromInfo,
  search, searchPlaylistsFn, getPlaylistFn, getSuggestionsFn,
  getCaptions, getCaptionsSrt, getLiveVariants, readLive,
  mux, audio, clip, doctor,
  validateURL, validateID, getURLVideoID, getVideoID,
  parsePlaylistIdExport, version, Ytdl, YtdlError, CaptionFormat,
  detectEnvironment, download,
} from 'ytphoenix';
```

`validateID(id)` testa o padrão de ID de 11 caracteres `[\w-]{11}`; `getURLVideoID`/`getVideoID`
extraem o ID de qualquer forma de URL; `CaptionFormat` é o enum
`Vtt|Srv3|Json3`; `detectEnvironment()` detecta Termux/ffmpeg locais;
`version` é a versão do pacote.

## Clientes InnerTube

```js
new Ytdl({ client: 'web_creator' });   // tv | web_creator | mweb | web_embedded
process.env.YTDL_CLIENT = 'mweb';      // ou via ambiente
```
Sem troca automática — identidade fixa por instância. Ver [`clients.md`](clients.md).

## Tipos principais

```ts
interface VideoInfo {
  videoDetails: VideoDetails;        // título, autor, duração, views, datas…
  formats: VideoFormat[];            // itag, qualityLabel, mimeType, url, contentLength…
  playerResponse: unknown;           // resposta bruta do InnerTube
  captionTracks: CaptionTrack[];
  hlsManifestUrl?: string;
  client: string;                    // cliente que venceu ('tv', 'web_creator'…)
}

interface FfmpegResult {
  file: string;            // caminho do arquivo final
  downloadedBytes: number; // total baixado (vídeo+áudio no mux)
  elapsedMs: number;       // tempo total
}



## Stalk de canal (`getChannel`)

```ts
const canal = await ytdl.getChannel('@NASA', {
  tabs: ['videos', 'shorts', 'live'], // default: as três
  sort: 'latest',                     // latest | popular | oldest (aba vídeos)
  limit: 30,                          // máximo de itens POR ABA (paginação automática)
});

canal.name;              // 'NASA'
canal.handle;            // '@NASA'
canal.subscriberCount;   // 15200000
canal.videoCount;        // 6213
canal.viewCountText;     // '1,142,935,534 views'
canal.joinedDateText;    // 'Joined Jun 3, 2008'
canal.country;           // 'United States' (quando o canal informa)
canal.verified;          // true
canal.links;             // [{ title: 'nasa.gov', url: 'nasa.gov' }, ...]
canal.availableTabs;     // ['Home', 'Videos', 'Shorts', 'Live', ...]
canal.videos;            // ChannelVideo[]: { id, url, title, lengthSeconds, viewCount, publishedText, isLive, thumbnails }
canal.shorts;            // ChannelShort[]: { id, url, title, viewCount, thumbnails }
canal.lives;             // ChannelVideo[] (isLive=true ⇒ transmitindo agora)
```

Aceita `@handle`, `UC...` cru, `/c/nome`, `/user/nome` ou URL completa
(`/@NASA/videos`, `/channel/UC.../streams`…). Exige rede; em IP de datacenter
usa o cookie da instância (`YTDL_COOKIE_FILE`) automaticamente.

CLI equivalente:

```bash
ytphoenix channel @NASA -n 20 --sort popular --json
```

## Erros

`YtdlError` com códigos: `BOT_CHECK` (cookie necessário), `AGE_RESTRICTED`, `NO_FORMAT`, `INVALID_URL`, `LIVE_OFFLINE`… A mensagem traz o motivo em PT-BR.
