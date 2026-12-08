# Changelog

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
