/**
 * discovery.ts — busca de vídeos, sugestões de autocomplete e playlists
 * (engenharia reversa dos endpoints WEB /search e /browse).
 */
import { YtdlError } from './errors.js';
import type { InnerTube } from './innertube.js';
import { at, isRecord, list, num, str, text, extractVideoID } from './util.js';

/** Filtros de busca (params do InnerTube que selecionam a aba de resultado). */
const FILTERS = {
  video: 'EgIQAQ%3D%3D',
  playlist: 'EgIQAw%3D%3D',
} as const;

export const SUGGEST_URL = 'https://suggestqueries-clients6.youtube.com/complete/search';

export interface SearchVideo {
  id: string;
  url: string;
  title: string;
  author: { id?: string; name?: string; url?: string };
  lengthSeconds?: number;
  viewCount?: number;
  isLive: boolean;
  isUpcoming: boolean;
  thumbnails: { url: string; width?: number; height?: number }[];
}

export interface PlaylistSummary {
  id: string;
  url: string;
  title: string;
  author: { id?: string; name?: string; url?: string };
  videoCount?: number;
}

export interface PlaylistVideo {
  id: string;
  url: string;
  title: string;
  author: { id?: string; name?: string };
  lengthSeconds?: number;
  isLive: boolean;
}

export interface PlaylistInfo {
  id: string;
  url: string;
  title: string;
  description?: string;
  author: { id?: string; name?: string; url?: string };
  videoCount?: number;
  viewCount?: number;
  videos: PlaylistVideo[];
}

/** Abas de conteúdo de canal suportadas pelo stalk. */
export type ChannelTab = 'videos' | 'shorts' | 'live';

/** Ordenação da aba de vídeos (chips Latest/Popular/Oldest). */
export type ChannelSort = 'latest' | 'popular' | 'oldest';

/** Vídeo de canal (lockupViewModel LOCKUP_CONTENT_TYPE_VIDEO na aba vídeos/lives). */
export interface ChannelVideo {
  id: string;
  url: string;
  title: string;
  lengthSeconds?: number;
  viewCount?: number;
  /** Texto relativo de publicação ("4 days ago", "Streamed 9 hours ago"). */
  publishedText?: string;
  /** `true` se o badge diz LIVE (transmitindo agora). */
  isLive: boolean;
  thumbnails: { url: string; width?: number; height?: number }[];
}

/** Short do canal (shortsLockupViewModel na aba shorts). */
export interface ChannelShort {
  id: string;
  url: string;
  title: string;
  viewCount?: number;
  thumbnails: { url: string; width?: number; height?: number }[];
}

/** Resultado do stalk: metadados do canal + conteúdo das abas pedidas. */
export interface ChannelInfo {
  id: string;
  url: string;
  handle?: string;
  name: string;
  description?: string;
  avatarUrl?: string;
  bannerUrl?: string;
  subscriberCount?: number;
  subscriberText?: string;
  videoCount?: number;
  videoCountText?: string;
  viewCountText?: string;
  /** Data de criação do canal ("Joined Jun 3, 2008"). */
  joinedDateText?: string;
  country?: string;
  verified?: boolean;
  links: { title: string; url: string }[];
  /** Abas disponíveis no canal (títulos crus: Home, Videos, Shorts...). */
  availableTabs: string[];
  videos: ChannelVideo[];
  shorts: ChannelShort[];
  lives: ChannelVideo[];
}

const WATCH = (id: string): string => `https://www.youtube.com/watch?v=${id}`;

/** Percorre a árvore JSON coletando objetos por nome de renderer. */
function collect(value: unknown, key: string, found: unknown[] = []): unknown[] {
  if (Array.isArray(value)) {
    for (const item of value) collect(item, key, found);
  } else if (isRecord(value)) {
    for (const [name, child] of Object.entries(value)) {
      if (name === key && isRecord(child)) found.push(child);
      else collect(child, key, found);
    }
  }
  return found;
}

function thumbnailsOf(value: unknown): SearchVideo['thumbnails'] {
  return list(value).flatMap(t => {
    const url = str(at(t, 'url'));
    return url ? [{ url, width: num(at(t, 'width')), height: num(at(t, 'height')) }] : [];
  });
}

