/**
 * http.ts — fetch com timeout por requisição e por chunk de corpo.
 */

export const ignore = (): void => {};

export function timeoutError(ms: number): DOMException {
  return new DOMException(`Sem resposta em ${ms} ms`, 'TimeoutError');
}

/** Envolve `fetchFn` com timeout de headers + timeout entre chunks do corpo. */
export function timedFetch(fetchFn: typeof fetch, ms: number): typeof fetch {
  return async (input, init) => {
    const controller = new AbortController();
    const signal = init?.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
    let timer = setTimeout(() => controller.abort(timeoutError(ms)), ms);
    let response: Response;
    try {
      response = await fetchFn(input, { ...init, signal });
    } finally {
      clearTimeout(timer);
    }
    const source = response.body;
    if (!source) return response;
    const reader = source.getReader();
    const body = new ReadableStream<Uint8Array>({
      async pull(stream): Promise<void> {
        const stalled = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(timeoutError(ms)), ms);
        });
        try {
          const result = await Promise.race([reader.read(), stalled]);
          if (result.done) stream.close();
          else stream.enqueue(result.value);
        } catch (error) {
          controller.abort(error as Error);
          reader.cancel(error).catch(ignore);
          throw error;
        } finally {
          clearTimeout(timer);
        }
      },
      cancel(reason): Promise<void> {
        return reader.cancel(reason);
      },
    });
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };
}

/** POST JSON com headers InnerTube; devolve o JSON ou lança erro com status/motivo. */
export async function postJson(
  fetchFn: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  what: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (cause) {
    signal?.throwIfAborted();
    throw new Error(`Requisição a ${what} falhou: ${(cause as Error).message}`);
  }
  const text = await res.text().catch(() => '');
  if (!res.ok) {
    let detail = '';
    try {
      const err = JSON.parse(text)?.error as { status?: string; message?: string } | undefined;
      detail = [err?.status, err?.message].filter(Boolean).join(': ');
    } catch { /* corpo não-JSON */ }
    throw new Error(`${what} respondeu HTTP ${res.status}${detail ? ` (${detail})` : ''}`);
  }
  try {
    const json = JSON.parse(text);
    if (typeof json !== 'object' || json === null) throw new Error('não é objeto');
    return json as Record<string, unknown>;
  } catch {
    throw new Error(`${what} devolveu JSON inválido`);
  }
}

/** GET texto com verificação de status. */
export async function getText(
  fetchFn: typeof fetch,
  url: string,
  headers: Record<string, string>,
  what: string,
  signal?: AbortSignal,
): Promise<string> {
  let res: Response;
  try {
    res = await fetchFn(url, { headers, signal });
  } catch (cause) {
    signal?.throwIfAborted();
    throw new Error(`Requisição a ${what} falhou: ${(cause as Error).message}`);
  }
  if (!res.ok) throw new Error(`${what} respondeu HTTP ${res.status}`);
  return res.text();
}
