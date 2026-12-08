/**
 * util.ts — helpers de JSON e URL.
 */

/** Acessa caminho aninhado com segurança: at(obj, 'a', 0, 'b'). */
export function at(value: unknown, ...path: (string | number)[]): unknown {
  let cur: unknown = value;
  for (const key of path) {
    if (cur === null || cur === undefined) return undefined;
    if (typeof key === 'number') {
      if (!Array.isArray(cur)) return undefined;
      cur = cur[key];
    } else {
      if (typeof cur !== 'object') return undefined;
      cur = (cur as Record<string, unknown>)[key];
    }
  }
  return cur;
}

/** `at` que devolve string ou undefined. */
export function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** `at` que devolve número ou undefined. */
export function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value !== '' && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Lista garantida. */
export function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Texto simples de runs/conteúdo do YouTube (`{ runs: [{ text }] }` / `{ content }` / `{ simpleText }`). */
export function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  const simple = str(at(value, 'simpleText')) ?? str(at(value, 'content'));
  if (simple !== undefined) return simple;
  const runs = at(value, 'runs');
  if (Array.isArray(runs)) {
    const joined = runs.map(r => (typeof (r as Record<string, unknown>)?.text === 'string' ? (r as Record<string, unknown>).text : '')).join('');
    return joined || undefined;
  }
  return undefined;
}

/** Extrai `ytcfg.set({...})` de uma página do YouTube. */
export function ytcfg(html: string): Record<string, unknown> {
  const m = /ytcfg\.set\(\s*(\{[\s\S]*?\})\s*\)\s*;/.exec(html);
  if (!m) return {};
  try {
    const parsed = JSON.parse(m[1]);
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

const ID_RE = /^[\w-]{11}$/;

/** Extrai o ID de vídeo de qualquer forma de URL do YouTube (watch, youtu.be, shorts, embed, live). */
export function extractVideoID(input: string): string {
  const trimmed = input.trim();
  if (ID_RE.test(trimmed)) return trimmed;
  let url: URL;
  try {
    url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error(`Não é uma URL de vídeo do YouTube: ${input}`);
  }
  const host = url.hostname.replace(/^www\.|^m\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.slice(1).split('/')[0];
    if (ID_RE.test(id)) return id;
  }
  if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
    const v = url.searchParams.get('v');
    if (v && ID_RE.test(v)) return v;
    const m = /^\/(?:embed|shorts|live|v)\/([\w-]{11})/.exec(url.pathname);
    if (m) return m[1];
  }
  throw new Error(`Não é uma URL de vídeo do YouTube: ${input}`);
}
