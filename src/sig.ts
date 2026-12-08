/**
 * sig.ts — resolve os desafios criptográficos do player do YouTube.
 *
 * ARQUITETURA AUTO-ADAPTATIVA (v2.1): o YouTube renomeia ofuscação e funções a
 * cada update do base.js (vimos `Ka/La/jx` virarem dispatchers XOR e `mz/rf`).
 * Em vez de caçar nomes, este solver descobre tudo COMPORTAMENTALMENTE em
 * runtime, em camadas:
 *
 *   Camada 0 — clientes InnerTube (tv) já entregam URLs decifradas hoje;
 *   Camada 1 — n-transform: a classe de URL do player (ex: `g.mz`) é achada
 *              ESTRUTURALMENTE (proto com set/get/clone + 1 método extra) e o
 *              próprio CONSTRUTOR já aplica o transform ao fazer o parse —
 *              `new UrlClass(urlComN).get("n")` devolve o n transformado.
 *              Zero seletores, zero regex sobre o fonte, zero nomes.
 *   Camada 2 — sig-decipher clássico (Ka/La/Ma) como fallback para o caso de
 *              o YouTube voltar a cifrar URLs para algum cliente: extraído do
 *              fonte por regex com âncoras semânticas; se falhar, registra no
 *              diagnóstico e segue com a URL crua (camada 0).
 *
 * O `doctor()` expõe o estado de cada camada para inspeção/telemetria.
 */
import vm from 'node:vm';
import { YOUTUBE_ORIGIN } from './clients.js';
import { getText } from './http.js';

export interface Player {
  id: string;
  signatureTimestamp: number;
  /** Decifra `s` (signatureCipher); pode ser null se o player não precisar. */
  decipher: ((s: string) => string) | null;
  /** Transforma o parâmetro `n`; pode ser null (URLs já vêm ok). */
  transformN: ((n: string) => string) | null;
  /** Diagnóstico das camadas (para o comando `doctor`). */
  layers: PlayerLayers;
}

export interface PlayerLayers {
  /** Como o n-transform foi resolvido. */
  n: 'url-class-constructor' | 'legacy-dispatchers' | 'unavailable';
  /** Como o sig-decipher foi resolvido. */
  sig: 'legacy-dispatchers' | 'unavailable';
  /** Nome da classe URL descoberta (ex: g.mz). */
  urlClass?: string;
  /** Método extra do proto da classe URL (ex: rf). */
  urlMethod?: string;
}

const PLAYER_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { player: Promise<Player>; at: number }>();

/** Descobre o id do player atual via iframe API. */
async function discoverPlayerId(fetchFn: typeof fetch, signal?: AbortSignal): Promise<string> {
  const text = await getText(
    fetchFn,
    `${YOUTUBE_ORIGIN}/iframe_api`,
    {},
    'iframe API do YouTube',
    signal,
  );
  const id = /player\\?\/([\da-f]{8})\\?\//u.exec(text)?.[1];
  if (!id) throw new Error('iframe API do YouTube sem id de player');
  return id;
}

/** Sandbox com os globais que o base.js toca no caminho que nos interessa. */
function makeSandbox(ua: string): Record<string, unknown> {
  const noop = (): void => {};
  const element = (): Record<string, unknown> => ({
    style: {},
    setAttribute: noop,
    appendChild: noop,
    remove: noop,
    addEventListener: noop,
    getContext: () => null,
  });
  const sandbox: Record<string, unknown> = {
    console: { log: noop, warn: noop, error: noop, info: noop, debug: noop, trace: noop },
    document: {
      createElement: element,
      createTextNode: () => ({}),
      documentElement: element(),
      body: element(),
      head: element(),
      addEventListener: noop,
      removeEventListener: noop,
      visibilityState: 'visible',
      hidden: false,
      cookie: '',
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
      getElementsByTagName: () => [],
    },
    location: {
      href: 'https://www.youtube.com/watch?v=',
      hash: '',
      host: 'www.youtube.com',
      hostname: 'www.youtube.com',
      origin: 'https://www.youtube.com',
      pathname: '/watch',
      port: '',
      protocol: 'https:',
      search: '',
      assign: noop,
      replace: noop,
      reload: noop,
    },
    navigator: {
      userAgent: ua,
      language: 'en',
      languages: ['en'],
      platform: 'Linux x86_64',
      webdriver: false,
      sendBeacon: () => true,
      connection: {},
      mediaDevices: {},
      permissions: {},
      serviceWorker: undefined,
    },
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1080, colorDepth: 24 },
    history: { pushState: noop, replaceState: noop, back: noop, go: noop },
    addEventListener: noop,
    removeEventListener: noop,
    dispatchEvent: () => true,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (cb: () => void) => setTimeout(cb, 16),
    cancelAnimationFrame: clearTimeout,
    queueMicrotask,
    structuredClone,
    performance: { now: () => Date.now(), timeOrigin: Date.now(), timing: {}, navigation: {}, getEntries: () => [], getEntriesByType: () => [], mark: noop, measure: noop },
    XMLHttpRequest: function XMLHttpRequest() {
      this.open = noop;
      this.send = noop;
      this.setRequestHeader = noop;
      this.addEventListener = noop;
      this.abort = noop;
    },
    fetch: () => Promise.reject(new Error('sem fetch na sandbox')),
    WebSocket: function WebSocket() { this.close = noop; this.send = noop; },
    Worker: function Worker() { this.terminate = noop; this.postMessage = noop; this.addEventListener = noop; },
    EventSource: function EventSource() { this.close = noop; },
    MutationObserver: function MutationObserver() { this.observe = noop; this.disconnect = noop; },
    IntersectionObserver: function IntersectionObserver() { this.observe = noop; this.disconnect = noop; },
    ResizeObserver: function ResizeObserver() { this.observe = noop; this.disconnect = noop; },
    crypto: {
      getRandomValues: (arr: Uint8Array) => {
        for (let i = 0; i < arr.length; i++) arr[i] = (Math.random() * 256) | 0;
        return arr;
      },
      randomUUID: () => '00000000-0000-4000-8000-000000000000',
      subtle: {},
    },
    atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    AbortController,
    AbortSignal,
    Blob: class Blob { size = 0; type = ''; },
    CustomEvent: class CustomEvent { type = ''; detail = null; },
    MessageChannel: class MessageChannel { port1 = {}; port2 = {}; },
  };
  sandbox.self = sandbox;
  sandbox.top = sandbox;
  sandbox.parent = sandbox;
  sandbox.frames = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  return sandbox;
}

