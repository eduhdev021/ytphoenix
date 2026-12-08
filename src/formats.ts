/**
 * formats.ts — parsing e seleção de formatos (API compatível com o ytdl-core original).
 */
import type { ChooseFormatOptions, Quality, VideoFormat } from './types.js';
import { at, num, str } from './util.js';

interface RawFormat {
  itag?: number;
  url?: string;
  signatureCipher?: string;
  cipher?: string;
  mimeType?: string;
  qualityLabel?: string;
  quality?: string;
  audioQuality?: string;
  bitrate?: number;
  averageBitrate?: number;
  contentLength?: number | string;
  width?: number;
  height?: number;
  fps?: number;
  approximateDurationMs?: number | string;
  lastModified?: string;
}

function parseMime(mimeType: string): { codec: string; container: string } {
  const [type, codecs = ''] = mimeType.split(';');
  const codecMatch = /codecs="?([^"]+)"?/.exec(codecs);
  return {
    container: (type || '').split('/')[1] || '',
    codec: codecMatch?.[1] ?? '',
  };
}

function parseCipher(signatureCipher: string): { url?: string; s?: string; sp?: string } {
  const params = new URLSearchParams(signatureCipher);
  return {
    url: params.get('url') ?? undefined,
    s: params.get('s') ?? undefined,
    sp: params.get('sp') ?? undefined,
  };
}

/**
 * Converte os formatos cru da resposta do player em `VideoFormat`, decifrando
 * `signatureCipher` e aplicando o transform do parâmetro `n`.
 */
export function parseFormats(
  player: Record<string, unknown>,
  client: string,
  solve: (raw: RawFormat) => string,
): VideoFormat[] {
  const streaming = at(player, 'streamingData');
  const raw = [
    ...((at(streaming, 'formats') as unknown[] | undefined) ?? []),
    ...((at(streaming, 'adaptiveFormats') as unknown[] | undefined) ?? []),
  ].filter((f): f is Record<string, unknown> => typeof f === 'object' && f !== null);

  const out: VideoFormat[] = [];
  for (const f of raw) {
    const rawFmt = f as unknown as RawFormat;
    const mimeType = rawFmt.mimeType ?? '';
    const { codec, container } = parseMime(mimeType);
    const hasVideo = mimeType.startsWith('video/');
    const audioCodecMatch = /codecs="?([^",]+)"?/.exec(mimeType.split(',')[1] ?? mimeType);
    const hasAudio = mimeType.includes('audio/') || (!mimeType.startsWith('video/') && !!audioCodecMatch && mimeType.includes('mp4'));
    let url: string | undefined;
    // solve() (decipherUrl) decifra signatureCipher E aplica o transform do
    // parâmetro n — obrigatório em ambos os casos (sem ele: HTTP 403).
    url = solve(rawFmt as RawFormat);
    if (!url) continue;
    out.push({
      itag: rawFmt.itag ?? 0,
      url,
      mimeType,
      qualityLabel: rawFmt.qualityLabel,
      quality: rawFmt.quality,
      audioQuality: rawFmt.audioQuality,
      bitrate: rawFmt.bitrate,
      audioBitrate: undefined,
      contentLength: num(rawFmt.contentLength),
      width: rawFmt.width,
      height: rawFmt.height,
      fps: rawFmt.fps,
      codec,
      container,
      hasVideo,
      hasAudio,
      hasText: mimeType.includes('text/'),
      isLive: false,
      isHLS: false,
      isDashMPD: false,
      client,
      approximateDurationMs: num(rawFmt.approximateDurationMs),
      lastModified: rawFmt.lastModified,
    });
  }
  return out;
}

/** Aplica decifração + n-transform a uma URL de formato (recebe solve callbacks opcionais). */
export function decipherUrl(
  raw: { url?: string; signatureCipher?: string; cipher?: string },
  player: { decipher?: ((s: string) => string) | null; transformN?: ((n: string) => string) | null },
): string | undefined {
  const source = raw.signatureCipher ?? raw.cipher;
  let url: URL;
  let sigParam = 'signature';
  if (source) {
    const params = new URLSearchParams(source);
    const rawUrl = params.get('url');
    const s = params.get('s');
    const sp = params.get('sp');
    if (!rawUrl) return undefined;
    url = new URL(decodeURIComponent(rawUrl));
    if (!s) return url.toString();
    // Solver indisponível (player mudou) e URL cifrada: sem decipher não há URL
    // utilizável — devolve undefined para o cliente cair para o próximo formato.
    if (!player.decipher) return undefined;
    sigParam = sp || 'signature';
    url.searchParams.set(sigParam, player.decipher(decodeURIComponent(s)));
  } else if (raw.url) {
    url = new URL(raw.url);
  } else {
    return undefined;
  }
  const n = url.searchParams.get('n');
  // Sem transformN a URL crua ainda funciona no cliente tv hoje (camada 0);
  // o retry de 403 do download cobre a expiração.
  if (n && player.transformN) url.searchParams.set('n', player.transformN(n));
  return url.toString();
}

