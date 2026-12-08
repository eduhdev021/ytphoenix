/**
 * hls.ts — parser de manifests HLS do YouTube (m3u8): master (qualidades) e
 * media (segmentos de live), com leitura ao vivo estilo yt-dlp.
 */
import { YtdlError } from './errors.js';
import type { InnerTube } from './innertube.js';

export interface HlsVariant {
  url: string;
  bandwidth: number;
  resolution?: string;
  codecs?: string;
  name: string;
}

export interface HlsSegment {
  sequence: number;
  duration: number;
  url: string;
}

/** Baixa e faz parse do master playlist (lista de variantes). */
export async function parseHlsMaster(
  innertube: InnerTube,
  manifestUrl: string,
  userAgent?: string,
  signal?: AbortSignal,
): Promise<HlsVariant[]> {
  const body = await innertube.text(
    manifestUrl,
    userAgent ? { 'User-Agent': userAgent } : {},
    'manifest HLS do YouTube',
    signal,
  );
  const lines = body.split(/\r?\n/u).map(l => l.trim());
  if (lines[0] !== '#EXTM3U') {
    throw new YtdlError('REQUEST_FAILED', 'manifest HLS não é m3u8');
  }
  const variants: HlsVariant[] = [];
  let pending: { bandwidth: number; resolution?: string; codecs?: string; name: string } | undefined;
  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const attrs = line.slice('#EXT-X-STREAM-INF:'.length);
      pending = {
        bandwidth: Number(/BANDWIDTH=(\d+)/.exec(attrs)?.[1] ?? 0),
        resolution: /RESOLUTION=([\dx]+)/.exec(attrs)?.[1],
        codecs: /CODECS="([^"]+)"/.exec(attrs)?.[1],
        name: /NAME="([^"]+)"/.exec(attrs)?.[1] ?? '',
      };
    } else if (line && !line.startsWith('#') && pending) {
      variants.push({ url: new URL(line, manifestUrl).href, ...pending });
      pending = undefined;
    }
  }
  return variants.sort((a, b) => b.bandwidth - a.bandwidth);
}

/** Parse de media playlist (segmentos). */
export function parseMediaPlaylist(text: string, baseUrl: string): {
  targetDuration: number;
  segments: HlsSegment[];
  ended: boolean;
} {
  const lines = text.split(/\r?\n/u).map(l => l.trim());
  if (lines[0] !== '#EXTM3U') {
    throw new YtdlError('REQUEST_FAILED', 'playlist de segmentos não é m3u8');
  }
  let sequence = 0;
  let targetDuration = 5;
  let duration = 0;
  let ended = false;
  const segments: HlsSegment[] = [];
  for (const line of lines) {
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      sequence = Number.parseInt(line.slice(22), 10);
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      targetDuration = Number.parseFloat(line.slice(22));
    } else if (line.startsWith('#EXTINF:')) {
      duration = Number.parseFloat(line.slice(8));
    } else if (line === '#EXT-X-ENDLIST') {
      ended = true;
    } else if (line !== '' && !line.startsWith('#')) {
      segments.push({ sequence: sequence++, duration, url: new URL(line, baseUrl).href });
      duration = 0;
    }
  }
  return { targetDuration, segments, ended };
}

/** De onde começar a ler uma live: mantém `liveBufferMs` de atraso do edge. */
function startSequence(playlist: { segments: HlsSegment[]; ended: boolean }, liveBufferMs: number): number {
  const { segments } = playlist;
  let start = (segments.length > 0 ? segments[segments.length - 1].sequence : -1) + 1;
  if (playlist.ended) return segments[0]?.sequence ?? start;
  let buffered = 0;
  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i];
    if (buffered >= liveBufferMs / 1000) break;
    buffered += segment.duration;
    start = segment.sequence;
  }
  return start;
}

export interface LiveOptions {
  /** Milissegundos de buffer atrás do edge (default 20s). */
  liveBufferMs?: number;
  /** Para de ler após tanto tempo sem segmentos novos (default 60s). */
  idleMs?: number;
  signal?: AbortSignal;
}

/**
 * Lê uma live como stream assíncrono de bytes MPEG-TS: repete o polling da
 * playlist, baixa segmentos novos em ordem e termina em ENDLIST.
 */
export async function* readLive(
  innertube: InnerTube,
  variantUrl: string,
  userAgent?: string,
  options?: LiveOptions,
): AsyncGenerator<Uint8Array> {
  const liveBufferMs = options?.liveBufferMs ?? 20_000;
  const idleMs = options?.idleMs ?? 60_000;
  const headers: Record<string, string> = userAgent ? { 'User-Agent': userAgent } : {};
  let next: number | undefined;
  let freshAt = Date.now();
  let targetDuration = 5;
  poll: for (;;) {
    options?.signal?.throwIfAborted();
    const polledAt = Date.now();
    const body = await innertube.text(variantUrl, headers, 'playlist de live', options?.signal);
    const playlist = parseMediaPlaylist(body, variantUrl);
    targetDuration = playlist.targetDuration;
    next ??= startSequence(playlist, liveBufferMs);
    let fresh = false;
    for (const segment of playlist.segments) {
      if (segment.sequence < next) continue;
      const media = await innertube.text(segment.url, headers, 'segmento de live', options?.signal);
      const bytes = Buffer.from(media, 'binary');
      if (bytes.length > 0) {
        yield bytes;
        next = segment.sequence + 1;
        fresh = true;
        freshAt = Date.now();
      } else {
        continue poll;
      }
    }
    if (playlist.ended || Date.now() - freshAt >= idleMs) return;
    // RFC 8216 6.3.4: recarrega após um target duration (ou metade sem novidade).
    const waitMs = (fresh ? 1000 : 500) * targetDuration;
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, waitMs);
      options?.signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    if (options?.signal?.aborted) return;
    void polledAt;
  }
}
