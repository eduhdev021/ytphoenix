# Changelog

## 2.1.0 (2026-12-08) — stalk de canal (getChannel / CLI channel)

- **`getChannel(idOrUrl, {tabs, sort, limit})`**: metadados completos do canal
  (nome, @handle, inscritos, vídeos, views totais, data de criação, país,
  avatar/banner, selo verificado, links externos, abas disponíveis) + listagem
  de **vídeos, shorts e lives** com paginação automática (continuations)
- Aceita `@handle`, `UC...`, `/c/nome`, `/user/nome` ou URL completa
  (`/@NASA/videos`, `/channel/UC.../streams`) — resolvido via
  `/youtubei/v1/navigation/resolve_url`
- `sort`: `latest` (default) | `popular` | `oldest` — os chips da aba de
  vídeos, via continuation `showReloadUi`
- lives: `isLive: true` marca as que estão **transmitindo agora** (badge
  LIVE / "watching")
- CLI: `ytphoenix channel @NASA [-n limite] [--tab videos|shorts|live]
  [--sort latest|popular|oldest] [--json]`
- InnerTube: novos métodos `resolveUrl` (POST /navigation/resolve_url) e
  `browseChannel` (POST /browse com browseId UC... + params de aba)
- **fix**: `parseAbbreviated` tratava "1.7M views" como 17.000.000 (removia
  o ponto decimal como separador de milhar); agora separador único seguido
  de 1-2 dígitos com sufixo k/m/mi é decimal
- docs: README (PT/EN), `docs/api.md` com seção do stalk; testes unitários
  (exports + `parseChannelInput`) e e2e (stalk completo com @NASA: metadados,
  3 abas, sort popular decrescente, UC cru e URL completa)

## 2.0.1 (2026-12-08) — benchmark, cliente android experimental, fix acceptsCookie
## 2.0.1 (2026-12-08) — benchmark, cliente android experimental, fix acceptsCookie

- **benchmark** (`docs/benchmark.md`, `scripts/benchmark.mjs`): sequencial
  47 MB/s > p=16 38 > p=8 26 > p=4 15 (curva em U — throttle por conexão);
  recomendação: mantenha `p=1`
- cliente `android` experimental (nameId 3, app nativo): `LOGIN_REQUIRED` em
  IP de datacenter (attestation do Play Services); teste no Termux/IP
  residencial — procedimento em `docs/benchmark.md`
- **fix**: `Authorization` de sessão WEB era enviada a clientes nativos
  (`acceptsCookie: false`) → ANDROID respondia 400 INVALID_ARGUMENT; agora
  respeitado em `info.ts`
- **fix**: app nativo não envia header `Origin` (novo campo `isNativeApp`)
- docs: `docs/benchmark.md` novo; `clients.md` com android e recomendações;
  auditoria automatizada de docs (`scripts/audit-docs.mjs`) — superfície de
  exports, opções, envs, comandos CLI e métodos 100% cobertos
- CLI: help atualizado (sem menção a rotação; título ytphoenix)

## 2.0.0 (2026-12-08) — escolha de cliente + dual ESM/CommonJS

Mudança de filosofia: **sem rotação automática**. O YouTube constrói a
reputação do IP a partir das identidades que ele vê; trocar de cliente no
mesmo IP (ainda por cima reagindo a bloqueio) mancha o IP. A identidade é
**escolhida por você** e fixa por instância.

- `new Ytdl({ client: 'web_creator' })` — identidade única, validada ao vivo
  (`tv`, `web_creator`, `mweb`, `web_embedded`); env `YTDL_CLIENT`;
  precedência opção > env > default (`tv`)
- Cliente inválido rejeitado com a lista dos disponíveis (`INVALID_CLIENT`)
- CLI: `ytphoenix clients` (identidades + teste ao vivo), `--client` no download
- **Dual package**: builds separados `dist/esm` e `dist/cjs`, exports map com
  `import`/`require`, `dist/cjs/package.json` com `type: commonjs`
- Export surface idêntica ao módulo original (`getInfo`, `chooseFormat`,
  `parsePlaylistIdExport`, `version`, default function, `download`, …)
- `import.meta` removido do runtime — `require()` funciona de verdade
  (testado com download real)
- `rotation.ts`, `ThrottleDetector` e `rotationReport` removidos
- `doctor` agora reporta o cliente fixo
- `docs/clients.md` substitui `docs/rotation.md`

## 1.0.0 (2026-12-08)

Primeira versão pública — fork evolutivo do ytdl-core-ts interno, com três
diferenciais:

### Rotação de clientes InnerTube (anti-throttle)
- Pool validado ao vivo: `tv` (TVHTML5/Samsung), `web_creator`, `mweb`
- Score de saúde por cliente (sucessos, velocidade, 403/429, cooldown)
- `ClientRotation` e `ThrottleDetector` exportados como API pública
- CLI: `ytphoenix rotation`, `doctor` com estado do pool

### Solver auto-adaptativo
- n-transform descoberto **comportamentalmente** em runtime (classe de URL
  por estrutura + validação no construtor) — sobrevive a renomeações do base.js
- Decipher legado como fallback (camada 2)
- `doctor` mostra a estratégia vencedora e a classe/método descobertos

### ffmpeg integrado + Termux
- `mux()` com downloads de vídeo+áudio **sobrepostos** e stream copy
- `audio()` (mp3/m4a/opus/wav/flac) e `clip()` sem recodificar
- Detecção de ambiente Termux: `$PREFIX/bin/ffmpeg`, `$PREFIX/tmp`,
  storage compartilhado, dicas de instalação
- Download paralelo com **memória constante** (spill em disco)

### Herdados do ytdl-core-ts
- API estilo ytdl-core (`getInfo`, `download`, `chooseFormat`…)
- Busca, playlists completas, sugestões, legendas (vtt/srv3/json3/srt)
- Lives HLS (leitura e gravação), retry 403/429 com refresh de URL
- Zero dependências em runtime (Node ≥ 20)
