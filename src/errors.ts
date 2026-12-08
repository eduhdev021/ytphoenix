/**
 * errors.ts — erros classificados com código (como o fork/yt-dlp), para
 * retry programático e mensagens claras.
 */

export type YtdlErrorCode =
  | 'INVALID_ARGUMENT'
  | 'INVALID_CLIENT'
  | 'INVALID_URL'
  | 'NOT_FOUND'
  | 'PRIVATE'
  | 'MEMBERS_ONLY'
  | 'PREMIUM_ONLY'
  | 'REGION_BLOCKED'
  | 'AGE_RESTRICTED'
  | 'BOT_CHECK'
  | 'LOGIN_REQUIRED'
  | 'RATE_LIMITED'
  | 'REQUEST_FAILED'
  | 'PLAYER_SOLVE_FAILED'
  | 'NO_FORMAT'
  | 'NO_CAPTIONS'
  | 'NOT_STARTED';

export class YtdlError extends Error {
  readonly code: YtdlErrorCode;
  readonly availableCountries?: readonly string[];
  readonly startTime?: Date;
  readonly attempts?: readonly { client: string; reason: string }[];

  constructor(
    code: YtdlErrorCode,
    message: string,
    options?: {
      cause?: unknown;
      availableCountries?: readonly string[];
      startTime?: Date;
      attempts?: readonly { client: string; reason: string }[];
    },
  ) {
    const hasCause = options?.cause !== undefined;
    super(message, hasCause ? { cause: options?.cause } : undefined);
    this.name = 'YtdlError';
    this.code = code;
    this.availableCountries = options?.availableCountries;
    this.startTime = options?.startTime;
    this.attempts = options?.attempts;
  }

  static is(error: unknown, code?: YtdlErrorCode): error is YtdlError {
    return error instanceof YtdlError && (code === undefined || error.code === code);
  }
}
