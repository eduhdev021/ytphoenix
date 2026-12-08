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

/** "1,2 mi visualizações" / "1.234 views" -> número. */
function parseAbbreviated(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const m = /([\d.,]+)\s*(mil|m|mi|k|b|bilh|million|billion)?/iu.exec(value.replace(/\u00a0/g, ' '));
  if (!m) return undefined;
  const base = Number(m[1].replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(base)) return undefined;
  const suffix = m[2]?.toLowerCase();
  const mult = suffix === 'k' || suffix === 'mil' ? 1e3
    : suffix === 'm' || suffix === 'mi' || suffix === 'million' ? 1e6
    : suffix === 'b' || suffix === 'bilh' || suffix === 'billion' ? 1e9
    : 1;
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

/** Valida vídeo em bulk: extrai IDs de uma lista de URLs. */
export function extractVideoIds(inputs: readonly string[]): string[] {
  return inputs.map(extractVideoID);
}