/**
 * Camada 2 — decipher clássico (Ka/La/Ma), extraído por âncoras semânticas
 * do fonte. Retorna null se o layout mudou (o esperado hoje).
 */
function extractLegacyDecipher(
  source: string,
): { Ka: (a: number, b: number, c: unknown) => unknown; La: (a: number, b: number, c: unknown) => unknown; selectors: readonly [number, number, number, number] } | null {
  const sigM = /([A-Za-z_$][\w$]*)\((\d+),(\d+),([A-Za-z_$][\w$]*)\((\d+),(\d+),h\.s\)/u.exec(source);
  if (!sigM) return null;
  return {
    Ka: sigM[1] as never,
    La: sigM[4] as never,
    selectors: [Number(sigM[2]), Number(sigM[3]), Number(sigM[5]), Number(sigM[6])],
  };
}

/**
 * Baixa (com cache por id) o player atual e prepara o solver auto-adaptativo.
 */
export function loadPlayer(
  fetchFn: typeof fetch,
  options?: { playerId?: string; signal?: AbortSignal },
): Promise<Player> {
  const id = options?.playerId;
  if (!id) {
    for (const [pid, entry] of cache) {
      if (Date.now() - entry.at < PLAYER_TTL_MS) return entry.player;
      cache.delete(pid);
    }
  } else {
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < PLAYER_TTL_MS) return hit.player;
  }

  const created = (async (): Promise<Player> => {
    const playerId = id ?? (await discoverPlayerId(fetchFn, options?.signal));
    const source = await getText(
      fetchFn,
      `${YOUTUBE_ORIGIN}/s/player/${playerId}/player_ias.vflset/en_US/base.js`,
      {},
      `player ${playerId} do YouTube`,
      options?.signal,
    );
    const signatureTimestamp = Number(/signatureTimestamp:(\d+)/.exec(source)?.[1]);
    if (!Number.isFinite(signatureTimestamp)) {
      throw new Error(`player ${playerId} sem signatureTimestamp`);
    }

    // Injeta o hook no fim da closure principal: expõe o namespace g inteiro
    // (não dependemos de nomes de minificação) e os dispatchers legados.
    const marker = '})(_yt_player);';
    const tailIdx = source.lastIndexOf(marker);
    if (tailIdx < 0) throw new Error('base.js: wrapper de fechamento não encontrado');
    const hook =
      ';globalThis.__ytdl_hook={' +
      'g:(typeof g!=="undefined")?g:null,' +
      'Ka:(typeof Ka!=="undefined")?Ka:null,' +
      'La:(typeof La!=="undefined")?La:null,' +
      'Ma:(typeof Ma!=="undefined")?Ma:null,' +
      'jx:(typeof jx!=="undefined")?jx:null};';
    const hooked = source.slice(0, tailIdx) + hook + source.slice(tailIdx);

    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
    const sandbox = makeSandbox(ua);
    const context = vm.createContext(sandbox as never);
    vm.runInContext(hooked, context, { timeout: 30_000 });

    const hookApi = (sandbox as { __ytdl_hook?: Record<string, unknown> }).__ytdl_hook;
    const g = hookApi?.g as Record<string, unknown> | null;

    const layers: PlayerLayers = { n: 'unavailable', sig: 'unavailable' };

    // CAMADA 1 — achar a classe de URL estruturalmente no namespace g:
    // proto com set/get/clone e exatamente um método extra (o transform).
    type UrlInstance = {
      set(k: string, v: string): unknown;
      get(k: string): string | null;
    };
    let urlClass: (new (url: string, flag?: boolean) => UrlInstance) | null = null;
    let urlClassName: string | undefined;
    let urlMethodName: string | undefined;
    if (g) {
      outer: for (const key of Object.keys(g)) {
        let proto: Record<string, unknown> | null = null;
        try {
          const fn = g[key];
          if (typeof fn !== 'function') continue;
          proto = (fn as { prototype?: Record<string, unknown> }).prototype ?? null;
          if (!proto) continue;
          const keys = Object.getOwnPropertyNames(proto);
          if (!keys.includes('set') || !keys.includes('get') || !keys.includes('clone')) continue;
          const extra = keys.filter(k => !['constructor', 'set', 'get', 'clone'].includes(k));
          if (extra.length !== 1) continue;
          // Valida COMPORTAMENTALMENTE: o construtor deve transformar n.
          const C = fn as new (url: string, flag?: boolean) => UrlInstance;
          const probeN = 'SFGWWykKrVrBDHykmqPqLgWJmXzBvNcQtXyZ1234';
          let inst: UrlInstance;
          try {
            inst = new C(`https://rr5---sn-a5mekn6k.googlevideo.com/videoplayback?n=${probeN}`, true);
          } catch {
            continue;
          }
          const out = inst.get('n');
          if (typeof out === 'string' && out.length > 0 && out !== probeN) {
            urlClass = C;
            urlClassName = key;
            urlMethodName = extra[0];
            layers.n = 'url-class-constructor';
            layers.urlClass = key;
            layers.urlMethod = extra[0];
            break outer;
          }
        } catch {
          continue;
        }
      }
    }

    // CAMADA 2 — decipher legado (Ka/La/Ma) se ainda existir no escopo.
    let decipher: ((s: string) => string) | null = null;
    const Ka = hookApi?.Ka as ((a: number, b: number, c: unknown) => unknown) | null;
    const La = hookApi?.La as ((a: number, b: number, c: unknown) => unknown) | null;
    if (typeof Ka === 'function' && typeof La === 'function') {
      const legacy = extractLegacyDecipher(source);
      if (legacy) {
        const [sKa, sKa2, sLa, sLa2] = legacy.selectors;
        const probe = 'AOq0QJ8wRQIgU2kXj0P4B1mD7Ls9Kv2NpQ3wZx5Cv8Bm1aE4fG7hJ9kL2mN4pQ6rS8tU1vW3xYzAbCdEfGhIjKlMnOpQrStUvWxYz';
        try {
          const out = Ka(sKa, sKa2, La(sLa, sLa2, probe));
          if (typeof out === 'string' && out.length > 0) {
            decipher = (s: string): string => {
              const result = Ka(sKa, sKa2, La(sLa, sLa2, s));
              if (typeof result !== 'string' || result.length === 0) {
                throw new Error('decipher devolveu valor inválido');
              }
              return result;
            };
            layers.sig = 'legacy-dispatchers';
          }
        } catch { /* decipher legado indisponível — ok */ }
      }
    }

    const transformN: ((n: string) => string) | null = urlClass
      ? (n: string): string => {
          const inst = new urlClass!(`https://rr5---sn-a5mekn6k.googlevideo.com/videoplayback?n=${encodeURIComponent(n)}`, true);
          const out = inst.get('n');
          if (typeof out !== 'string' || out.length === 0) {
            throw new Error('transformN não devolveu valor');
          }
          return out;
        }
      : null;

    return { id: playerId, signatureTimestamp, decipher, transformN, layers };
  })();

  const playerIdForCache = id ?? '*';
  cache.set(playerIdForCache, { player: created, at: Date.now() });
  created.catch(() => {
    if (cache.get(playerIdForCache)?.player === created) cache.delete(playerIdForCache);
  });
  return created;
}

