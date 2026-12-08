/**
 * ytdl-core-ts — YouTube downloader em TypeScript puro, zero dependências.
 *
 * Refeito por engenharia reversa da API privada do YouTube (InnerTube):
 *   - POST /youtubei/v1/player com clientes TVHTML5/WEB_CREATOR/...;
 *   - autenticação de sessão via cookie + SAPISIDHASH (SHA1);
 *   - decifração de `signatureCipher` e transform do parâmetro `n` executando
 *     o base.js do player numa sandbox `vm`;
 *   - download do googlevideo: sequencial em chunks ranged, PARALELO com N
 *     conexões ordenadas, e retry 403/429 com refresh automático de URL;
 *   - busca de vídeos/playlists, playlists completas, legendas (VTT/SRT/json3),
 *     sugestões de autocomplete e leitura de lives (HLS).
 *
 * API compatível com o ytdl-core clássico:
 *   import ytdl from 'ytdl-core-ts';
 *   ytdl(url).pipe(fs.createWriteStream('video.mp4'));
 *   const info = await ytdl.getInfo(url);
 *   await ytdl.search('big buck bunny');
 *
 * Cookies: em IP de datacenter o YouTube exige sessão logada ("Sign in to
 * confirm you're not a bot"). Passe a opção `cookie`, as variáveis de ambiente
 * YTDL_COOKIE (header pronto) ou YTDL_COOKIE_FILE (arquivo Netscape).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { DEFAULT_CLIENTS, CLIENTS } from './clients.js';
import { CookieAuth, normalizeCookie } from './cookie.js';
import {
  CaptionFormat,
  chooseTrack,
  fetchCaptionEvents,
  fetchCaptions,
  fetchCaptionsSrt,
  type CaptionTrackInfo,
} from './captions.js';
import { downloadFromInfo as downloadInfoImpl } from './download.js';
import { chooseFormat as choose, filterFormats as filterBy } from './formats.js';
import {
  getChannel as fetchChannel,
  getSuggestions as fetchSuggestions,
  getPlaylist as fetchPlaylist,
  parsePlaylistId,
  searchPlaylists as fetchSearchPlaylists,
  searchVideos as fetchSearchVideos,
  type ChannelInfo,
  type ChannelShort,
  type ChannelSort,
  type ChannelTab,
  type ChannelVideo,
  type PlaylistInfo,
  type PlaylistSummary,
  type SearchVideo,
} from './discovery.js';
import { YtdlError } from './errors.js';
import {
  clipDownload,
  detectEnvironment,
  extractAudio,
  ffmpegAvailable,
  muxDownload,
  type HostEnvironment,
  type AudioOptions,
  type ClipOptions,
  type FfmpegResult,
  type MuxOptions,
} from './ffmpeg.js';
import { parseHlsMaster, readLive as readLiveImpl, type HlsVariant } from './hls.js';
import { doctor as doctorPlayer } from './sig.js';
import { timedFetch } from './http.js';
import { InnerTube } from './innertube.js';
import { resolveInfo } from './info.js';
import { extractVideoID } from './util.js';
import type {
  ChooseFormatOptions,
  DownloadOptions,
  ProgressEvent,
  Quality,
  VideoFormat,
  VideoInfo,
  YtdlOptions,
} from './types.js';

export type {
  CaptionTrackInfo,
  ChannelInfo,
  ChannelShort,
  ChannelSort,
  ChannelTab,
  ChannelVideo,
  ChooseFormatOptions,
  DownloadOptions,
  HlsVariant,
  PlaylistInfo,
  PlaylistSummary,
  ProgressEvent,
  Quality,
  SearchVideo,
  VideoFormat,
  VideoInfo,
  YtdlOptions,
};
export { CaptionFormat, YtdlError, detectEnvironment };

/** Lê cookie das variáveis de ambiente (YTDL_COOKIE ou YTDL_COOKIE_FILE). */
function cookieFromEnv(): string | undefined {
  if (process.env.YTDL_COOKIE) return normalizeCookie(process.env.YTDL_COOKIE);
  const file = process.env.YTDL_COOKIE_FILE;
  if (file && existsSync(file)) return normalizeCookie(readFileSync(file, 'utf-8'));
  // padrão: cookies.txt no diretório de trabalho
  const local = path.join(process.cwd(), 'cookies.txt');
  if (existsSync(local)) return normalizeCookie(readFileSync(local, 'utf-8'));
  return undefined;
}

