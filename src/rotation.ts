/**
 * rotation.ts — ROTAÇÃO DE CLIENTES InnerTube (anti-throttle/anti-bloqueio).
 *
 * O YouTube aplica limites por IP+cliente+sessão. Quando um cliente começa a
 * ser limitado (403/429, "Sign in to confirm", taxa caindo), a resposta não é
 * desistir: é TROCAR DE IDENTIDADE. Este módulo mantém um pool de clientes
 * validados ao vivo (tv_samsung, web_creator, mweb) com fingerprints
 * realistas por cliente e:
 *
 *   - score de saúde por cliente (sucessos/erros/velocidade);
 *   - rotação automática: cliente ruim sai da vez, próximo entra;
 *   - detecção de throttle: medida de MB/s por download alimenta o score;
 *   - respiro (cooldown) após falhas seguidas, sem descartar o cliente pra
 *     sempre;
 *   - histórico observável (rotation.report()).
 *
 * Uso (automático via PhoenixAPI — mas também manual):
 *   const rotation = new ClientRotation();
 *   const client = rotation.pick();           // melhor cliente do momento
 *   rotation.recordSuccess('tv_samsung', { mbps: 11.2 });
 *   rotation.recordFailure('web_creator', 403);
 */

import { CLIENTS, type ClientDefinition } from './clients.js';

/** Fingerprint realista por cliente (device/coordenadas derivadas do UA). */
export interface ClientFingerprint {
  readonly clientKey: string;
  readonly userAgent: string;
  readonly origin: string;
  readonly context: Readonly<Record<string, string>>;
}

export interface ClientHealth {
  readonly key: string;
  /** 0..100 — começa neutro (50). */
  score: number;
  successes: number;
  failures: number;
  consecutiveFailures: number;
  /** MB/s médio observado nos downloads (undefined sem medidas). */
  lastMbps?: number;
  /** Timestamp até o qual o cliente descansa (cooldown). */
  cooldownUntil?: number;
}

export interface RotationOptions {
  /** Clientes habilitados (default: os validados ao vivo). */
  clients?: readonly string[];
  /** Score mínimo para ser escolhido (default 25). */
  minScore?: number;
  /** Falhas seguidas que ativam cooldown (default 2). */
  cooldownAfter?: number;
  /** Duração do cooldown em ms (default 5 min). */
  cooldownMs?: number;
  /** Peso da velocidade no score (0..1, default 0.3). */
  speedWeight?: number;
}

const DEFAULT_POOL: readonly string[] = ['tv_samsung', 'web_creator', 'mweb', 'tv'];

/**
 * Pool de clientes com saúde. A escolha considera score, cooldown e ordem
 * (round-robin entre clientes saudáveis para distribuir o uso).
 */
export class ClientRotation {
  readonly #options: Required<RotationOptions>;
  readonly #health = new Map<string, ClientHealth>();
  #lastPickIndex = -1;

