/**
 * download.ts — download do googlevideo:
 *   - sequencial (chunks ranged, estilo ytdl-core);
 *   - PARALELO (N conexões em partes ordenadas — mais rápido que o stream
 *     único do yt-dlp, que não paraleliza um mesmo formato);
 *   - retry automático em 403/429 com refresh da URL (refaz o getInfo).
 */
import { PassThrough, type Readable } from 'node:stream';
import { chooseFormat } from './formats.js';
import type { ProgressEvent, VideoFormat, VideoInfo, ChooseFormatOptions } from './types.js';

export interface DownloadOptions extends ChooseFormatOptions {
  /** Tamanho do chunk ranged em bytes (download sequencial; default 10 MiB). */
  dlChunkSize?: number;
  /** Conexões paralelas (default 1 = sequencial; >1 ativa o modo paralelo). */
  parallel?: number;
  /** HighWaterMark do stream de saída. */
  highWaterMark?: number;
  /** Callback de progresso. */
  onProgress?: (event: ProgressEvent) => void;
  /** Range de bytes. */
  range?: { start?: number; end?: number };
  /** Retentativas por erro transitório (default 3). */
  retries?: number;
}

const DEFAULT_CHUNK = 1024 * 1024 * 10;
const UA_TV =
  'Mozilla/5.0 (SMART-TV; Linux; Tizen 2.4.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/2.4.0 TV Safari/538.1';

export interface UrlRefresher {
  /** Devolve uma URL fresca (refaz o player) — usada no retry de 403. */
  (): Promise<string>;
}

interface Part {
  index: number;
  start: number;
  end: number;
  bytes?: Buffer;
  error?: Error;
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** Uma requisição ranged; resolve com os bytes do range pedido. */
async function fetchRange(
  fetchFn: typeof fetch,
  url: string,
  start: number,
  end: number,
  signal?: AbortSignal,
): Promise<Buffer> {
  const res = await fetchFn(url, {
    headers: { 'User-Agent': UA_TV, Range: `bytes=${start}-${end}` },
    signal,
  });
  if (res.status >= 400) {
    res.body?.cancel().catch(() => {});
    const error = new Error(`HTTP ${res.status}`) as Error & { status?: number };
    error.status = res.status;
    throw error;
  }
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Download sequencial em chunks ranged (comportamento clássico).
 * Em caso de 403/429 chama `refreshUrl` e tenta de novo.
 */
export function downloadFormat(
  format: VideoFormat,
  options: DownloadOptions,
  fetchFn: typeof fetch,
  refreshUrl?: UrlRefresher,
): Readable {
  const stream = new PassThrough({ highWaterMark: options.highWaterMark || 1024 * 512 });
  const dlChunkSize = options.dlChunkSize === undefined ? DEFAULT_CHUNK : options.dlChunkSize;
  const retries = options.retries ?? 3;
  const rangeStart = options.range?.start || 0;
  const rangeEnd = options.range?.end;
  const total = format.contentLength
    ? (rangeEnd !== undefined ? rangeEnd + 1 : format.contentLength) - rangeStart
    : undefined;
  let downloaded = 0;

  const fail = (error: Error): void => {
    if (!stream.destroyed) stream.destroy(error);
  };

  const run = async (): Promise<void> => {
    let url = format.url;
    let cursor = rangeStart;
    for (;;) {
      if (stream.destroyed) return;
      let end = cursor + dlChunkSize - 1;
      if (rangeEnd !== undefined && end > rangeEnd) end = rangeEnd;
      if (total !== undefined && end >= rangeStart + total) end = rangeStart + total - 1;

      let attempt = 0;
      for (;;) {
        try {
          // baixa o chunk inteiro (memória por chunk = dlChunkSize)
          const buf = await fetchRange(fetchFn, url, cursor, end);
          downloaded += buf.length;
          options.onProgress?.({ chunkBytes: buf.length, downloaded, total });
          if (!stream.write(buf)) {
            await new Promise<void>(resolve => stream.once('drain', resolve));
          }
          break;
        } catch (cause) {
          const status = (cause as { status?: number }).status;
          attempt++;
          if (attempt > retries || stream.destroyed) {
            fail(new Error(`Download falhou: ${(cause as Error).message}`));
            return;
          }
          if ((status === 403 || status === 429) && refreshUrl) {
            try {
              url = await refreshUrl(); // URL nova (mesmo itag, player novo)
            } catch {
              fail(new Error('Download falhou e o refresh de URL também'));
              return;
            }
          }
          await sleep(500 * attempt);
        }
      }
      cursor = end + 1;
      if (total === undefined || cursor >= rangeStart + total) {
        stream.end();
        return;
      }
    }
  };

  run().catch(fail);
  return stream;
}

/**
 * Download PARALELO com memória constante: divide o arquivo em partes, baixa
 * todas ao mesmo tempo (cada parte vaza para arquivo temporário no disco) e
 * a saída concatena em ordem. O googlevideo limita ~10 MB/s por conexão; com
 * N conexões o teto sobe quase linearmente — sem segurar o arquivo na RAM
 * (o mux roda DOIS desses ao mesmo tempo, então memória O(bytes) mataria o
 * processo em vídeos grandes).
 */
export function downloadFormatParallel(
  format: VideoFormat,
  options: DownloadOptions,
  fetchFn: typeof fetch,
  refreshUrl?: UrlRefresher,
): Readable {
  const stream = new PassThrough({ highWaterMark: options.highWaterMark || 1024 * 1024 });
  const parallel = Math.max(1, Math.min(options.parallel ?? 4, 16));
  const retries = options.retries ?? 3;
  const length = format.contentLength;
  if (!length) {
    // sem contentLength não dá para particionar: cai no sequencial
    return downloadFormat(format, { ...options, parallel: undefined }, fetchFn, refreshUrl);
  }
  const rangeStart = options.range?.start || 0;
  const rangeEnd = options.range?.end !== undefined ? options.range.end : length - 1;
  const span = rangeEnd - rangeStart + 1;
  const partSize = Math.ceil(span / parallel);
  const parts: Part[] = [];
  for (let i = 0; i < parallel; i++) {
    const start = rangeStart + i * partSize;
    if (start > rangeEnd) break;
    const end = Math.min(start + partSize - 1, rangeEnd);
    parts.push({ index: i, start, end });
  }
  let downloaded = 0;
  let url = format.url;

  const fail = (error: Error): void => {
    if (!stream.destroyed) stream.destroy(error);
  };

  // Cada parte é baixada em chunks de 8 MB escritos direto num arquivo temp.
  const downloadPart = async (part: Part, spill: string): Promise<void> => {
    let attempt = 0;
    for (;;) {
      try {
        const res = await fetchFn(url, {
          headers: { 'User-Agent': UA_TV, Range: `bytes=${part.start}-${part.end}` },
        });
        if (res.status >= 400) {
          res.body?.cancel().catch(() => {});
          const error = new Error(`HTTP ${res.status}`) as Error & { status?: number };
          error.status = res.status;
          throw error;
        }
        if (!res.body) throw new Error('resposta sem corpo');
        const { createWriteStream } = await import('node:fs');
        const out = createWriteStream(spill);
        const reader = res.body.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            downloaded += value.byteLength;
            options.onProgress?.({ chunkBytes: value.byteLength, downloaded, total: span });
            if (!out.write(Buffer.from(value))) {
              await new Promise<void>(resolve => out.once('drain', resolve));
            }
          }
          await new Promise<void>((resolve, reject) => {
            out.end((err?: Error | null) => (err ? reject(err) : resolve()));
          });
          part.bytes = Buffer.alloc(0); // marcador: concluída (bytes no disco)
          return;
        } finally {
          reader.cancel().catch(() => {});
        }
      } catch (cause) {
        attempt++;
        if (attempt > retries || stream.destroyed) throw cause;
        const status = (cause as { status?: number }).status;
        if ((status === 403 || status === 429) && refreshUrl) {
          url = await refreshUrl();
        }
        await sleep(500 * attempt);
      }
    }
  };