/** Ranking de qualidade (espelha o ytdl-core original). */
function compareFormats(a: VideoFormat, b: VideoFormat): number {
  const quality = (f: VideoFormat): number =>
    f.qualityLabel ? parseInt(f.qualityLabel, 10) || 0 : f.height || 0;
  const audio = (f: VideoFormat): number => f.audioBitrate ?? f.bitrate ?? 0;
  const videoOnly = (f: VideoFormat): number => (f.hasVideo && !f.hasAudio ? 1 : 0);
  const both = (f: VideoFormat): number => (f.hasVideo && f.hasAudio ? 1 : 0);
  return (
    quality(b) - quality(a) ||
    audio(b) - audio(a) ||
    both(b) - both(a) ||
    videoOnly(b) - videoOnly(a)
  );
}

/** Escolhe um formato (API `ytdl.chooseFormat` compatível). */
export function chooseFormat(formats: VideoFormat[], options?: ChooseFormatOptions): VideoFormat {
  if (options?.format) return options.format;
  const filtered = applyFilter(formats, options?.filter);
  if (filtered.length === 0) throw new Error('Nenhum formato corresponde ao filtro');
  const quality = options?.quality ?? 'highest';
  if (typeof quality === 'number') {
    const byItag = filtered.filter(f => f.itag === quality);
    if (byItag.length === 0) throw new Error(`Nenhum formato com itag ${quality}`);
    return byItag[0];
  }
  if (Array.isArray(quality)) {
    for (const itag of quality) {
      const f = filtered.find(x => x.itag === itag);
      if (f) return f;
    }
    throw new Error(`Nenhum formato com itags ${quality.join('/')}`);
  }
  switch (quality as string) {
    case 'highest':
      return [...filtered].sort(compareFormats)[0];
    case 'lowest': {
      const sorted = [...filtered].sort(compareFormats);
      return sorted[sorted.length - 1];
    }
    case 'highestaudio': {
      const audio = filtered.filter(f => f.hasAudio);
      if (!audio.length) throw new Error('Nenhum formato com áudio');
      return [...audio].sort((a, b) => (b.audioBitrate ?? b.bitrate ?? 0) - (a.audioBitrate ?? a.bitrate ?? 0))[0];
    }
    case 'lowestaudio': {
      const audio = filtered.filter(f => f.hasAudio);
      if (!audio.length) throw new Error('Nenhum formato com áudio');
      return [...audio].sort((a, b) => (a.audioBitrate ?? a.bitrate ?? 0) - (b.audioBitrate ?? b.bitrate ?? 0))[0];
    }
    case 'highestvideo': {
      const video = filtered.filter(f => f.hasVideo);
      if (!video.length) throw new Error('Nenhum formato com vídeo');
      return [...video].sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
    }
    case 'lowestvideo': {
      const video = filtered.filter(f => f.hasVideo);
      if (!video.length) throw new Error('Nenhum formato com vídeo');
      return [...video].sort((a, b) => (a.height ?? 0) - (b.height ?? 0))[0];
    }
    default:
      throw new Error(`Qualidade desconhecida: ${String(quality)}`);
  }
}

/** Aplica filtro por nome ou predicado. */
export function applyFilter(
  formats: VideoFormat[],
  filter?: ChooseFormatOptions['filter'],
): VideoFormat[] {
  if (!filter) return formats;
  if (typeof filter === 'function') return formats.filter(filter);  switch (filter) {
    case 'video':
      return formats.filter(f => f.hasVideo);
    case 'videoonly':
      return formats.filter(f => f.hasVideo && !f.hasAudio);
    case 'audio':
      return formats.filter(f => f.hasAudio);
    case 'audioonly':
      return formats.filter(f => f.hasAudio && !f.hasVideo);
    case 'videoandaudio':
    case undefined:
      return formats;
    default:
      throw new Error(`Filtro desconhecido: ${filter}`);
  }
}

/** `ytdl.filterFormats` compatível. */
export function filterFormats(formats: VideoFormat[], filter?: ChooseFormatOptions['filter']): VideoFormat[] {
  return applyFilter(formats, filter);
}

/** Classifica a resposta de playability em erro legível. */
export function playabilityError(player: Record<string, unknown>): Error | undefined {
  const status = at(player, 'playabilityStatus') as Record<string, unknown> | undefined;
  const value = str(status?.status);
  if (!value || value === 'OK') return undefined;
  const reason =
    str(status?.reason) ??
    (Array.isArray(status?.messages) ? str((status?.messages as unknown[])[0]) : undefined) ??
    `status ${value}`;
  if (value === 'LOGIN_REQUIRED' || /not a bot/iu.test(reason)) {
    return new Error(
      'O YouTube pediu login ("Sign in to confirm you\'re not a bot"). Forneça um cookie de sessão logada via opção `cookie`/YTDL_COOKIE_FILE.',
    );
  }
  if (/confirm your age|age-restricted/iu.test(reason) || value === 'AGE_CHECK_REQUIRED' || value === 'AGE_VERIFICATION_REQUIRED') {
    return new Error(`Vídeo com restrição de idade: ${reason}`);
  }
  if (value === 'LIVE_STREAM_OFFLINE') return new Error(`Live ainda não começou: ${reason}`);
  return new Error(`Vídeo não reproduzível (${value}): ${reason}`);
}

export type { Quality };
