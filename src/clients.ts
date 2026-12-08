/**
 * clients.ts — identidades de cliente InnerTube (engenharia reversa da API
 * privada do YouTube). Espelha o que cada app oficial envia.
 *
 * POOL VALIDADO AO VIVO (2026-12, IP de datacenter + cookie logado):
 *   - tv (TVHTML5/Samsung):    41 formatos com URL direta — melhor cliente;
 *   - web_creator (Studio):    32 formatos com URL direta;
 *   - mweb (mobile web):       41 formatos com signatureCipher (decifração
 *                              legada funciona — ver sig.ts);
 *   - tv_lg, android, ios:     rejeitados ("The page needs to be reloaded" /
 *                              "Sign in to confirm you're not a bot").
 */

export const YOUTUBE_ORIGIN = 'https://www.youtube.com';

export const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

export interface ClientDefinition {
  readonly name: string;
  readonly nameId: number;
  readonly version: string;
  readonly userAgent: string;
  readonly context: Readonly<Record<string, string>>;
  readonly origin: string;
  /** App nativo (ANDROID): não envia Origin/Referer como browsers. */
  readonly isNativeApp?: boolean;
  /** Precisa do player.js (signatureTimestamp). */
  readonly needsPlayer: boolean;
  /** Aceita cookie de sessão logada. */
  readonly acceptsCookie: boolean;
  /** Espera formatos com URL direta (sem signatureCipher). */
  readonly directUrls: boolean;
}

export const CLIENTS: Readonly<Record<string, ClientDefinition>> = {
  /** App de TV Samsung Tizen — melhor cliente: URLs diretas + 41 formatos. */
  tv: {
    name: 'TVHTML5',
    nameId: 7,
    version: '5.20260707',
    userAgent:
      'Mozilla/5.0 (SMART-TV; Linux; Tizen 2.4.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/2.4.0 TV Safari/538.1',
    context: { deviceMake: 'Samsung', deviceModel: 'UKS9800', osName: 'Tizen', osVersion: '2.4.0' },
    origin: YOUTUBE_ORIGIN,
    needsPlayer: true,
    acceptsCookie: true,
    directUrls: true,
  },
  /** TV LG WebOS — mesma API, device fingerprint diferente (variedade). */
  tv_lg: {
    name: 'TVHTML5',
    nameId: 7,
    version: '5.20260707',
    userAgent:
      'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36',
    context: { deviceMake: 'LG', deviceModel: 'OLED55C3PSA', osName: 'WebOS', osVersion: '23.3.1' },
    origin: YOUTUBE_ORIGIN,
    needsPlayer: true,
    acceptsCookie: true,
    directUrls: false,
  },
  /** YouTube Studio — cookie obrigatório, 32 formatos com URL direta. */
  web_creator: {
    name: 'WEB_CREATOR',
    nameId: 62,
    version: '1.20260708.06.00',
    userAgent: BROWSER_UA,
    context: {},
    origin: YOUTUBE_ORIGIN,
    needsPlayer: true,
    acceptsCookie: true,
    directUrls: true,
  },
  /** Player embutido em página de terceiro. */
  web_embedded: {
    name: 'WEB_EMBEDDED_PLAYER',
    nameId: 56,
    version: '2.20260707.01.00',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.5 Safari/605.1.15,gzip(gfe)',
    context: {},
    origin: YOUTUBE_ORIGIN,
    needsPlayer: true,
    acceptsCookie: true,
    directUrls: false,
  },
  /** Site mobile — 41 formatos, mas cifrados (precisa do decipher). */
  mweb: {
    name: 'MWEB',
    nameId: 2,
    version: '2.20260707.08.00',
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    context: {},
    origin: 'https://m.youtube.com',
    needsPlayer: true,
    acceptsCookie: true,
    directUrls: false,
  },
  /**
   * App Android oficial — EXPERIMENTAL. O app nativo não envia Origin/Referer
   * (não é browser). Historicamente o YouTube exige PO token/attest para
   * ANDROID em IP de datacenter; a hipótese é que em IP residencial (ex.:
   * Termux no celular da casa) funcione. Não entra no default.
   */
  android: {
    name: 'ANDROID',
    nameId: 3,
    version: '20.10.38',
    userAgent:
      'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
    context: {
      androidSdkVersion: '34',
      osName: 'Android',
      osVersion: '14',
    },
    origin: 'https://www.youtube.com',
    isNativeApp: true,
    needsPlayer: false,
    acceptsCookie: false,
    directUrls: false,
  },
  /** Cliente web "puro" — usado só para metadados (playback é SABR-only). */
  web: {
    name: 'WEB',
    nameId: 1,
    version: '2.20260707.01.00',
    userAgent: BROWSER_UA,
    context: {},
    origin: YOUTUBE_ORIGIN,
    needsPlayer: false,
    acceptsCookie: true,
    directUrls: false,
  },
};

/**
 * Ordem padrão de tentativa: clientes validados ao vivo, do melhor para o
 * pior. O ClientRotation pode reordenar dinamicamente em runtime.
 */
export const DEFAULT_CLIENTS: readonly string[] = ['tv', 'web_creator', 'mweb', 'web_embedded'];

/** Versões recentes para variedade de fingerprint (mesmo cliente, build novo). */
export const CLIENT_VERSIONS: Readonly<Record<string, readonly string[]>> = {
  TVHTML5: ['5.20260707', '5.20260630', '5.20260623'],
  WEB_CREATOR: ['1.20260708.06.00', '1.20260701.05.00'],
  MWEB: ['2.20260707.08.00', '2.20260630.07.00'],
  WEB: ['2.20260707.01.00', '2.20260630.01.00'],
};