export class Ytdl {
  readonly #innertube: InnerTube;
  readonly #clients: readonly string[];
  readonly #client: string;
  readonly #cookieAuth?: CookieAuth;
  readonly #fetch: typeof fetch;
  #lastInfo?: { videoId: string; info: VideoInfo };

  constructor(options: YtdlOptions = {}) {
    const rawFetch = options.fetch ?? globalThis.fetch;
    this.#fetch = timedFetch(rawFetch, options.timeoutMs ?? 30_000);
    this.#innertube = new InnerTube({
      fetch: this.#fetch,
      lang: options.lang,
      country: options.country,
    });
    this.#clients = options.clients && options.clients.length > 0 ? options.clients : DEFAULT_CLIENTS;
    // UM cliente fixo por instância (trocar de identidade no mesmo IP mancha a
    // reputação do IP — a escolha é sua, não automática). Env YTDL_CLIENT força.
    const preferred = options.client ?? process.env.YTDL_CLIENT ?? this.#clients[0];
    if (!CLIENTS[preferred]) {
      throw new YtdlError(
        'INVALID_CLIENT',
        `Cliente desconhecido: "${preferred}". Disponíveis: ${Object.keys(CLIENTS).join(', ')}`,
      );
    }
    this.#client = preferred;
    const cookie = options.cookie ?? cookieFromEnv();
    if (cookie) this.#cookieAuth = new CookieAuth(cookie, this.#fetch);
  }

  /** Cliente InnerTube fixo desta instância. */
  get client(): string {
    return this.#client;
  }

  /** Metadados + formatos com URL pronta. */
  async getInfo(link: string, signal?: AbortSignal): Promise<VideoInfo> {
    const videoId = extractVideoID(link);
    const info = await resolveInfo(this.#innertube, videoId, {
      clients: [this.#client],
      cookieAuth: this.#cookieAuth,
      signal,
    });
    this.#lastInfo = { videoId, info };
    return info;
  }

  /** Refaz o getInfo e devolve URL fresca do mesmo itag (retry de 403/429). */
  async #refreshUrl(info: VideoInfo, signal?: AbortSignal): Promise<string> {
    const wantedItag = info.formats[0]?.itag;
    const fresh = await this.getInfo(`https://www.youtube.com/watch?v=${info.videoDetails.id}`, signal);
    const match = fresh.formats.find(f => f.itag === wantedItag) ?? fresh.formats[0];
    if (!match) throw new YtdlError('NO_FORMAT', 'Nenhum formato após refresh');
    return match.url;
  }

  /** Stream de download do formato escolhido (API clássica; `parallel > 1` ativa paralelo). */
  download(link: string, options: DownloadOptions = {}): Readable {
    const stream = new PassThrough({ highWaterMark: options.highWaterMark || 1024 * 512 });
    this.getInfo(link)
      .then(info => {
        const refresh = (): Promise<string> => this.#refreshUrl(info);
        const { stream: dl, format } = downloadInfoImpl(info, options, this.#fetch, refresh);
        stream.emit('info', info, format);
        dl.on('data', (chunk: Buffer) => stream.write(chunk));
        dl.on('end', () => stream.end());
        dl.on('error', (err: Error) => stream.destroy(err));
        stream.on('close', () => dl.destroy());
      })
      .catch((err: Error) => stream.destroy(err));
    return stream;
  }

  /** Baixa a partir de um `info` já obtido (com retry de URL embutido). */
  downloadFromInfo(info: VideoInfo, options: DownloadOptions = {}): Readable {
    const refresh = (): Promise<string> => this.#refreshUrl(info);
    return downloadInfoImpl(info, options, this.#fetch, refresh).stream;
  }

  /** Busca vídeos (paginação automática até `limit`). */
  async search(query: string, options?: { limit?: number; signal?: AbortSignal }): Promise<SearchVideo[]> {
    return fetchSearchVideos(this.#innertube, query, options);
  }

  /** Busca playlists. */
  async searchPlaylists(query: string, options?: { limit?: number; signal?: AbortSignal }): Promise<PlaylistSummary[]> {
    return fetchSearchPlaylists(this.#innertube, query, options);
  }

  /** Playlist completa por ID ou URL (todos os vídeos, com paginação). */
  async getPlaylist(idOrUrl: string, options?: { limit?: number; signal?: AbortSignal }): Promise<PlaylistInfo> {
    return fetchPlaylist(this.#innertube, idOrUrl, options);
  }

  /**
   * Stalk de canal: metadados completos (nome, @handle, inscritos, views
   * totais, país, data de criação, links) + vídeos, shorts e lives com
   * paginação automática. Aceita `UC...`, `@handle`, `/c/nome`, `/user/nome`
   * ou URL completa (com ou sem `/videos`, `/shorts`, `/streams`).
   */
  async getChannel(
    idOrUrl: string,
    options?: {
      tabs?: readonly ChannelTab[];
      sort?: ChannelSort;
      limit?: number;
      signal?: AbortSignal;
    },
  ): Promise<ChannelInfo> {
    return fetchChannel(this.#innertube, idOrUrl, options);
  }

  /** Sugestões de autocomplete. */
  async getSuggestions(query: string, signal?: AbortSignal): Promise<string[]> {
    return fetchSuggestions(this.#innertube, query, signal);
  }

  /** Legendas do vídeo no formato nativo (vtt/srv3/json3). */
  async getCaptions(
    link: string,
    options?: { lang?: string; format?: CaptionFormat; signal?: AbortSignal },
  ): Promise<string> {
    const info = await this.getInfo(link, options?.signal);
    const track = chooseTrack(info.captionTracks, options?.lang);
    return fetchCaptions(this.#innertube, track, options?.format ?? CaptionFormat.Vtt, undefined, options?.signal);
  }

  /** Legendas convertidas para SRT. */
  async getCaptionsSrt(link: string, options?: { lang?: string; signal?: AbortSignal }): Promise<string> {
    const info = await this.getInfo(link, options?.signal);
    const track = chooseTrack(info.captionTracks, options?.lang);
    return fetchCaptionsSrt(this.#innertube, track, options?.signal);
  }

  /** Eventos de legenda com timing (json3). */
  async getCaptionEvents(
    link: string,
    options?: { lang?: string; signal?: AbortSignal },
  ): Promise<{ start: number; duration: number; text: string }[]> {
    const info = await this.getInfo(link, options?.signal);
    const track = chooseTrack(info.captionTracks, options?.lang);
    return fetchCaptionEvents(this.#innertube, track, options?.signal);
  }

  /** Variantes HLS de uma live (qualidades disponíveis do manifest). */
  async getLiveVariants(link: string, signal?: AbortSignal): Promise<HlsVariant[]> {
    const info = await this.getInfo(link, signal);
    if (!info.hlsManifestUrl) {
      throw new YtdlError('NO_FORMAT', 'O vídeo não é uma live (sem manifest HLS)');
    }
    const client = CLIENTS[info.client ?? 'tv'];
    return parseHlsMaster(this.#innertube, info.hlsManifestUrl, client?.userAgent, signal);
  }

  /** Lê a live como stream de bytes MPEG-TS (termina quando a live termina). */
  async *readLive(
    link: string,
    options?: { variantUrl?: string; liveBufferMs?: number; idleMs?: number; signal?: AbortSignal },
  ): AsyncGenerator<Uint8Array> {
    const info = await this.getInfo(link, options?.signal);
    if (!info.hlsManifestUrl) {
      throw new YtdlError('NO_FORMAT', 'O vídeo não é uma live (sem manifest HLS)');
    }
    const client = CLIENTS[info.client ?? 'tv'];
    let variantUrl = options?.variantUrl;
    if (!variantUrl) {
      const variants = await parseHlsMaster(this.#innertube, info.hlsManifestUrl, client?.userAgent, options?.signal);
      variantUrl = variants[0]?.url ?? info.hlsManifestUrl;
    }
    yield* readLiveImpl(this.#innertube, variantUrl, client?.userAgent, options);
  }

  /** Mux vídeo+áudio com ffmpeg: os dois downloads rodam SOBREPOSTOS. */
  async mux(link: string, options?: MuxOptions): Promise<FfmpegResult> {
    const info = await this.getInfo(link, options?.signal);
    return muxDownload(
      { info, fetch: this.#fetch, refreshUrl: (): Promise<string> => this.#refreshUrl(info) },
      options,
    );
  }

  /** Extrai/converte o áudio (mp3/m4a/opus/wav/flac) com ffmpeg. */
  async audio(link: string, options?: AudioOptions): Promise<FfmpegResult> {
    const info = await this.getInfo(link, options?.signal);
    return extractAudio(
      { info, fetch: this.#fetch, refreshUrl: (): Promise<string> => this.#refreshUrl(info) },
      options,
    );
  }

  /** Recorta um clipe (start/duration) sem recodificar. */
  async clip(link: string, options?: ClipOptions): Promise<FfmpegResult> {
    const info = await this.getInfo(link, options?.signal);
    return clipDownload(
      { info, fetch: this.#fetch, refreshUrl: (): Promise<string> => this.#refreshUrl(info) },
      options,
    );
  }

/** Diagnóstico das camadas do solver + ffmpeg + ambiente (para `ytphoenix doctor`). */
  async doctor(signal?: AbortSignal): Promise<{
    player: Awaited<ReturnType<typeof doctorPlayer>>;
    ffmpeg: { ok: boolean; version?: string; path?: string };
    cookie: boolean;
    client: string;
    environment: HostEnvironment;
  }> {
    return {
      player: await doctorPlayer(this.#fetch, signal),
      ffmpeg: await ffmpegAvailable(),
      cookie: this.#cookieAuth !== undefined,
      client: this.#client,
      environment: detectEnvironment(),
    };
  }
}

// ---------------------------------------------------------------------------
// API clássica (função exportada, como o ytdl-core original)
// ---------------------------------------------------------------------------

const defaultInstance = new Ytdl();

function ytdl(link: string, options?: DownloadOptions): Readable {
  return defaultInstance.download(link, options);
}

export default ytdl;

export const getInfo = (link: string, signal?: AbortSignal): Promise<VideoInfo> =>
  defaultInstance.getInfo(link, signal);
export const chooseFormat = (formats: VideoFormat[], options?: ChooseFormatOptions): VideoFormat =>
  choose(formats, options);
export const filterFormats = (formats: VideoFormat[], filter?: ChooseFormatOptions['filter']): VideoFormat[] =>
  filterBy(formats, filter);
export const search = (query: string, options?: { limit?: number; signal?: AbortSignal }): Promise<SearchVideo[]> =>
  defaultInstance.search(query, options);
export const searchPlaylistsFn = (query: string, options?: { limit?: number; signal?: AbortSignal }): Promise<PlaylistSummary[]> =>
  defaultInstance.searchPlaylists(query, options);
export const getPlaylistFn = (idOrUrl: string, options?: { limit?: number; signal?: AbortSignal }): Promise<PlaylistInfo> =>
  defaultInstance.getPlaylist(idOrUrl, options);
export const getChannelFn = (
  idOrUrl: string,
  options?: {
    tabs?: readonly ChannelTab[];
    sort?: ChannelSort;
    limit?: number;
    signal?: AbortSignal;
  },
): Promise<ChannelInfo> => defaultInstance.getChannel(idOrUrl, options);
export const getSuggestionsFn = (query: string, signal?: AbortSignal): Promise<string[]> =>
  defaultInstance.getSuggestions(query, signal);
export const getCaptions = (
  link: string,
  options?: { lang?: string; format?: CaptionFormat; signal?: AbortSignal },
): Promise<string> => defaultInstance.getCaptions(link, options);
export const getCaptionsSrt = (link: string, options?: { lang?: string; signal?: AbortSignal }): Promise<string> =>
  defaultInstance.getCaptionsSrt(link, options);
export const getLiveVariants = (link: string, signal?: AbortSignal): Promise<HlsVariant[]> =>
  defaultInstance.getLiveVariants(link, signal);
export const downloadFromInfo = (info: VideoInfo, options: DownloadOptions = {}): Readable =>
  defaultInstance.downloadFromInfo(info, options);
export const readLive = (
  link: string,
  options?: { variantUrl?: string; liveBufferMs?: number; idleMs?: number; signal?: AbortSignal },
): AsyncGenerator<Uint8Array> => defaultInstance.readLive(link, options);
export const parsePlaylistIdExport = parsePlaylistId;
export const mux = (link: string, options?: MuxOptions): Promise<FfmpegResult> =>
  defaultInstance.mux(link, options);
export const audio = (link: string, options?: AudioOptions): Promise<FfmpegResult> =>
  defaultInstance.audio(link, options);
export const clip = (link: string, options?: ClipOptions): Promise<FfmpegResult> =>
  defaultInstance.clip(link, options);
export const doctor = (signal?: AbortSignal): Promise<Awaited<ReturnType<Ytdl['doctor']>>> =>
  defaultInstance.doctor(signal);
export const validateURL = (link: string): boolean => {
  try { extractVideoID(link); return true; } catch { return false; }
};
export const getURLVideoID = (link: string): string => extractVideoID(link);
export const getVideoID = (link: string): string => extractVideoID(link);
export const validateID = (id: string): boolean => /^[\w-]{11}$/.test(id);
export const version = '2.1.0';
export { ytdl as download };
export type { AudioOptions, ClipOptions, FfmpegResult, MuxOptions };
