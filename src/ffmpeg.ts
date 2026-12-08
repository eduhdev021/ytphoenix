/**
 * ffmpeg.ts — pós-processamento com ffmpeg (mux, MP3, clipe, metadados).
 *
 * O yt-dlp entrega isso como sub-processo pesado; aqui é primeiro-cidadão:
 *   - mux: baixa vídeo e áudio SIMULTANEAMENTE (downloads paralelos) e junta
 *     com `-c copy` (sem recodificar, rápido, qualidade intacta);
 *   - mp3/opus/m4a: extrai/converte o áudio;
 *   - clipe: start/duration em qualquer modo;
 *   - metadados (título, autor, data) gravados no arquivo final.
 */
import { spawn } from 'node:child_process';
import { type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { downloadFromInfo } from './download.js';
import { chooseFormat } from './formats.js';
import type { ChooseFormatOptions, DownloadOptions, ProgressEvent, VideoFormat, VideoInfo } from './types.js';

export interface FfmpegResult {
  file: string;
  /** Bytes baixados de vídeo + áudio. */
  downloadedBytes: number;
  /** Tempo total em ms (download + ffmpeg). */
  elapsedMs: number;
}

export interface MuxOptions {
  /** Saída final (.mp4/.mkv/.webm). Default: <título>.mp4 no cwd. */
  output?: string;
  /** Conexões paralelas por download (default 4). */
  parallel?: number;
  /** Filtro de formato de vídeo (default: melhor videoonly <= 1080p). */
  video?: ChooseFormatOptions;
  /** Filtro de formato de áudio (default: melhor áudio). */
  audio?: ChooseFormatOptions;
  /** Clipe: início em segundos. */
  start?: number;
  /** Clipe: duração em segundos. */
  duration?: number;
  /** Metadados gravados no arquivo (default: os do vídeo). */
  metadata?: { title?: string; artist?: string; date?: string };
  /** Progresso (bytes somados dos dois downloads). */
  onProgress?: (event: ProgressEvent & { phase: 'download' | 'ffmpeg' }) => void;
  /** AbortSignal. */
  signal?: AbortSignal;
}

/**
 * Ambiente de execução (Android/Termux muda paths e binários).
 * No Termux o ffmpeg vem do `pkg install ffmpeg` (binário em $PREFIX/bin);
 * o armazenamento compartilhado fica em /storage/emulated/0 (ou ~/storage).
 */
export interface HostEnvironment {
  /** Android/Termux detectado. */
  termux: boolean;
  /** Prefixo do Termux ($PREFIX, default /data/data/com.termux/files/usr). */
  prefix: string;
  /** Diretório de armazenamento compartilhado (Android) ou null. */
  sharedStorage: string | null;
  /** Diretório temporário adequado ao ambiente (undefined usa o do OS). */
  tmpDir: string | undefined;
  /** Caminhos candidatos do binário ffmpeg. */
  ffmpegCandidates: readonly string[];
}

/** Detecta o ambiente (Termux/Android/Linux/macOS/Windows). */
export function detectEnvironment(): HostEnvironment {
  const termux =
    process.platform === 'android' ||
    !!process.env.TERMUX_VERSION ||
    (process.env.PREFIX?.includes('com.termux') ?? false);
  const prefix = process.env.PREFIX ?? '/data/data/com.termux/files/usr';
  const sharedStorage =
    termux
      ? (process.env.HOME && process.env.HOME.startsWith('/data')
          ? `${process.env.HOME}/storage/shared`
          : '/storage/emulated/0')
      : null;
  const ffmpegCandidates = termux
    ? [
        process.env.YTDL_FFMPEG_PATH ?? process.env.YTPHOENIX_FFMPEG_PATH ?? '',
        `${prefix}/bin/ffmpeg`,
        `${prefix}/bin/ffmpeg-static`,
        '/system/bin/ffmpeg',
        'ffmpeg',
      ].filter(Boolean)
    : [process.env.YTDL_FFMPEG_PATH ?? process.env.YTPHOENIX_FFMPEG_PATH ?? '', 'ffmpeg'].filter(Boolean);
  return {
    termux,
    prefix,
    sharedStorage,
    tmpDir: termux ? `${prefix}/tmp` : undefined,
    ffmpegCandidates,
  };
}

/** Diretório temporário adequado ao ambiente (Termux: $PREFIX/tmp). */
async function tmpDir(): Promise<string> {
  const env = detectEnvironment();
  if (env.tmpDir) {
    try {
      const { mkdir } = await import('node:fs/promises');
      await mkdir(env.tmpDir, { recursive: true });
      return env.tmpDir;
    } catch {
      // sem permissão: cai no tmpdir padrão
    }
  }
  return os.tmpdir();
}

/** Resolve o binário do ffmpeg: override de env, candidatos do ambiente (Termux) ou PATH. */
async function ffmpegBin(): Promise<string> {
  const env = detectEnvironment();
  for (const candidate of env.ffmpegCandidates) {
    if (candidate === 'ffmpeg') return candidate; // PATH no final
    try {
      const { access, constants } = await import('node:fs/promises');
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return 'ffmpeg';
}

/** Roda ffmpeg com args; resolve na saída, rejeita com stderr no erro. */
async function runFfmpeg(args: readonly string[], signal?: AbortSignal): Promise<void> {
  const bin = await ffmpegBin();
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', err => reject(new Error(
      `ffmpeg não executou: ${err.message}. ` +
      (detectEnvironment().termux
        ? 'No Termux instale com: pkg install ffmpeg'
        : 'Instale o ffmpeg ou defina YTDL_FFMPEG_PATH.'),
    )));
    child.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg saiu com ${code}: ${stderr.slice(-500)}`));
    });
    signal?.addEventListener('abort', () => child.kill('SIGKILL'), { once: true });
  });
}

/** Baixa um formato para arquivo temporário e devolve o caminho. */
async function downloadToFile(
  stream: Readable,
  file: string,
  onBytes: (bytes: number) => void,
): Promise<void> {
  const { Transform } = await import('node:stream');
  const counter = new Transform({
    transform(chunk: Buffer, _enc, callback) {
      onBytes(chunk.length);
      callback(null, chunk);
    },
  });
  await pipeline(stream, counter, createWriteStream(file));
}

export interface DownloadForMux {
  info: VideoInfo;
  fetch: typeof fetch;
  refreshUrl?: () => Promise<string>;
}

/**
 * Mux vídeo+áudio: os dois formatos são baixados AO MESMO TEMPO (cada um com
 * suas conexões paralelas) e unidos com stream copy. Enquanto o yt-dlp baixa
 * os dois em fila (ou exige --concurrent-fragments), aqui a sobreposição é
 * automática.
 */
export async function muxDownload(
  request: DownloadForMux,
  options: MuxOptions = {},
): Promise<FfmpegResult> {
  const { info, fetch } = request;
  const started = Date.now();
  const parallel = options.parallel ?? 4;

  const videoOptions: ChooseFormatOptions = options.video ?? {
    quality: 'highest',
    filter: 'videoonly',
  };
  const audioOptions: ChooseFormatOptions = options.audio ?? {
    quality: 'highestaudio',
    filter: 'audioonly',
  };
  const videoFormat = chooseFormat(info.formats, videoOptions);
  const audioFormat = chooseFormat(info.formats, audioOptions);
  if (!videoFormat) throw new Error('nenhum formato de vídeo (videoonly) encontrado');
  if (!audioFormat) throw new Error('nenhum formato de áudio encontrado');

  const dir = await tmpDir();
  const id = info.videoDetails.id;
  const videoFile = path.join(dir, `ytdl-${id}-v.${containerOf(videoFormat)}`);
  const audioFile = path.join(dir, `ytdl-${id}-a.${containerOf(audioFormat)}`);
  const output = options.output ?? sanitize(`${info.videoDetails.title}.mp4`);

  let downloaded = 0;
  const total = (videoFormat.contentLength ?? 0) + (audioFormat.contentLength ?? 0);
  const onBytes = (bytes: number): void => {
    downloaded += bytes;
    options.onProgress?.({ chunkBytes: bytes, downloaded, total, phase: 'download' });
  };

  // downloads SOBREPOSTOS (a diferença vs yt-dlp em modo padrão)
  const downloadBoth = async (): Promise<void> => {
    const videoStream = downloadFromInfo(
      info,
      { format: videoFormat, parallel },
      fetch,
      request.refreshUrl,
    ).stream;
    const audioStream = downloadFromInfo(
      info,
      { format: audioFormat, parallel },
      fetch,
      request.refreshUrl,
    ).stream;
    await Promise.all([
      downloadToFile(videoStream, videoFile, onBytes),
      downloadToFile(audioStream, audioFile, onBytes),
    ]);
  };
  await downloadBoth();

  options.onProgress?.({ chunkBytes: 0, downloaded, total, phase: 'ffmpeg' });

  // mux com stream copy (+ clipe se pedido) — sem recodificar
  const args = ['-y'];
  if (options.start !== undefined || options.duration !== undefined) {
    if (options.start !== undefined) args.push('-ss', String(options.start));
    args.push('-i', videoFile, '-i', audioFile);
    if (options.duration !== undefined) args.push('-t', String(options.duration));
  } else {
    args.push('-i', videoFile, '-i', audioFile);
  }
  args.push(
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c', 'copy',
    '-metadata', `title=${options.metadata?.title ?? info.videoDetails.title}`,
    '-metadata', `artist=${options.metadata?.artist ?? info.videoDetails.author.name}`,
  );
  const date = options.metadata?.date ?? info.videoDetails.publishDate;
  if (date) args.push('-metadata', `date=${date}`);
  args.push(output);
  await runFfmpeg(args, options.signal);

  return { file: output, downloadedBytes: downloaded, elapsedMs: Date.now() - started };
}

/** Extrai/converte só o áudio (mp3/m4a/opus/wav/flac). */
export interface AudioOptions {
  output?: string;
  format?: 'mp3' | 'm4a' | 'opus' | 'wav' | 'flac';
  bitrate?: string;
  parallel?: number;
  start?: number;
  duration?: number;
  metadata?: { title?: string; artist?: string; date?: string };
  onProgress?: (event: ProgressEvent & { phase: 'download' | 'ffmpeg' }) => void;
  signal?: AbortSignal;
}

export async function extractAudio(
  request: DownloadForMux,
  options: {
    output?: string;
    format?: 'mp3' | 'm4a' | 'opus' | 'wav' | 'flac';
    bitrate?: string;
    parallel?: number;
    start?: number;
    duration?: number;
    metadata?: { title?: string; artist?: string; date?: string };
    onProgress?: (event: ProgressEvent & { phase: 'download' | 'ffmpeg' }) => void;
    signal?: AbortSignal;
  } = {},
): Promise<FfmpegResult> {
  const { info, fetch } = request;
  const started = Date.now();
  const format = options.format ?? 'mp3';
  const audioFormat = chooseFormat(info.formats, { quality: 'highestaudio', filter: 'audioonly' });
  if (!audioFormat) throw new Error('nenhum formato de áudio encontrado');

  const dir = await tmpDir();
  const id = info.videoDetails.id;
  const audioFile = path.join(dir, `ytdl-${id}-a.${containerOf(audioFormat)}`);
  const output = options.output ?? sanitize(`${info.videoDetails.title}.${format}`);

  let downloaded = 0;
  const stream = downloadFromInfo(
    info,
    { format: audioFormat, parallel: options.parallel ?? 4 },
    fetch,
    request.refreshUrl,
  ).stream;
  await downloadToFile(stream, audioFile, bytes => {
    downloaded += bytes;
    options.onProgress?.({ chunkBytes: bytes, downloaded, total: audioFormat.contentLength, phase: 'download' });
  });
  options.onProgress?.({ chunkBytes: 0, downloaded, total: audioFormat.contentLength, phase: 'ffmpeg' });

  const codec: Record<string, string[]> = {
    mp3: ['-c:a', 'libmp3lame', ...(options.bitrate ? ['-b:a', options.bitrate] : ['-b:a', '192k'])],
    m4a: ['-c:a', 'aac', ...(options.bitrate ? ['-b:a', options.bitrate] : ['-b:a', '192k'])],
    opus: ['-c:a', 'libopus', ...(options.bitrate ? ['-b:a', options.bitrate] : ['-b:a', '128k'])],
    wav: ['-c:a', 'pcm_s16le'],
    flac: ['-c:a', 'flac'],
  };
  const args = ['-y'];
  if (options.start !== undefined) args.push('-ss', String(options.start));
  args.push('-i', audioFile);
  if (options.duration !== undefined) args.push('-t', String(options.duration));
  args.push(
    ...codec[format],
    '-metadata', `title=${options.metadata?.title ?? info.videoDetails.title}`,
    '-metadata', `artist=${options.metadata?.artist ?? info.videoDetails.author.name}`,
    output,
  );
  await runFfmpeg(args, options.signal);
  return { file: output, downloadedBytes: downloaded, elapsedMs: Date.now() - started };
}

/** Container pela mimeType do formato. */
function containerOf(format: VideoFormat): string {
  const mime = format.mimeType ?? '';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('mp4')) return 'm4a';
  return 'bin';
}

/** Nome de arquivo seguro. */
function sanitize(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '').trim().slice(0, 180) || 'video';
}

/** Verifica se o ffmpeg está disponível (para o doctor; sensível a Termux). */
export async function ffmpegAvailable(): Promise<{ ok: boolean; version?: string; path?: string }> {
  try {
    const bin = await ffmpegBin();
    const child = spawn(bin, ['-version']);
    let out = '';
    child.stdout.on('data', (c: Buffer) => { out += c.toString(); });
    return await new Promise(resolve => {
      child.on('error', () => resolve({ ok: false }));
      child.on('close', code => resolve({
        ok: code === 0,
        version: /^ffmpeg version (\S+)/.exec(out)?.[1],
        path: bin,
      }));
    });
  } catch {
    return { ok: false };
  }
}

/** Vídeo com clipe: baixa o formato progressivo melhor e recorta sem recodificar. */
export interface ClipOptions {
  output?: string;
  start?: number;
  duration?: number;
  parallel?: number;
  onProgress?: (event: ProgressEvent & { phase: 'download' | 'ffmpeg' }) => void;
  signal?: AbortSignal;
}

export async function clipDownload(
  request: DownloadForMux,
  options: ClipOptions = {},
): Promise<FfmpegResult> {
  const { info, fetch } = request;
  const started = Date.now();
  // Formato progressivo (vídeo+áudio num arquivo só) é o mais eficiente para
  // clipe: um download, corte com stream copy. Qualidade limitada a 720p pelo
  // YouTube, suficiente para recortes.
  const format = chooseFormat(info.formats, { quality: 'highest', filter: 'videoandaudio' })
    ?? chooseFormat(info.formats, { quality: 'highest' });
  if (!format) throw new Error('nenhum formato encontrado');
  const file = path.join(await tmpDir(), `ytdl-${info.videoDetails.id}-full.${containerOf(format)}`);
  const output = options.output ?? sanitize(`${info.videoDetails.title}-clip.mp4`);

  let downloaded = 0;
  const stream = downloadFromInfo(info, { format, parallel: options.parallel ?? 4 }, fetch, request.refreshUrl).stream;
  await downloadToFile(stream, file, bytes => {
    downloaded += bytes;
    options.onProgress?.({ chunkBytes: bytes, downloaded, total: format.contentLength, phase: 'download' });
  });
  options.onProgress?.({ chunkBytes: 0, downloaded, total: format.contentLength, phase: 'ffmpeg' });

  const args = ['-y'];
  if (options.start !== undefined) args.push('-ss', String(options.start));
  args.push('-i', file);
  if (options.duration !== undefined) args.push('-t', String(options.duration));
  args.push('-c', 'copy', output);
  await runFfmpeg(args, options.signal);
  // remove o arquivo temporário integral (o clipe já está recortado)
  const { rm } = await import('node:fs/promises');
  await rm(file, { force: true }).catch(() => {});
  return { file: output, downloadedBytes: downloaded, elapsedMs: Date.now() - started };
}

export type { DownloadOptions };