/** Diagnóstico das camadas do solver (para `ytdl doctor`). */
export async function doctor(fetchFn: typeof fetch, signal?: AbortSignal): Promise<{
  playerId: string;
  signatureTimestamp: number;
  layers: PlayerLayers;
  nTransformWorks: boolean | null;
  decipherWorks: boolean | null;
}> {
  const player = await loadPlayer(fetchFn, { signal });
  let nTransformWorks: boolean | null = null;
  if (player.transformN) {
    try {
      const out = player.transformN('SFGWWykKrVrBDHykmqPqLgWJmXzBvNcQtXyZ1234');
      nTransformWorks = out.length > 0;
    } catch {
      nTransformWorks = false;
    }
  }
  let decipherWorks: boolean | null = null;
  if (player.decipher) {
    try {
      const out = player.decipher('AOq0QJ8wRQIgU2kXj0P4B1mD7Ls9Kv2NpQ3wZx5Cv8Bm1aE4fG7hJ9kL2mN4pQ6rS8tU1vW3xYzAbCdEfGhIjKlMnOpQrStUvWxYz');
      decipherWorks = out.length > 0;
    } catch {
      decipherWorks = false;
    }
  }
  return {
    playerId: player.id,
    signatureTimestamp: player.signatureTimestamp,
    layers: player.layers,
    nTransformWorks,
    decipherWorks,
  };
}
