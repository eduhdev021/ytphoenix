/**
 * innertube.ts — cliente da API privada InnerTube do YouTube (engenharia reversa).
 * Endpoint: POST /youtubei/v1/<método>?prettyPrint=false
 */
import { CLIENTS, YOUTUBE_ORIGIN, type ClientDefinition } from './clients.js';
import { postJson, getText } from './http.js';
import { at, str, ytcfg } from './util.js';

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

export interface InnertubeOptions {
  fetch: typeof fetch;
  lang?: string;
  country?: string;
}

export class InnerTube {
  readonly fetch: typeof fetch;
  readonly lang: string;
  readonly country: string;
  #visitor?: Promise<string>;

  constructor(options: InnertubeOptions) {
    this.fetch = options.fetch;
    this.lang = options.lang ?? 'en';
    this.country = options.country ?? 'US';
  }

  /** visitorData anônimo (sem ele o YouTube responde "confirm you're not a bot"). */
  visitorData(signal?: AbortSignal): Promise<string> {
    this.#visitor ??= this.#fetchVisitorData();
    return this.#visitor;
  }

  async #fetchVisitorData(): Promise<string> {
    const body = await getText(
      this.fetch,
      `${YOUTUBE_ORIGIN}/sw.js_data`,
      { 'User-Agent': BROWSER_UA, Cookie: 'SOCS=CAI' },
      'visitor data do YouTube',
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(body.replace(/^\)\]\}'\s*/, ''));
    } catch {
      throw new Error('visitor data do YouTube não é JSON');
    }
    const visitor = str(at(parsed, 0, 2, 0, 0, 13));
    if (!visitor) throw new Error('visitor data do YouTube sem ID');
    return visitor;
  }

  /** POST /player com contexto do cliente pedido. */
  player(
    clientKey: string,
    request: {
      videoId: string;
      visitorData?: string;
      signatureTimestamp?: number;
      authHeaders?: Record<string, string>;
    },
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const client = CLIENTS[clientKey];
    return postJson(
      this.fetch,
      `${client.origin}/youtubei/v1/player?prettyPrint=false`,
      this.#headers(client, request.visitorData, request.authHeaders),
      {
        context: {
          client: {
            clientName: client.name,
            clientVersion: client.version,
            ...client.context,
            userAgent: client.userAgent,
            hl: this.lang,
            gl: this.country,
            utcOffsetMinutes: 0,
            visitorData: request.visitorData,
          },
        },
        videoId: request.videoId,
        playbackContext: {
          contentPlaybackContext: {
            html5Preference: 'HTML5_PREF_WANTS',
            signatureTimestamp: request.signatureTimestamp,
          },
        },
        contentCheckOk: true,
        racyCheckOk: true,
      },
      `player do cliente ${client.name}`,
      signal,
    );
  }

  /** POST /player com WEB — só para metadados (videoDetails/microformat/captions). */
  webMetadata(
    videoId: string,
    visitorData: string | undefined,
    authHeaders?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    return postJson(
      this.fetch,
      `${YOUTUBE_ORIGIN}/youtubei/v1/player?prettyPrint=false`,
      this.#headers(CLIENTS.web, visitorData, authHeaders),
      {
        context: {
          client: {
            clientName: CLIENTS.web.name,
            clientVersion: CLIENTS.web.version,
            userAgent: CLIENTS.web.userAgent,
            hl: this.lang,
            gl: this.country,
            utcOffsetMinutes: 0,
            visitorData,
          },
        },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      },
      'metadados WEB do YouTube',
      signal,
    );
  }

  /** POST /search (WEB). `params` seleciona o filtro (vídeos/playlists). */
  search(
    request: { query: string; params?: string } | { continuation: string },
    visitorData: string | undefined,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const body =
      'query' in request
        ? { query: request.query, params: request.params }
        : { continuation: request.continuation };
    return postJson(
      this.fetch,
      `${YOUTUBE_ORIGIN}/youtubei/v1/search?prettyPrint=false`,
      this.#headers(CLIENTS.web, visitorData),
      {
        context: this.#webContext(visitorData),
        ...body,
      },
      'busca do YouTube',
      signal,
    );
  }

  /**
   * POST /navigation/resolve_url (WEB) — resolve @handle, /c/nome ou URL de
   * canal no `browseId` (UC...) + `params` da aba inicial.
   */
  resolveUrl(
    url: string,
    visitorData: string | undefined,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    return postJson(
      this.fetch,
      `${YOUTUBE_ORIGIN}/youtubei/v1/navigation/resolve_url?prettyPrint=false`,
      this.#headers(CLIENTS.web, visitorData),
      {
        context: this.#webContext(visitorData),
        url,
      },
      'resolve_url do YouTube',
      signal,
    );
  }

  /** POST /browse (WEB) — playlist (`browseId: VL...`) ou continuation. */
  browse(
    request: { playlistId: string } | { continuation: string },
    visitorData: string | undefined,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const body =
      'playlistId' in request
        ? { browseId: `VL${request.playlistId}` }
        : { continuation: request.continuation };
    return postJson(
      this.fetch,
      `${YOUTUBE_ORIGIN}/youtubei/v1/browse?prettyPrint=false`,
      this.#headers(CLIENTS.web, visitorData),
      {
        context: this.#webContext(visitorData),
        ...body,
      },
      'browse do YouTube',
      signal,
    );
  }

  /**
   * POST /browse (WEB) — canal: `browseId: UC...` com `params` da aba
   * (home/vídeos/shorts/lives/playlists) ou continuation de paginação.
   */
  browseChannel(
    request: { browseId: string; params?: string } | { continuation: string },
    visitorData: string | undefined,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const body =
      'browseId' in request
        ? { browseId: request.browseId, params: request.params }
        : { continuation: request.continuation };
    return postJson(
      this.fetch,
      `${YOUTUBE_ORIGIN}/youtubei/v1/browse?prettyPrint=false`,
      this.#headers(CLIENTS.web, visitorData),
      {
        context: this.#webContext(visitorData),
        ...body,
      },
      'browse de canal do YouTube',
      signal,
    );
  }

  /** GET texto arbitrário (legendas, manifests HLS, sugestões JSONP). */
  text(
    url: string,
    headers: Record<string, string>,
    what: string,
    signal?: AbortSignal,
  ): Promise<string> {
    return getText(this.fetch, url, headers, what, signal);
  }

  #webContext(visitorData: string | undefined): Record<string, unknown> {
    const web = CLIENTS.web;
    return {
      client: {
        clientName: web.name,
        clientVersion: web.version,
        userAgent: web.userAgent,
        hl: this.lang,
        gl: this.country,
        utcOffsetMinutes: 0,
        visitorData,
      },
    };
  }

  #headers(
    client: ClientDefinition,
    visitorData: string | undefined,
    authHeaders?: Record<string, string>,
  ): Record<string, string> {
    return {
      'User-Agent': client.userAgent,
      'X-YouTube-Client-Name': String(client.nameId),
      'X-YouTube-Client-Version': client.version,
      // app nativo não é browser: sem Origin/Referer (ANDROID rejeita com 400)
      ...(client.isNativeApp ? {} : { Origin: client.origin }),
      ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
      ...authHeaders,
    };
  }
}