/** "1,2 mi visualizações" / "1.234 views" / "1.7M views" -> número. */
function parseAbbreviated(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const m = /([\d.,]+)\s*(mil|m|mi|k|b|bilh|million|billion)?/iu.exec(value.replace(/\u00a0/g, ' '));
  if (!m) return undefined;
  const raw = m[1];
  const suffix = m[2]?.toLowerCase();
  const mult = suffix === 'k' || suffix === 'mil' ? 1e3
    : suffix === 'm' || suffix === 'mi' || suffix === 'million' ? 1e6
    : suffix === 'b' || suffix === 'bilh' || suffix === 'billion' ? 1e9
    : 1;
  // Separador único seguido de 1-2 dígitos com sufixo (k/m/mi) é DECIMAL
  // ("1.7M views", "1,7 mi") — o resto é separador de milhar ("1,234,567").
  const separators = (raw.match(/[.,]/gu) ?? []).length;
  const firstSep = raw.search(/[.,]/u);
  const digitsAfterSep = firstSep >= 0 ? raw.length - firstSep - 1 : 0;
  const isDecimal = separators === 1 && suffix !== undefined && digitsAfterSep >= 1 && digitsAfterSep <= 2;
  const base = Number(isDecimal ? raw.replace(',', '.') : raw.replace(/[.,]/gu, ''));
  if (!Number.isFinite(base)) return undefined;
  return Math.round(base * mult);
}

