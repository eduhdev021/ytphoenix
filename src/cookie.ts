/**
 * cookie.ts — lê cookie de sessão do YouTube (header pronto ou arquivo Netscape)
 * e deriva a autorização SAPISIDHASH (engenharia reversa do fluxo do player web).
 */
import { createHash } from 'node:crypto';
import { YOUTUBE_ORIGIN } from './clients.js';
import { ytcfg } from './util.js';

/** Converte conteúdo de arquivo Netscape em header `Cookie:` (só youtube.com). */
export function netscapeToHeader(text: string): string {
  const cookies = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.startsWith('#HttpOnly_') ? raw.slice('#HttpOnly_'.length) : raw;
    if (line.startsWith('#') || line.trim() === '') continue;
    const parts = line.split('\t');
    if (parts.length !== 7) continue;
    const [domain, , , , , name, value] = parts;
    if (!domain || !name || value === undefined) continue;
    const host = domain.replace(/^\./, '');
    if (host !== 'youtube.com' && !host.endsWith('.youtube.com')) continue;
    cookies.set(name, value);
  }
  if (cookies.size === 0) throw new Error('Nenhum cookie de youtube.com no arquivo Netscape');
  return [...cookies].map(([n, v]) => `${n}=${v}`).join('; ');
}

/** Normaliza a entrada (header pronto ou Netscape) para header `Cookie:`. */
export function normalizeCookie(input: string): string {
  const text = input.trim();
  if (text.includes('\t')) return netscapeToHeader(text);
  return text;
}

function parseHeader(header: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    map.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  return map;
}

export interface SessionInfo {
  dataSyncId?: string;
  userSessionId?: string;
  delegatedSessionId?: string;
  sessionIndex: string;
}

export class CookieAuth {
  readonly header: string;
  readonly #sids: ReadonlyArray<readonly [string, string]>;
  readonly #fetch: typeof fetch;
  #session?: Promise<SessionInfo>;

  constructor(cookie: string, fetchFn: typeof fetch) {
    this.header = normalizeCookie(cookie);
    const cookies = parseHeader(this.header);
    const sapisid = cookies.get('SAPISID') || cookies.get('__Secure-3PAPISID');
    if (!sapisid) {
      throw new Error('O cookie não tem SAPISID/__Secure-3PAPISID — exporte de uma sessão logada');
    }
    const sidEntries: ReadonlyArray<readonly [string, string | undefined]> = [
      ['SAPISIDHASH', cookies.get('SAPISID')],
      ['SAPISID1PHASH', cookies.get('__Secure-1PAPISID')],
      ['SAPISID3PHASH', cookies.get('__Secure-3PAPISID')],
    ];
    this.#sids = sidEntries.filter((pair): pair is readonly [string, string] => pair[1] !== undefined);
    this.#fetch = fetchFn;
  }

  /** Headers de autorização para o cliente em `origin`. */
  async headers(origin: string, signal?: AbortSignal): Promise<Record<string, string>> {
    const session = await this.#loadSession(signal);
    const headers: Record<string, string> = {
      Cookie: this.header,
      Authorization: this.#authorization(session.userSessionId, origin),
      'X-Origin': origin,
      'X-Goog-AuthUser': session.sessionIndex,
    };
    if (session.delegatedSessionId) headers['X-Goog-PageId'] = session.delegatedSessionId;
    return headers;
  }

  /** DATASYNC_ID da sessão logada (usado como visitorData em requisições logadas). */
  async dataSyncId(signal?: AbortSignal): Promise<string | undefined> {
    return (await this.#loadSession(signal)).dataSyncId;
  }

  #authorization(userSessionId: string | undefined, origin: string): string {
    const timestamp = String(Math.round(Date.now() / 1000));
    const prefix = userSessionId ? `${userSessionId} ` : '';
    const suffix = userSessionId ? '_u' : '';
    return this.#sids
      .map(([scheme, sid]) => {
        const hash = createHash('sha1').update(`${prefix}${timestamp} ${sid} ${origin}`).digest('hex');
        return `${scheme} ${timestamp}_${hash}${suffix}`;
      })
      .join(' ');
  }

  #loadSession(signal?: AbortSignal): Promise<SessionInfo> {
    this.#session ??= this.#fetchSession(signal).catch(err => {
      this.#session = undefined;
      throw err;
    });
    return this.#session;
  }

  /** A home page logada carrega `DATASYNC_ID`/`SESSION_INDEX` no ytcfg. */
  async #fetchSession(signal?: AbortSignal): Promise<SessionInfo> {
    const res = await this.#fetch(`${YOUTUBE_ORIGIN}/`, {
      headers: { Cookie: this.header },
      signal,
    });
    if (!res.ok) throw new Error(`Home page do YouTube respondeu HTTP ${res.status}`);
    const config = ytcfg(await res.text());
    if (config.LOGGED_IN === false) {
      throw new Error('O YouTube trata o cookie como deslogado; exporte um cookie novo');
    }
    const dataSyncId = typeof config.DATASYNC_ID === 'string' ? config.DATASYNC_ID : undefined;
    // `DELEGATED||USER` em canal secundário, `USER||` no primário.
    const [first, second] = (dataSyncId ?? '').split('||');
    return {
      dataSyncId,
      userSessionId:
        (typeof config.USER_SESSION_ID === 'string' && config.USER_SESSION_ID) ||
        second ||
        first ||
        undefined,
      delegatedSessionId:
        (typeof config.DELEGATED_SESSION_ID === 'string' && config.DELEGATED_SESSION_ID) ||
        (second ? first : undefined),
      sessionIndex: String(config.SESSION_INDEX ?? '0'),
    };
  }
}
