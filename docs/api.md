# API

Módulo: `import { Ytdl, chooseFormat, ... } from 'ytphoenix'` (zero dependências, Node ≥ 20, ESM).

## Classe `Ytdl`

```ts
new Ytdl(options?: YtdlOptions & { rotation?: RotationOptions | false })
```

| Opção | Tipo | Default | Descrição |
| --- | --- | --- | --- |
| `cookie` | `string` | env | header pronto ou arquivo Netscape |
| `clients` | `string[]` | `['tv','web_creator','mweb','web_embedded']` | pool de clientes |
| `rotation` | `object \| false` | `{}` | rotação anti-throttle (false desliga) |
| `lang` / `country` | `string` | `en`/`US` | hl/gl do InnerTube |
| `fetch` | `typeof fetch` | global | injeta fetch custom (proxy!) |
| `timeoutMs` | `number` | 30000 | timeout por requisição/chunk |

Env de cookie: `YTDL_COOKIE` (header) ou `YTDL_COOKIE_FILE` (arquivo Netscape).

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
| `getSuggestions(query)` | `string[]` | autocomplete |
| `getCaptions(link, {lang, format})` | `string` | legendas (vtt/srv3/json3/srt) |
| `getLiveVariants(link)` | `HlsVariant[]` | qualidades de uma live |
| `readLive(link, opts)` | `AsyncGenerator<Uint8Array>` | bytes MPEG-TS da live |
| `doctor()` | `object` | diagnóstico: player (camadas), ffmpeg, cookie, rotação, ambiente |
| `rotationReport()` | `ClientHealth[]` | saúde do pool de clientes |

### `DownloadOptions`

| Opção | Default | Descrição |
| --- | --- | --- |
| `parallel` | 1 | conexões (›1 ativa paralelo com memória constante) |
| `quality` | `highest` | `highest\|lowest\|highestaudio\|highestvideo\|itag` |
| `filter` | — | `video\|videoonly\|audio\|audioonly\|videoandaudio` |
| `range` | — | `{start, end}` bytes |
| `onProgress` | — | `{chunkBytes, downloaded, total}` |
| `retries` | 3 | por erro transitório (403/429 refaz URL) |
| `dlChunkSize` | 10 MiB | chunk do modo sequencial |

### `MuxOptions` / `AudioOptions` / `ClipOptions`

`mux`: `{ output, parallel, video?, audio?, start?, duration?, metadata?, onProgress, signal }`
`audio`: `{ output, format: 'mp3'|'m4a'|'opus'|'wav'|'flac', bitrate, parallel, ... }`
`clip`: `{ output, start, duration, parallel, ... }`

## Standalone (estilo ytdl-core)

```js
import {
  ytdl, getInfo, chooseFormat, downloadFromInfo, search, getPlaylist,
  mux, audio, clip, doctor, validateURL, getVideoID,
} from 'ytphoenix';
```

## Rotação

```js
import { ClientRotation, ThrottleDetector } from 'ytphoenix';
```
Ver [`rotation.md`](rotation.md).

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

interface ClientHealth {
  key: string; score: number;
  successes: number; failures: number; consecutiveFailures: number;
  lastMbps?: number; cooldownUntil?: number;
}
```

## Erros

`YtdlError` com códigos: `BOT_CHECK` (cookie necessário), `AGE_RESTRICTED`, `NO_FORMAT`, `INVALID_URL`, `LIVE_OFFLINE`… A mensagem traz o motivo em PT-BR.
