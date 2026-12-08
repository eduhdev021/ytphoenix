# Changelog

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