  const run = async (): Promise<void> => {
    // arquivos de spill por parte (mesmo diretório do destino quando possível)
    const { mkdtempSync, createReadStream, rmSync } = await import('node:fs');
    const os = await import('node:os');
    const pathMod = await import('node:path');
    const dir = mkdtempSync(pathMod.join(os.tmpdir(), 'ytdl-par-'));
    const spills = parts.map(p => pathMod.join(dir, `part-${String(p.index).padStart(4, '0')}.bin`));
    try {
      await Promise.all(parts.map((part, i) => downloadPart(part, spills[i]!)));
      // concatena em ordem com backpressure (memória O(chunk de leitura))
      for (const spill of spills) {
        if (stream.destroyed) return;
        await new Promise<void>((resolve, reject) => {
          const rs = createReadStream(spill, { highWaterMark: 1024 * 1024 });
          rs.on('data', (chunk: string | Buffer) => {
            if (!stream.write(chunk)) {
              rs.pause();
              stream.once('drain', () => rs.resume());
            }
          });
          rs.on('end', resolve);
          rs.on('error', reject);
        });
      }
      stream.end();
    } catch (cause) {
      fail(new Error(`Download paralelo falhou: ${(cause as Error).message}`));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  run().catch(fail);
  return stream;
}

/** Escolhe o formato e baixa (paralelo se `options.parallel > 1`). */
export function downloadFromInfo(
  info: VideoInfo,
  options: DownloadOptions,
  fetchFn: typeof fetch,
  refreshUrl?: UrlRefresher,
): { stream: Readable; format: VideoFormat } {
  const format = chooseFormat(info.formats, options);
  const stream =
    options.parallel && options.parallel > 1 && format.contentLength
      ? downloadFormatParallel(format, options, fetchFn, refreshUrl)
      : downloadFormat(format, options, fetchFn, refreshUrl);
  return { stream, format };
}