  constructor(options: RotationOptions = {}) {
    this.#options = {
      clients: options.clients ?? DEFAULT_POOL,
      minScore: options.minScore ?? 25,
      cooldownAfter: options.cooldownAfter ?? 2,
      cooldownMs: options.cooldownMs ?? 5 * 60 * 1000,
      speedWeight: options.speedWeight ?? 0.3,
    };
    for (const key of this.#options.clients) {
      if (!CLIENTS[key]) continue;
      this.#health.set(key, {
        key,
        score: 50,
        successes: 0,
        failures: 0,
        consecutiveFailures: 0,
      });
    }
    if (this.#health.size === 0) throw new Error('ClientRotation: nenhum cliente válido no pool');
  }

  /** Clientes habilitados. */
  get clients(): readonly string[] {
    return [...this.#health.keys()];
  }

  /** Definição InnerTube do cliente. */
  definition(key: string): ClientDefinition {
    const def = CLIENTS[key];
    if (!def) throw new Error(`Cliente desconhecido: ${key}`);
    return def;
  }

  /**
   * Escolhe o próximo cliente: entre os disponíveis (score >= mínimo, fora de
   * cooldown), pega o de maior score; empate resolve por round-robin. Se
   * todos estiverem em cooldown, devolve o de maior score mesmo assim
   * (melhor tentar do que falhar).
   */
  pick(): string {
    const now = Date.now();
    const all = [...this.#health.values()];
    const available = all.filter(
      h => h.score >= this.#options.minScore && (h.cooldownUntil ?? 0) <= now,
    );
    const pool = available.length > 0 ? available : all;
    // ordena por score; round-robin desempata
    pool.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
    if (pool.length === 1) return pool[0]!.key;
    // rotaciona entre os 2 melhores quando os scores ficam próximos
    const [first, second] = pool;
    if (second && first && second.score >= first.score - 10) {
      this.#lastPickIndex = (this.#lastPickIndex + 1) % 2;
      return (this.#lastPickIndex === 0 ? first : second).key;
    }
    return first!.key;
  }

  /** Registra sucesso (opcionalmente com velocidade medida em MB/s). */
  recordSuccess(key: string, stats?: { mbps?: number }): void {
    const h = this.#health.get(key);
    if (!h) return;
    h.successes++;
    h.consecutiveFailures = 0;
    if (stats?.mbps !== undefined && Number.isFinite(stats.mbps)) {
      h.lastMbps = stats.mbps;
    }
    // score: sobe com sucesso; velocidade boa puxa pra cima
    const speedBonus = h.lastMbps !== undefined
      ? Math.max(-15, Math.min(15, (h.lastMbps - 2) * 3))
      : 0;
    h.score = clamp(h.score + 4 + speedBonus * this.#options.speedWeight);
  }

  /** Registra falha (status HTTP ou erro genérico); ativa cooldown se repetida. */
  recordFailure(key: string, status?: number): void {
    const h = this.#health.get(key);
    if (!h) return;
    h.failures++;
    h.consecutiveFailures++;
    // 403/429 = limitação: penalidade maior
    const penalty = status === 403 || status === 429 ? 25 : 12;
    h.score = clamp(h.score - penalty);
    if (h.consecutiveFailures >= this.#options.cooldownAfter) {
      h.cooldownUntil = Date.now() + this.#options.cooldownMs;
      h.consecutiveFailures = 0;
    }
  }

  /** Um cliente específico não deve mais ser usado nesta instância. */
  disable(key: string): void {
    this.#health.delete(key);
  }

  /** Estado atual do pool (para `doctor` e telemetria). */
  report(): readonly ClientHealth[] {
    return [...this.#health.values()].map(h => ({ ...h }));
  }

  /** Reseta o histórico (mantém o pool). */
  reset(): void {
    for (const h of this.#health.values()) {
      h.score = 50;
      h.successes = 0;
      h.failures = 0;
      h.consecutiveFailures = 0;
      h.lastMbps = undefined;
      h.cooldownUntil = undefined;
    }
  }
}

function clamp(value: number): number {
  return Math.max(0, Math.min(100, value));
}

/**
 * Detecta throttle a partir da taxa observada: abaixo de `thresholdMbps`
 * configurável (default 1.5 MB/s) por mais de `windowMs`, é throttle.
 * Usado pelo download para sugerir troca de cliente.
 */
export class ThrottleDetector {
  readonly #thresholdMbps: number;
  readonly #windowMs: number;
  readonly #samples: { at: number; mbps: number }[] = [];

  constructor(thresholdMbps = 1.5, windowMs = 15_000) {
    this.#thresholdMbps = thresholdMbps;
    this.#windowMs = windowMs;
  }

  /** Alimenta com uma medida de taxa; devolve true se detectar throttle. */
  sample(mbps: number): boolean {
    const now = Date.now();
    this.#samples.push({ at: now, mbps });
    // mantém só a janela relevante
    while (this.#samples.length > 0 && now - this.#samples[0]!.at > this.#windowMs) {
      this.#samples.shift();
    }
    // queda sustentada: média das últimas 3 amostras abaixo do limiar E
    // nenhuma delas alta (um pico isolado não limpa um quadro de throttle)
    const recent = this.#samples.slice(-3);
    if (recent.length < 3) return false;
    const avg = recent.reduce((a, s) => a + s.mbps, 0) / recent.length;
    const anyHigh = recent.some(s => s.mbps > this.#thresholdMbps * 2);
    return avg < this.#thresholdMbps && !anyHigh;
  }

  reset(): void {
    this.#samples.length = 0;
  }
}
