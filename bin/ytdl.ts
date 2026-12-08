#!/usr/bin/env node
/**
 * ytphoenix — CLI do ytphoenix (zero dependências, só Node >= 20).
 *
 * Comandos:
 *   ytphoenix download <url> [-o arquivo] [-q qualidade] [-f filtro] [-p N] [-a]
 *   ytphoenix info <url>
 *   ytphoenix formats <url>
 *   ytphoenix search <query> [-n limite]
 *   ytdl playlist <url-ou-id> [-n limite]
 *   ytphoenix channel <@handle | UC... | URL> [-n limite] [--tab videos|shorts|live] [--sort latest|popular|oldest] [--json]
 *   ytphoenix subs <url> [-l lang] [--srt] [-o arquivo]
 *   ytphoenix live <url> [-o arquivo] [--variants]
 *   ytdl help
 *
 * Cookies: YTDL_COOKIE_FILE / YTDL_COOKIE (necessário em IP de datacenter).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import ytdl, {
  CaptionFormat,
  Ytdl,
  YtdlError,
  getCaptions,
  getCaptionsSrt,
  getChannelFn,
  getLiveVariants,
  getPlaylistFn,
  getInfo,
  search,
  type ChannelTab,
  type VideoFormat,
  type VideoInfo,
} from '../src/index.js';

interface Args {
  command: string;
  target: string;
  flags: Map<string, string | boolean>;
}

function parseArgs(argv: readonly string[]): Args {
  const [command, ...rest] = argv;
  const flags = new Map<string, string | boolean>();
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg.startsWith('--') || (arg.startsWith('-') && arg.length === 2)) {
      const key = arg.replace(/^-+/, '');
      const next = rest[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        flags.set(key, next);
        i++;
      } else {
        flags.set(key, true);
      }
    } else {
      positional.push(arg);
    }
  }
  return { command: command ?? 'help', target: positional[0] ?? '', flags };
}

const flag = (args: Args, name: string, fallback?: string): string | undefined => {
  const value = args.flags.get(name);
  if (value === undefined) return fallback;
  return value === true ? fallback : String(value);
};

const boolFlag = (args: Args, name: string): boolean => args.flags.get(name) === true;

function humanBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return '?';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function progressBar(done: number, total: number | undefined, startedAt: number): string {
  const elapsed = (Date.now() - startedAt) / 1000;
  const speed = done / Math.max(elapsed, 0.001);
  const percent = total ? Math.min(100, (done / total) * 100) : 0;
  const width = 30;
  const filled = total ? Math.round((percent / 100) * width) : Math.min(width, Math.round((done / (50 * 1024 * 1024)) * width));
  const bar = '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
  const totalText = total ? `/${humanBytes(total)}` : '';
  return `${bar} ${percent.toFixed(1).padStart(5)}% ${humanBytes(done)}${totalText} a ${humanBytes(speed)}/s`;
}

function die(message: string): never {
  console.error(`erro: ${message}`);
  process.exit(1);
}

async function cmdDownload(args: Args): Promise<void> {
  if (!args.target) die('falta a URL. Uso: ytphoenix download <url> [-o arquivo] [-q qualidade] [-f filtro] [-p conexões] [-m | --mp3 | --clip ss,dur] [--client tv]');
  const parallel = Number(flag(args, 'p') ?? '1');
  const parallelCount = Number.isFinite(parallel) ? parallel : 1;
  const client = flag(args, 'client');
  const started = Date.now();
  const progress = (event: { chunkBytes: number; downloaded: number; total: number | undefined; phase?: string }): void => {
    if (event.phase === 'ffmpeg') {
      process.stdout.write(`\r${' '.repeat(60)}\rjuntando com ffmpeg (stream copy)...\n`);
      return;
    }
    process.stdout.write(`\r${progressBar(event.downloaded, event.total, started)}   `);
  };

  // --- modos ffmpeg ---
  const ytdlInstance = new Ytdl(client ? { client } : {});
  if (boolFlag(args, 'm')) {
    // mux: vídeo+áudio com downloads sobrepostos
    const out = flag(args, 'o') ?? 'video.mp4';
    process.stdout.write(`mux vídeo+áudio -> ${out} (${parallelCount} conexões por formato, downloads sobrepostos)\n`);
    const result = await ytdlInstance.mux(args.target, { output: out, parallel: parallelCount, onProgress: progress });
    const size = fs.statSync(result.file).size;
    process.stdout.write(`\npronto: ${result.file} (${humanBytes(size)}) em ${(result.elapsedMs / 1000).toFixed(1)}s (${humanBytes(result.downloadedBytes)} baixados)\n`);
    return;
  }
  const mp3Format = flag(args, 'mp3') ?? (boolFlag(args, 'mp3') ? 'mp3' : undefined);
  if (mp3Format) {
    const out = flag(args, 'o') ?? `audio.${mp3Format}`;
    process.stdout.write(`extraindo áudio -> ${out}\n`);
    const result = await ytdlInstance.audio(args.target, {
      output: out,
      format: mp3Format as 'mp3' | 'm4a' | 'opus' | 'wav' | 'flac',
      parallel: parallelCount,
      onProgress: progress,
    });
    const size = fs.statSync(result.file).size;
    process.stdout.write(`\npronto: ${result.file} (${humanBytes(size)}) em ${(result.elapsedMs / 1000).toFixed(1)}s\n`);
    return;
  }
  const clipSpec = flag(args, 'clip');
  if (clipSpec) {
    const [startStr, durStr] = clipSpec.split(',');
    const out = flag(args, 'o') ?? 'clipe.mp4';
    process.stdout.write(`recortando clipe -> ${out}\n`);
    const result = await ytdlInstance.clip(args.target, {
      output: out,
      start: startStr !== undefined && startStr !== '' ? Number(startStr) : undefined,
      duration: durStr !== undefined && durStr !== '' ? Number(durStr) : undefined,
      parallel: parallelCount,
      onProgress: progress,
    });
    const size = fs.statSync(result.file).size;
    process.stdout.write(`\npronto: ${result.file} (${humanBytes(size)}) em ${(result.elapsedMs / 1000).toFixed(1)}s\n`);
    return;
  }

  // --- download direto (sem ffmpeg) ---
  const out = flag(args, 'o') ?? 'video.mp4';
  const qualityRaw = flag(args, 'q') ?? 'highest';
  const quality: 'highest' | 'lowest' | 'highestaudio' | 'highestvideo' | number =
    /^\d+$/.test(qualityRaw) ? Number(qualityRaw)
    : (qualityRaw as 'highest' | 'lowest' | 'highestaudio' | 'highestvideo');
  const filter = flag(args, 'f');
  const audioOnly = boolFlag(args, 'a');

  const options = {
    quality,
    ...(filter ? { filter } : {}),
    ...(audioOnly ? { filter: 'audioonly' as const, quality: 'highestaudio' as const } : {}),
    parallel: parallelCount,
    onProgress: (event: { chunkBytes: number; downloaded: number; total: number | undefined }) => {
      progress(event);
    },
  };
  process.stdout.write(`baixando ${args.target} -> ${out} (${parallelCount > 1 ? `${parallelCount} conexões` : 'sequencial'})\n`);
  const stream = ytdl(args.target, options);
  stream.on('info', (info: VideoInfo, format: VideoFormat) => {
    process.stdout.write(
      `\nformato: itag=${format.itag} ${format.qualityLabel ?? format.audioQuality ?? ''} ${format.mimeType}` +
      `${format.contentLength ? ` (${humanBytes(format.contentLength)})` : ''}\n\n`,
    );
  });
  try {
    await pipeline(stream, fs.createWriteStream(out));
    const size = fs.statSync(out).size;
    process.stdout.write(`\n\npronto: ${out} (${humanBytes(size)}) em ${((Date.now() - started) / 1000).toFixed(1)}s\n`);
  } catch (error) {
    process.stdout.write('\n\n');
    die((error as Error).message);
  }
}

async function cmdDoctor(): Promise<void> {
  console.log('ytphoenix doctor — diagnóstico das camadas de adaptação\n');
  const ytdlInstance = new Ytdl();
  try {
    const diag = await ytdlInstance.doctor();
    console.log(`player:        ${diag.player.playerId} (ST ${diag.player.signatureTimestamp})`);
    console.log(`n-transform:   ${diag.player.layers.n}` +
      (diag.player.layers.urlClass ? ` (classe ${diag.player.layers.urlClass}.${diag.player.layers.urlMethod})` : '') +
      ` — ${diag.player.nTransformWorks === true ? 'FUNCIONA' : diag.player.nTransformWorks === false ? 'QUEBRADO' : 'n/d'}`);
    console.log(`sig-decipher:  ${diag.player.layers.sig} — ${diag.player.decipherWorks === true ? 'FUNCIONA' : diag.player.decipherWorks === false ? 'QUEBRADO' : 'n/d'}`);
    console.log(`ffmpeg:        ${diag.ffmpeg.ok ? `ok (${diag.ffmpeg.version ?? '?'} em ${diag.ffmpeg.path})` : 'NÃO ENCONTRADO (defina YTDL_FFMPEG_PATH)'}`);
    console.log(`ambiente:      ${diag.environment.termux ? `Termux/Android (storage: ${diag.environment.sharedStorage ?? 'n/d'})` : 'desktop/servidor'}`);
    console.log(`cliente:       ${diag.client} (fixo — troque com a opção \`client\` ou YTDL_CLIENT)`);
    console.log(`cookie:        ${diag.cookie ? 'presente' : 'AUSENTE (necessário em IP de datacenter)'}`);
    // teste real rápido: getInfo de vídeo público
    try {
      const info = await ytdlInstance.getInfo('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
      const playable = info.formats.filter(f => f.url).length;
      console.log(`end-to-end:    getInfo OK — ${info.formats.length} formatos, ${playable} com URL (cliente ${info.client})`);
    } catch (e) {
      console.log(`end-to-end:    FALHOU: ${(e as Error).message.slice(0, 100)}`);
    }
  } catch (error) {
    die((error as Error).message);
  }
}

async function cmdClients(args: Args): Promise<void> {
  console.log('ytphoenix clients — identidades InnerTube disponíveis\n');
  const chosen = flag(args, 'client') ?? process.env.YTDL_CLIENT ?? 'tv';
  const { CLIENTS } = await import('../src/clients.js');
  console.log('identidade     nameId  clientName             descrição');
  for (const [key, c] of Object.entries(CLIENTS)) {
    const mark = key === chosen ? '←' : ' ';
    const desc: Record<string, string> = {
      tv: 'TV Samsung Tizen — melhor: 41 formatos com URL direta',
      tv_lg: 'TV LG WebOS — rejeitado ao vivo ("page needs to be reloaded")',
      web_creator: 'YouTube Studio — 32 formatos com URL direta (exige cookie)',
      web_embedded: 'player embutido — reserva',
      mweb: 'mobile web — 41 formatos cifrados (decipher legado)',
      web: 'web puro — só metadados (playback SABR-only)',
    };
    console.log(`${mark} ${key.padEnd(13)} ${String(c.nameId).padEnd(7)} ${c.name.padEnd(22)} ${desc[key] ?? ''}`);
  }
  console.log(`\ncliente em uso: ${chosen} (opção \`client\`, flag --client ou env YTDL_CLIENT)`);
  console.log('\n-- teste ao vivo do cliente escolhido --');
  try {
    const ytdlInstance = new Ytdl({ client: chosen });
    const info = await ytdlInstance.getInfo('https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    const withUrl = info.formats.filter(f => f.url).length;
    console.log(`ok: ${info.formats.length} formatos, ${withUrl} com URL`);
  } catch (e) {
    console.log(`falhou: ${(e as Error).message.slice(0, 140)}`);
  }
}

async function cmdInfo(args: Args): Promise<void> {
  if (!args.target) die('falta a URL. Uso: ytphoenix info <url>');
  const info = await getInfo(args.target);
  const d = info.videoDetails;
  console.log(`título: ${d.title}`);
  console.log(`canal: ${d.author.name} (${d.author.id})`);
  console.log(`duração: ${d.lengthSeconds}s | views: ${d.viewCount ?? '?'}`);
  console.log(`publicado: ${d.publishDate ?? '?'} | live: ${d.isLive}`);
  console.log(`descrição: ${(d.description ?? '').slice(0, 200)}...`);
  console.log(`formatos: ${info.formats.length} | legendas: ${info.captionTracks.length} | cliente: ${info.client}`);
  if (info.hlsManifestUrl) console.log(`HLS (live): sim`);
}

async function cmdFormats(args: Args): Promise<void> {
  if (!args.target) die('falta a URL. Uso: ytphoenix formats <url>');
  const info = await getInfo(args.target);
  const rows = info.formats
    .map(f => ({
      itag: f.itag,
      type: f.hasVideo ? (f.hasAudio ? 'vídeo+áudio' : 'vídeo') : 'áudio',
      quality: f.qualityLabel ?? f.audioQuality?.replace('AUDIO_QUALITY_', '') ?? '',
      mime: f.mimeType.split(';')[0],
      size: f.contentLength,
    }))
    .sort((a: { size?: number }, b: { size?: number }) => (b.size ?? 0) - (a.size ?? 0));
  console.log('itag  tipo         qualidade  mime                  tamanho');
  console.log('----  -----------  ---------  --------------------  ----------');
  for (const r of rows) {
    console.log(
      `${String(r.itag).padEnd(5)} ${r.type.padEnd(12)} ${r.quality.padEnd(10)} ${r.mime.padEnd(21)} ${r.size ? humanBytes(r.size) : '?'}`,
    );
  }
}

async function cmdSearch(args: Args): Promise<void> {
  const query = args.target || [...args.flags.entries()].filter(([, v]) => typeof v === 'string').map(([, v]) => v).join(' ');
  if (!query) die('falta a query. Uso: ytphoenix search <termos>');
  const limit = Number(flag(args, 'n') ?? '10');
  const results = await search(query, { limit });
  console.log(`${results.length} resultados para "${query}":\n`);
  results.forEach((video, index) => {
    const length = video.lengthSeconds !== undefined
      ? `${Math.floor(video.lengthSeconds / 60)}:${String(video.lengthSeconds % 60).padStart(2, '0')}`
      : video.isLive ? 'AO VIVO' : '?';
    console.log(`${index + 1}. ${video.title}`);
    console.log(`   ${video.author.name ?? '?'} | ${length}${video.viewCount !== undefined ? ` | ${video.viewCount.toLocaleString('pt-BR')} views` : ''}`);
    console.log(`   ${video.url}\n`);
  });
}

async function cmdPlaylist(args: Args): Promise<void> {
  if (!args.target) die('falta a URL/ID. Uso: ytphoenix playlist <url-ou-id> [-n limite]');
  const limit = Number(flag(args, 'n') ?? '1000');
  const playlist = await getPlaylistFn(args.target, { limit });
  console.log(`playlist: ${playlist.title}`);
  console.log(`canal: ${playlist.author.name ?? '?'} | vídeos: ${playlist.videoCount ?? playlist.videos.length}\n`);
  playlist.videos.forEach((video, index) => {
    const length = video.lengthSeconds !== undefined
      ? `${Math.floor(video.lengthSeconds / 60)}:${String(video.lengthSeconds % 60).padStart(2, '0')}`
      : video.isLive ? 'AO VIVO' : '?';
    console.log(`${String(index + 1).padStart(3)}. [${length}] ${video.title} (${video.id})`);
  });
}

async function cmdSubs(args: Args): Promise<void> {
  if (!args.target) die('falta a URL. Uso: ytphoenix subs <url> [-l lang] [--srt] [-o arquivo]');
  const lang = flag(args, 'l');
  const wantSrt = boolFlag(args, 'srt');
  const out = flag(args, 'o');
  const content = wantSrt
    ? await getCaptionsSrt(args.target, lang ? { lang } : undefined)
    : await getCaptions(args.target, { ...(lang ? { lang } : {}), format: CaptionFormat.Vtt });
  if (out) {
    fs.writeFileSync(out, content);
    console.log(`legendas salvas em ${out} (${content.length} bytes)`);
  } else {
    process.stdout.write(content);
  }
}

async function cmdLive(args: Args): Promise<void> {
  if (!args.target) die('falta a URL. Uso: ytphoenix live <url> [-o arquivo] [--variants]');
  if (boolFlag(args, 'variants')) {
    const variants = await getLiveVariants(args.target);
    console.log('variantes HLS:');
    variants.forEach(v => console.log(`  ${v.name || v.resolution || '?'} | ${v.resolution ?? '?'} | ${humanBytes(v.bandwidth / 8)}/s | ${v.codecs ?? '?'}`));
    return;
  }
  const out = flag(args, 'o') ?? 'live.ts';
  const ytdlInstance = new Ytdl();
  const stream = fs.createWriteStream(out);
  let bytes = 0;
  const started = Date.now();
  process.stdout.write(`gravando live -> ${out} (Ctrl+C para parar)\n`);
  for await (const chunk of await ytdlInstance.readLive(args.target)) {
    stream.write(chunk);
    bytes += chunk.byteLength;
    process.stdout.write(`\r${progressBar(bytes, undefined, started)}   `);
  }
  stream.end();
  process.stdout.write(`\n\nlive encerrada: ${out} (${humanBytes(bytes)})\n`);
}

async function cmdChannel(args: Args): Promise<void> {
  if (!args.target) die('falta o canal. Uso: ytphoenix channel <@handle | UC... | URL> [-n limite] [--tab videos|shorts|live] [--sort latest|popular|oldest] [--json]');
  const limit = Number(flag(args, 'n') ?? '10');
  const tabFlag = flag(args, 'tab');
  const sort = (flag(args, 'sort') ?? 'latest') as 'latest' | 'popular' | 'oldest';
  const tabs: readonly ChannelTab[] = tabFlag
    ? [tabFlag as ChannelTab]
    : ['videos', 'shorts', 'live'];
  if (tabFlag && !['videos', 'shorts', 'live'].includes(tabFlag)) {
    die(`--tab inválida: "${tabFlag}" (use videos, shorts ou live)`);
  }
  if (!['latest', 'popular', 'oldest'].includes(sort)) {
    die(`--sort inválido: "${sort}" (use latest, popular ou oldest)`);
  }
  const channel = await getChannelFn(args.target, { tabs, sort, limit });
  const jsonOut = boolFlag(args, 'json');

  if (jsonOut) {
    console.log(JSON.stringify(channel, null, 2));
    return;
  }

  console.log(`canal: ${channel.name}${channel.verified ? ' ✔' : ''}`);
  if (channel.handle) console.log(`handle: ${channel.handle}`);
  console.log(`id: ${channel.id}`);
  if (channel.subscriberText) console.log(`inscritos: ${channel.subscriberText}`);
  if (channel.videoCountText) console.log(`vídeos: ${channel.videoCountText}`);
  if (channel.viewCountText) console.log(`views totais: ${channel.viewCountText}`);
  if (channel.joinedDateText) console.log(`criado em: ${channel.joinedDateText}`);
  if (channel.country) console.log(`país: ${channel.country}`);
  if (channel.links.length > 0) console.log(`links: ${channel.links.map(l => l.url).join(', ')}`);
  if (channel.availableTabs.length > 0) console.log(`abas: ${channel.availableTabs.join(', ')}`);
  if (channel.description) console.log(`descrição: ${channel.description.slice(0, 160).replace(/\n/g, ' ')}...`);
  console.log(`url: ${channel.url}\n`);

  const fmtLength = (s?: number): string => s !== undefined
    ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
    : '?';

  if (tabs.includes('videos')) {
    console.log(`— vídeos (${channel.videos.length}${sort !== 'latest' ? `, ordenado por ${sort}` : ''}) —`);
    channel.videos.forEach((v, i) => {
      const views = v.viewCount !== undefined ? ` | ${v.viewCount.toLocaleString('pt-BR')} views` : '';
      const pub = v.publishedText ? ` | ${v.publishedText}` : '';
      console.log(`${String(i + 1).padStart(3)}. [${fmtLength(v.lengthSeconds)}] ${v.title}${views}${pub}`);
    });
    console.log();
  }
  if (tabs.includes('shorts')) {
    console.log(`— shorts (${channel.shorts.length}) —`);
    channel.shorts.forEach((s, i) => {
      const views = s.viewCount !== undefined ? ` | ${s.viewCount.toLocaleString('pt-BR')} views` : '';
      console.log(`${String(i + 1).padStart(3)}. ${s.title}${views}`);
      console.log(`     ${s.url}`);
    });
    console.log();
  }
  if (tabs.includes('live')) {
    console.log(`— lives (${channel.lives.length}) —`);
    channel.lives.forEach((v, i) => {
      const status = v.isLive ? 'AO VIVO' : 'encerrada';
      const views = v.viewCount !== undefined ? ` | ${v.viewCount.toLocaleString('pt-BR')} views` : '';
      console.log(`${String(i + 1).padStart(3)}. [${status}] ${v.title}${views}`);
      console.log(`     ${v.url}`);
    });
  }
}

function help(): void {
  console.log(`ytphoenix — YouTube downloader (zero dependências, ESM + CommonJS)

uso: ytphoenix <comando> [argumentos]

comandos:
  download <url>        baixa vídeo/áudio
      -o <arquivo>      saída (default video.mp4)
      -q <qual>         highest | lowest | highestaudio | highestvideo | <itag>
      -f <filtro>       video | videoonly | audio | audioonly | videoandaudio
      -a                só áudio (atalho para highestaudio+audioonly)
      -p <N>            download paralelo com N conexões (default 1)
      -m                mux vídeo+áudio com ffmpeg (downloads sobrepostos)
      --mp3 [fmt]       extrai áudio: mp3 | m4a | opus | wav | flac
      --clip <ini,dur>  recorta clipe sem recodificar (ex: --clip 10,30)
  doctor               diagnóstico: player (camadas auto-adaptativas), cliente,
                       ffmpeg, cookie, ambiente (Termux) e teste end-to-end
  clients              identidades InnerTube disponíveis + teste ao vivo
      --client <nome>  testa este cliente (default tv / YTDL_CLIENT)
  info <url>        metadados do vídeo
  formats <url>     lista de formatos (itags)
  search <query>    busca vídeos (-n limite, default 10)
  playlist <url>    lista vídeos da playlist (-n limite)
  channel <canal>   stalk de canal: metadados + vídeos/shorts/lives
      --tab <aba>   só uma aba: videos | shorts | live
      --sort <ordem>  ordenação da aba vídeos: latest | popular | oldest
      --json        saída em JSON (todos os campos)
      -n <limite>   máximo de itens por aba (default 10)
  subs <url>        legendas (-l lang, --srt, -o arquivo)
  live <url>        grava live em MPEG-TS (-o arquivo, --variants lista qualidades)

cookies (necessário em servidor/datacenter):
  export YTDL_COOKIE_FILE=/caminho/cookies.txt
  export YTDL_COOKIE='NOME=valor; ...'`);
}

try {
  const args = parseArgs(process.argv.slice(2));
  switch (args.command) {
    case 'download': await cmdDownload(args); break;
    case 'info': await cmdInfo(args); break;
    case 'formats': await cmdFormats(args); break;
    case 'search': await cmdSearch(args); break;
    case 'playlist': await cmdPlaylist(args); break;
    case 'channel': await cmdChannel(args); break;
    case 'subs': await cmdSubs(args); break;
    case 'live': await cmdLive(args); break;
    case 'doctor': await cmdDoctor(); break;
    case 'clients': await cmdClients(args); break;
    default: help(); break;
  }
} catch (error) {
  if (YtdlError.is(error)) {
    die(`[${error.code}] ${error.message}`);
  }
  die((error as Error).message);
}