/** "10:15" / "1:02:03" -> segundos. */
function parseClock(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parts = value.trim().split(':').map(Number);
  if (parts.some(p => !Number.isFinite(p))) return undefined;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

function ownerFromByline(byline: unknown, badges: unknown[]): SearchVideo['author'] {
  const endpoint = at(byline, 'runs', 0, 'navigationEndpoint');
  const badgesVerified = badges.some(b => /VERIFIED/u.test(String(at(b, 'metadataBadgeRenderer', 'style'))));
  const author = {
    id: str(at(endpoint, 'browseEndpoint', 'browseId')),
    name: text(byline),
    url: str(at(endpoint, 'commandMetadata', 'webCommandMetadata', 'url')) ??
      str(at(endpoint, 'browseEndpoint', 'canonicalBaseUrl')),
    verified: badgesVerified || undefined,
  };
  return author;
}

/** Sumário de um videoRenderer (busca de vídeos). */
function videoRendererSummary(renderer: Record<string, unknown>): SearchVideo | undefined {
  const id = str(at(renderer, 'videoId'));
  const title = text(at(renderer, 'title'));
  if (!id || !title || at(renderer, 'isPlayable') === false) return undefined;
  const badges = list(at(renderer, 'badges'));
  const isLive =
    badges.some(b => /LIVE/u.test(String(at(b, 'metadataBadgeRenderer', 'style')))) ||
    at(renderer, 'lengthText') === undefined;
  const start = num(at(renderer, 'upcomingEventData', 'startTime'));
  return {
    id,
    url: WATCH(id),
    title,
    author: ownerFromByline(
      at(renderer, 'ownerText') ?? at(renderer, 'longBylineText'),
      list(at(renderer, 'ownerBadges')),
    ),
    lengthSeconds: isLive ? undefined : num(at(renderer, 'lengthSeconds')) ?? parseClock(text(at(renderer, 'lengthText'))),
    viewCount: isLive ? undefined : parseAbbreviated(text(at(renderer, 'viewCountText')) ?? text(at(renderer, 'shortViewCountText'))),
    isLive,
    isUpcoming: at(renderer, 'upcomingEventData') !== undefined,
    thumbnails: thumbnailsOf(at(renderer, 'thumbnail', 'thumbnails')),
    upcomingAt: start !== undefined ? new Date(start * 1000) : undefined,
  } as SearchVideo;
}

/** Sumário de playlist (lockupViewModel, layout atual da busca). */
function playlistLockupSummary(lockup: Record<string, unknown>): PlaylistSummary | undefined {
  if (at(lockup, 'contentType') !== 'LOCKUP_CONTENT_TYPE_PLAYLIST') return undefined;
  const id = str(at(lockup, 'contentId'));
  const title = text(at(lockup, 'metadata', 'lockupMetadataViewModel', 'title'));
  if (!id || !title) return undefined;
  const metadata = at(lockup, 'metadata', 'lockupMetadataViewModel');
  const part = at(metadata, 'metadata', 'contentMetadataViewModel', 'metadataRows', 0, 'metadataParts', 0);
  const endpoint = at(part, 'text', 'commandRuns', 0, 'onTap', 'innertubeCommand');
  return {
    id,
    url: `https://www.youtube.com/playlist?list=${id}`,
    title,
    author: {
      id: str(at(endpoint, 'browseEndpoint', 'browseId')),
      name: text(at(part, 'text')),
      url: str(at(endpoint, 'browseEndpoint', 'canonicalBaseUrl')),
    },
    videoCount: parseAbbreviated(str(at(collect(lockup, 'thumbnailBadgeViewModel')[0], 'text'))),
  };
}

/** Vídeo de playlist (lockupViewModel LOCKUP_CONTENT_TYPE_VIDEO dentro do browse). */
function playlistVideoSummary(lockup: Record<string, unknown>): PlaylistVideo | undefined {
  if (at(lockup, 'contentType') !== 'LOCKUP_CONTENT_TYPE_VIDEO') return undefined;
  const id = str(at(lockup, 'contentId'));
  const metadata = at(lockup, 'metadata', 'lockupMetadataViewModel');
  const title = text(at(metadata, 'title'));
  if (!id || !title) return undefined;
  // badges (duração/live) ficam nos overlays da thumbnail
  const badges = collect(at(lockup, 'contentImage', 'thumbnailViewModel', 'overlays'), 'thumbnailBadgeViewModel')
    .flatMap(b => str(at(b, 'text')) ?? []);
  const length = badges.map(parseClock).find(v => v !== undefined);
  const rows = list(at(metadata, 'metadata', 'contentMetadataViewModel', 'metadataRows'));
  return {
    id,
    url: WATCH(id),
    title,
    author: { name: text(at(rows, 0, 'metadataParts', 0, 'text')) },
    lengthSeconds: length,
    isLive: badges.some(b => /LIVE/u.test(b)),
  };
}

/** Vídeo de playlist no layout antigo (playlistVideoRenderer). */
function playlistRendererSummary(renderer: Record<string, unknown>): PlaylistVideo | undefined {
  const id = str(at(renderer, 'videoId'));
  const title = text(at(renderer, 'title'));
  if (!id || !title) return undefined;
  return {
    id,
    url: WATCH(id),
    title,
    author: ownerFromByline(at(renderer, 'shortBylineText'), []),
    lengthSeconds: num(at(renderer, 'lengthSeconds')) ?? parseClock(text(at(renderer, 'lengthText'))),
    isLive: at(renderer, 'lengthText') === undefined,
  };
}

function continuationToken(page: Record<string, unknown>): string | undefined {
  const lists: unknown[][] = [
    ...collect(page, 'sectionListRenderer').map(s => list(at(s, 'contents'))),
    ...collect(page, 'itemSectionRenderer').map(s => list(at(s, 'contents'))),
    ...collect(page, 'playlistVideoListRenderer').map(s => list(at(s, 'contents'))),
    ...collect(page, 'appendContinuationItemsAction').map(a => list(at(a, 'continuationItems'))),
    ...collect(page, 'richGridRenderer').map(g => list(at(g, 'contents'))),
  ];
  return lists
    .flat()
    .map(item =>
      str(at(item, 'continuationItemRenderer', 'continuationEndpoint', 'continuationCommand', 'token')) ??
      str(at(item, 'nextContinuationData', 'continuation')),
    )
    .find(token => token !== undefined);
}

const MAX_PAGES = 500;

/** Busca vídeos com paginação automática até `limit`. */
export async function searchVideos(
  innertube: InnerTube,
  query: string,
  options?: { limit?: number; signal?: AbortSignal },
): Promise<SearchVideo[]> {
  const limit = options?.limit ?? 20;
  const visitor = await innertube.visitorData(options?.signal);
  let page = await innertube.search({ query, params: FILTERS.video }, visitor, options?.signal);
  const out: SearchVideo[] = [];
  const seen = new Set<string>();
  for (let pages = 1; ; pages++) {
    for (const renderer of collect(page, 'videoRenderer')) {
      const summary = videoRendererSummary(renderer as Record<string, unknown>);
      if (summary && !seen.has(summary.id)) {
        seen.add(summary.id);
        out.push(summary);
      }
    }
    const token = continuationToken(page);
    if (out.length >= limit || !token || pages >= MAX_PAGES) return out.slice(0, limit);
    page = await innertube.search({ continuation: token }, visitor, options?.signal);
  }
}

/** Busca playlists com paginação automática até `limit`. */
export async function searchPlaylists(
  innertube: InnerTube,
  query: string,
  options?: { limit?: number; signal?: AbortSignal },
): Promise<PlaylistSummary[]> {
  const limit = options?.limit ?? 10;
  const visitor = await innertube.visitorData(options?.signal);
  let page = await innertube.search({ query, params: FILTERS.playlist }, visitor, options?.signal);
  const out: PlaylistSummary[] = [];
  const seen = new Set<string>();
  for (let pages = 1; ; pages++) {
    for (const lockup of collect(page, 'lockupViewModel')) {
      const summary = playlistLockupSummary(lockup as Record<string, unknown>);
      if (summary && !seen.has(summary.id)) {
        seen.add(summary.id);
        out.push(summary);
      }
    }
    const token = continuationToken(page);
    if (out.length >= limit || !token || pages >= MAX_PAGES) return out.slice(0, limit);
    page = await innertube.search({ continuation: token }, visitor, options?.signal);
  }
}

/** Playlist completa por ID ou URL (paginação automática até `limit`). */
export async function getPlaylist(
  innertube: InnerTube,
  idOrUrl: string,
  options?: { limit?: number; signal?: AbortSignal },
): Promise<PlaylistInfo> {
  const id = parsePlaylistId(idOrUrl);
  const limit = options?.limit ?? 5000;
  const visitor = await innertube.visitorData(options?.signal);
  let page = await innertube.browse({ playlistId: id }, visitor, options?.signal);

  const metadata = collect(page, 'playlistMetadataRenderer')[0];
  const header = collect(page, 'playlistHeaderRenderer')[0];
  const pageHeader = collect(page, 'pageHeaderViewModel')[0];
  if (!metadata && !header && !pageHeader) {
    throw new YtdlError('NOT_FOUND', `A playlist ${id} não existe ou não é pública`);
  }

  const videos: PlaylistVideo[] = [];
  const seen = new Set<string>();
  for (let pages = 1; ; pages++) {
    for (const lockup of collect(page, 'lockupViewModel')) {
      const summary = playlistVideoSummary(lockup as Record<string, unknown>);
      if (summary && !seen.has(summary.id)) {
        seen.add(summary.id);
        videos.push(summary);
      }
    }
    for (const renderer of collect(page, 'playlistVideoRenderer')) {
      const summary = playlistRendererSummary(renderer as Record<string, unknown>);
      if (summary && !seen.has(summary.id)) {
        seen.add(summary.id);
        videos.push(summary);
      }
    }
    const token = continuationToken(page);
    if (videos.length >= limit || !token || pages >= MAX_PAGES) break;
    page = await innertube.browse({ continuation: token }, visitor, options?.signal);
  }

  const rows = list(at(pageHeader, 'metadata', 'contentMetadataViewModel', 'metadataRows'));
  const counts = rows
    .slice(1)
    .flatMap(row => list(at(row, 'metadataParts')))
    .map(part => text(at(part, 'text')))
    .filter(part => part !== undefined && /\d/u.test(part));

  const ownerEndpoint = at(collect(page, 'videoOwnerRenderer')[0], 'title', 'runs', 0, 'navigationEndpoint');
  return {
    id,
    url: `https://www.youtube.com/playlist?list=${id}`,
    title:
      text(at(metadata, 'title')) ??
      text(at(header, 'title')) ??
      text(at(pageHeader, 'title', 'dynamicTextViewModel', 'text')) ??
      '',
    description: str(at(metadata, 'description')) ?? text(at(header, 'descriptionText')),
    author: {
      id: str(at(ownerEndpoint, 'browseEndpoint', 'browseId')),
      name: text(at(collect(page, 'videoOwnerRenderer')[0], 'title')) ?? text(at(header, 'ownerText')),
      url: str(at(ownerEndpoint, 'browseEndpoint', 'canonicalBaseUrl')),
    },
    videoCount: parseAbbreviated(text(at(header, 'numVideosText'))) ?? parseAbbreviated(counts[0]),
    viewCount: parseAbbreviated(text(at(header, 'viewCountText'))) ?? parseAbbreviated(counts[1]),
    videos: videos.slice(0, limit),
  };
}

/** Extrai ID de playlist de URL (`list=`) ou aceita ID cru (PL.../OL.../RD...). */
export function parsePlaylistId(input: string): string {
  const trimmed = input.trim();
  if (/^(PL|OL|RD|UL|UU|LL|FL)[\w-]{10,}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const list = url.searchParams.get('list');
    if (list && /^(PL|OL|RD|UL|UU|LL|FL)[\w-]{10,}$/.test(list)) return list;
  } catch { /* não é URL */ }
  throw new YtdlError('INVALID_URL', `Não é uma URL/ID de playlist: ${input}`);
}

/** Sugestões de autocomplete (endpoint público JSONP). */
export async function getSuggestions(
  innertube: InnerTube,
  query: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const url = new URL(SUGGEST_URL);
  url.search = new URLSearchParams({
    client: 'youtube',
    ds: 'yt',
    hl: innertube.lang,
    gl: innertube.country,
    q: query,
  }).toString();
  const body = await innertube.text(url.href, { 'User-Agent': 'Mozilla/5.0' }, 'sugestões do YouTube', signal);
  let parsed: unknown;
  try {
    parsed = JSON.parse(/^[^(]*\((.*)\)\s*;?\s*$/su.exec(body)?.[1] ?? 'null');
  } catch {
    throw new YtdlError('REQUEST_FAILED', 'sugestões do YouTube não eram JSONP');
  }
  const entries = at(parsed, 1);
  if (!Array.isArray(entries)) {
    throw new YtdlError('REQUEST_FAILED', 'sugestões do YouTube sem completions');
  }
  return entries.flatMap(entry => str(at(entry, 0)) ?? []);
}

/** Detecta se o input é URL de playlist (para CLI/API decidir o que fazer). */
export function looksLikePlaylistUrl(input: string): boolean {
  try {
    const url = new URL(input.startsWith('http') ? input : `https://${input}`);
    return !!url.searchParams.get('list');
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Stalk de canal (browse UC...): metadados + abas vídeos/shorts/lives.
// ---------------------------------------------------------------------------

/** `params` das abas de canal (engenharia reversa dos tabs do /browse). */
const CHANNEL_TAB_PARAMS: Record<ChannelTab, string> = {
  videos: 'EgZ2aWRlb3PyBgQKAjoA',
  shorts: 'EgZzaG9ydHPyBgUKA5oBAA%3D%3D',
  live: 'EgdzdHJlYW1z8gYECgJ6AA%3D%3D',
};

/** Tokens de ordenação da aba vídeos são continuations emitidas pelos chips. */
const SORT_CHIP_INDEX: Record<ChannelSort, number> = { latest: 0, popular: 1, oldest: 2 };

/**
 * Aceita UC.../HC..., @handle, /c/nome, /channel/UC..., /@handle/videos etc.
 * Devolve `{ browseId, params }` prontos para o /browse (ou continuation já).
 */
export function parseChannelInput(input: string): { url: string; isChannel: boolean } {
  const trimmed = input.trim();
  // ID cru de canal
  if (/^(UC|HC)[\w-]{20,}$/.test(trimmed)) {
    return { url: `https://www.youtube.com/channel/${trimmed}`, isChannel: true };
  }
  // @handle cru
  if (/^@[\w.-]{3,}$/.test(trimmed)) {
    return { url: `https://www.youtube.com/${trimmed}`, isChannel: true };
  }
  try {
    const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    const host = url.hostname.replace(/^www\.|^m\./, '');
    if (host !== 'youtube.com' && !host.endsWith('.youtube.com')) {
      throw new Error('não é youtube.com');
    }
    const path = url.pathname.replace(/\/+$/, '');
    // /channel/UC..., /@handle, /c/nome, /user/nome (qualquer sub-aba)
    if (/^\/(channel\/(UC|HC)[\w-]+|@[\w.-]+|c\/[\w.-]+|user\/[\w.-]+)/u.test(path)) {
      return { url: `${url.origin}${path}`, isChannel: true };
    }
  } catch { /* cai fora */ }
  return { url: trimmed, isChannel: false };
}

/** Resolves @handle//c/nome/URL no browseId UC... (+ params da home, se vier). */
async function resolveChannel(
  innertube: InnerTube,
  input: string,
  signal?: AbortSignal,
): Promise<{ browseId: string; homeParams?: string }> {
  const { url, isChannel } = parseChannelInput(input);
  if (!isChannel) {
    throw new YtdlError('INVALID_URL', `Não é uma URL/ID/handle de canal: ${input}`);
  }
  const visitor = await innertube.visitorData(signal);
  const resolved = await innertube.resolveUrl(url, visitor, signal);
  const endpoint = at(resolved, 'endpoint', 'browseEndpoint') as Record<string, unknown> | undefined;
  const browseId = str(endpoint?.browseId);
  if (!browseId || !/^UC/u.test(browseId)) {
    // resolve_url pode devolver watch/search quando o alvo não é canal
    throw new YtdlError('NOT_FOUND', `O canal não existe: ${input}`);
  }
  return { browseId, homeParams: str(endpoint?.params) };
}

/** Metadados do header (pageHeaderViewModel) + aboutChannelViewModel. */
function channelHeaderFrom(
  page: Record<string, unknown>,
): Pick<ChannelInfo, 'name' | 'handle' | 'subscriberCount' | 'subscriberText' | 'videoCount' | 'videoCountText' | 'avatarUrl' | 'bannerUrl' | 'verified'> {
  const header = (at(page, 'header', 'pageHeaderRenderer', 'pageHeaderViewModel') ??
    collect(page, 'pageHeaderViewModel')[0]) as Record<string, unknown> | undefined;
  const title = str(at(header, 'title', 'dynamicTextViewModel', 'text', 'content')) ?? '';
  const rows = list(at(header, 'metadata', 'contentMetadataViewModel', 'metadataRows'));
  const parts = rows
    .slice(1) // primeira row é o handle em metadataRows? não: handle vem na row 0
    .flatMap(row => list(at(row, 'metadataParts')))
    .map(part => str(at(part, 'text', 'content')))
    .filter((p): p is string => p !== undefined);
  // row 0 = handle; row 1 = "15.2M subscribers | 6.2K videos"
  const firstRow = list(at(rows, 0, 'metadataParts'))
    .map(part => str(at(part, 'text', 'content')))
    .filter((p): p is string => p !== undefined);
  const handle = firstRow.find(p => p.startsWith('@')) ?? '';
  const stats = parts.length > 0 ? parts : firstRow.slice(1);
  const subscriberText = stats.find(p => /subscriber/iu.test(p));
  const videoCountText = stats.find(p => /video/iu.test(p) && !/subscriber/iu.test(p));
  const avatarUrl = str(at(header, 'image', 'decoratedAvatarViewModel', 'avatar', 'avatarViewModel', 'image', 'sources', 0, 'url'))
    ?? str(at(header, 'image', 'contentPreviewImageViewModel', 'image', 'sources', 0, 'url'))
    ?? str(at(header, 'image', 'avatarViewModel', 'image', 'sources', 0, 'url'));
  const bannerUrl = str(at(header, 'banner', 'imageBannerViewModel', 'image', 'sources', 0, 'url'));
  const verified = at(header, 'title', 'dynamicTextViewModel', 'text', 'attachmentRuns') !== undefined
    || /Verified/iu.test(str(at(header, 'title', 'dynamicTextViewModel', 'rendererContext', 'accessibilityContext', 'label')) ?? '');
  return {
    name: title,
    handle: handle || undefined,
    subscriberCount: parseAbbreviated(subscriberText),
    subscriberText,
    videoCount: parseAbbreviated(videoCountText),
    videoCountText,
    avatarUrl,
    bannerUrl,
    verified: verified || undefined,
  };
}

/** Vídeo de canal a partir do lockupViewModel (abas vídeos/lives). */
function channelVideoSummary(lockup: Record<string, unknown>): ChannelVideo | undefined {
  if (at(lockup, 'contentType') !== 'LOCKUP_CONTENT_TYPE_VIDEO') return undefined;
  const id = str(at(lockup, 'contentId'));
  const title = text(at(lockup, 'metadata', 'lockupMetadataViewModel', 'title'));
  if (!id || !title) return undefined;
  const badges = collect(at(lockup, 'contentImage', 'thumbnailViewModel', 'overlays'), 'thumbnailBadgeViewModel')
    .flatMap(b => str(at(b, 'text')) ?? []);
  const length = badges.map(parseClock).find(v => v !== undefined);
  const rows = list(at(lockup, 'metadata', 'lockupMetadataViewModel', 'metadata', 'contentMetadataViewModel', 'metadataRows'));
  const parts = rows
    .flatMap(row => list(at(row, 'metadataParts')))
    .map(part => str(at(part, 'text', 'content')))
    .filter((p): p is string => p !== undefined);
  const isLive = badges.some(b => /LIVE/u.test(b)) || parts.some(p => /watching/iu.test(p));
  // "Streamed 9 hours ago" / "4 days ago" — tempo, não views
  const publishedText = parts.find(p => /ago$/iu.test(p.trim())) ?? parts.find(p => /ago\b/iu.test(p));
  const thumbnails = thumbnailsOf(at(lockup, 'contentImage', 'thumbnailViewModel', 'image', 'sources'));
  return {
    id,
    url: WATCH(id),
    title,
    lengthSeconds: length,
    viewCount: isLive ? undefined : parseAbbreviated(parts.find(p => /view|watch/iu.test(p))),
    publishedText,
    isLive,
    thumbnails,
  };
}

/** Short do canal (shortsLockupViewModel). */
function channelShortSummary(shorts: Record<string, unknown>): ChannelShort | undefined {
  const id = str(at(shorts, 'onTap', 'innertubeCommand', 'reelWatchEndpoint', 'videoId')) ?? undefined;
  const title = str(at(shorts, 'overlayMetadata', 'primaryText', 'content'));
  if (!id || !title) return undefined;
  const thumbnails = thumbnailsOf(at(shorts, 'thumbnail', 'sources'));
  return {
    id,
    url: `https://www.youtube.com/shorts/${id}`,
    title,
    viewCount: parseAbbreviated(str(at(shorts, 'overlayMetadata', 'secondaryText', 'content'))),
    thumbnails,
  };
}

/** Continuation do fim do richGrid (ou fallback: qualquer continuationItemRenderer). */
function gridContinuationToken(page: Record<string, unknown>): string | undefined {
  const grids = collect(page, 'richGridRenderer');
  for (const grid of grids) {
    const items = list(at(grid, 'contents'));
    const last = items[items.length - 1];
    const token = str(at(last, 'continuationItemRenderer', 'continuationEndpoint', 'continuationCommand', 'token'));
    if (token) return token;
  }
  return continuationToken(page);
}

/** Continuation de About (escondida no header, abre o modal "About"). */
function aboutContinuationToken(page: Record<string, unknown>): string | undefined {
  const header = at(page, 'header') as Record<string, unknown> | undefined;
  if (!header) return undefined;
  return collect(header, 'continuationCommand')
    .map(cmd => str(at(cmd, 'token')))
    .find(token => token !== undefined);
}

/**
 * Stalk de canal: metadados completos + abas de conteúdo com paginação.
 *
 * - `tabs`: quais abas listar (`videos`/`shorts`/`live`). Default: as três.
 * - `sort`: ordenação da aba de vídeos (`latest`/`popular`/`oldest`).
 * - `limit`: máximo de itens POR ABA (paginação automática).
 */
export async function getChannel(
  innertube: InnerTube,
  idOrUrl: string,
  options?: {
    tabs?: readonly ChannelTab[];
    sort?: ChannelSort;
    limit?: number;
    signal?: AbortSignal;
    /** Fallback quando o canal não tem a aba pedida (default: ignorar). */
    throwOnMissingTab?: boolean;
  },
): Promise<ChannelInfo> {
  const tabs = options?.tabs && options?.tabs.length > 0
    ? options.tabs
    : (['videos', 'shorts', 'live'] as const);
  const sort = options?.sort ?? 'latest';
  const limit = options?.limit ?? 30;
  const signal = options?.signal;

  const { browseId } = await resolveChannel(innertube, idOrUrl, signal);
  const visitor = await innertube.visitorData(signal);
  let page = await innertube.browseChannel({ browseId, params: CHANNEL_TAB_PARAMS.videos }, visitor, signal);

  // canal inexistente/privado → sem header, sem tabs
  const tabsOnPage = collect(page, 'tabRenderer').map(t => str(at(t, 'title')) ?? '');
  if (tabsOnPage.length === 0 && !at(page, 'header') && !at(page, 'metadata')) {
    throw new YtdlError('NOT_FOUND', `O canal ${idOrUrl} não existe ou está indisponível`);
  }

  const header = channelHeaderFrom(page);
  const cmeta = at(page, 'metadata', 'channelMetadataRenderer') as Record<string, unknown> | undefined;

  // About (país, data de criação, views totais, links) — modal via continuation
  let about: Partial<ChannelInfo> = {};
  try {
    const aboutToken = aboutContinuationToken(page);
    if (aboutToken) {
      const aboutPage = await innertube.browseChannel({ continuation: aboutToken }, visitor, signal);
      const avm = collect(aboutPage, 'aboutChannelViewModel')[0] as Record<string, unknown> | undefined;
      if (avm) {
        about = {
          description: str(at(avm, 'description')),
          joinedDateText: str(at(avm, 'joinedDateText', 'content')),
          viewCountText: str(at(avm, 'viewCountText')),
          country: str(at(avm, 'country')),
          links: list(at(avm, 'links')).flatMap(link => {
            const viewModel = at(link, 'channelExternalLinkViewModel') as Record<string, unknown> | undefined;
            const title = str(at(viewModel, 'title', 'content'));
            const url = str(at(viewModel, 'link', 'content'));
            return title && url ? [{ title, url }] : [];
          }),
        };
      }
    }
  } catch { /* About é opcional */ }

  // ordenação: chip Popular/Oldest é uma continuation (showReloadUi) — pegamos
  // o token do chip pedido e navegamos direto para ele
  let videosPage = page;
  if (sort !== 'latest') {
    const chips = collect(page, 'chipViewModel');
    const chip = chips[SORT_CHIP_INDEX[sort]];
    const chipToken = str(at(chip, 'tapCommand', 'innertubeCommand', 'continuationCommand', 'token'));
    if (chipToken) {
      videosPage = await innertube.browseChannel({ continuation: chipToken }, visitor, signal);
    }
  }

  const videos: ChannelVideo[] = [];
  const shorts: ChannelShort[] = [];
  const lives: ChannelVideo[] = [];
  const seen = new Set<string>();

  // --- aba vídeos ---
  const fetchTab = async (
    tab: ChannelTab,
    sink: ChannelVideo[] | ChannelShort[],
    parse: (item: Record<string, unknown>) => (ChannelVideo | ChannelShort) | undefined,
    firstPage: Record<string, unknown>,
  ): Promise<void> => {
    let current = firstPage;
    for (let pages = 1; ; pages++) {
      const items: (ChannelVideo | ChannelShort)[] = [];
      for (const lockup of collect(current, 'lockupViewModel')) {
        const summary = parse(lockup as Record<string, unknown>);
        if (summary) items.push(summary);
      }
      if (tab === 'shorts') {
        for (const s of collect(current, 'shortsLockupViewModel')) {
          const summary = parse(s as Record<string, unknown>);
          if (summary) items.push(summary);
        }
      }
      for (const item of items) {
        if (!seen.has(item.id)) {
          seen.add(item.id);
          sink.push(item as never);
        }
      }
      const token = gridContinuationToken(current);
      if (sink.length >= limit || !token || pages >= MAX_PAGES) break;
      current = await innertube.browseChannel({ continuation: token }, visitor, signal);
    }
  };

  if (tabs.includes('videos')) await fetchTab('videos', videos, channelVideoSummary, videosPage);
  if (tabs.includes('shorts')) {
    // aba shorts ausente → sem shortsLockup, apenas vazio
    const shortsPage = await innertube.browseChannel({ browseId, params: CHANNEL_TAB_PARAMS.shorts }, visitor, signal);
    await fetchTab('shorts', shorts, channelShortSummary, shortsPage);
  }
  if (tabs.includes('live')) {
    const livePage = await innertube.browseChannel({ browseId, params: CHANNEL_TAB_PARAMS.live }, visitor, signal);
    await fetchTab('live', lives, channelVideoSummary, livePage);
  }

  return {
    id: browseId,
    url: str(cmeta?.channelUrl) ?? `https://www.youtube.com/channel/${browseId}`,
    handle: header.handle ?? str(cmeta?.vanityChannelUrl)?.split('/').pop(),
    name: header.name || str(cmeta?.title) || '',
    description: about.description ?? str(cmeta?.description),
    avatarUrl: header.avatarUrl ?? str(at(cmeta, 'avatar', 'thumbnails', 0, 'url')),
    bannerUrl: header.bannerUrl,
    subscriberCount: header.subscriberCount,
    subscriberText: header.subscriberText,
    videoCount: header.videoCount,
    videoCountText: header.videoCountText,
    viewCountText: about.viewCountText,
    joinedDateText: about.joinedDateText,
    country: about.country,
    verified: header.verified,
    links: about.links ?? [],
    availableTabs: tabsOnPage,
    videos: videos.slice(0, limit),
    shorts: shorts.slice(0, limit),
    lives: lives.slice(0, limit),
  };
}

/** Valida vídeo em bulk: extrai IDs de uma lista de URLs. */
export function extractVideoIds(inputs: readonly string[]): string[] {
  return inputs.map(extractVideoID);
}
