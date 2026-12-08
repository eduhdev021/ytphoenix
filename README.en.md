<div align="center">

# 🔥 ytphoenix

**A YouTube downloader that rises from the ashes whenever YouTube changes the rules.**

Pure TypeScript · zero runtime dependencies · InnerTube client selection ·
self-adaptive solver · parallel downloads · built-in ffmpeg · runs on Termux ·
**ESM + CommonJS**

[![Node](https://img.shields.io/badge/node-%E2%89%A520-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](tsconfig.json)

**README:** [🇧🇷 Português](README.md) · [🇺🇸 English](#-ytphoenix)

</div>

---

## Why ytphoenix?

YouTube changes its player, obfuscation and rate limits **several times a week**. Tools like yt-dlp react with code updates — you're stuck until a new release. ytphoenix reacts **at runtime**:

| Feature | yt-dlp | ytdl-core | ytphoenix |
| --- | --- | --- | --- |
| Player change resilience | ⚠️ manual update | ❌ breaks | ✅ **behavioral layered solver** |
| InnerTube client selection | ⚠️ client presets | ❌ | ✅ **live-validated identities, you choose** |
| ESM **and** CommonJS | ❌ | ⚠️ CJS | ✅ **dual, full exports map** |
| Parallel download (same format) | ⚠️ HLS fragments only | ❌ | ✅ N connections, **constant memory** |
| Video+audio mux | ✅ (sequential by default) | ❌ | ✅ **overlapping downloads** + stream copy |
| MP3 / clips | ✅ `-x` / `--download-sections` | ❌ | ✅ `--mp3` / `--clip start,dur` |
| Lives (HLS) | ✅ | ✅ | ✅ async iterator |
| Search / playlists / subtitles | ✅ | ✅ | ✅ including autocomplete |
| **Channel stalking** | ✅ | ❌ | ✅ **metadata + videos/shorts/lives with pagination** |
| Termux (Android) | ⚠️ heavy binary | ✅ | ✅ **environment detection + native paths** |
| Diagnostics | ⚠️ `--verbose` | ❌ | ✅ `ytphoenix doctor` |
| Dependencies | Python + libs | 0 | **0** (Node ≥ 20 only) |

> **Cookie:** on datacenter IPs YouTube requires a logged-in session. Export your cookies (`SAPISID`) to a Netscape-format `cookies.txt` and set `YTDL_COOKIE_FILE`. On residential IPs it works without.

## Install

```bash
git clone https://github.com/eduhdev021/ytphoenix.git
cd ytphoenix
npm install        # devDependencies only (typescript)
npm run build
npm link           # optional: global CLI
ytphoenix doctor
```

## Quick start

```js
import { Ytdl } from 'ytphoenix';              // ESM
// const { Ytdl } = require('ytphoenix');     // or CommonJS — same package!

const ytdl = new Ytdl({ client: 'tv' });    // identity: tv | web_creator | mweb...
const info = await ytdl.getInfo('https://www.youtube.com/watch?v=...');

ytdl.download(url).pipe(fs.createWriteStream('video.mp4'));     // classic stream
ytdl.downloadFromInfo(info, { parallel: 8 });                   // constant memory

await ytdl.mux(url, { output: 'movie.mp4', parallel: 4 });      // overlapping downloads + ffmpeg
await ytdl.audio(url, { format: 'mp3', bitrate: '192k' });      // mp3/m4a/opus/wav/flac
await ytdl.clip(url, { start: 60, duration: 30 });              // stream-copy clip

console.log(ytdl.client);             // fixed client of this instance
console.log(await ytdl.doctor());     // full diagnostics
```

### CLI

```text
ytphoenix download <url> -o video.mp4 -p 8    # parallel, 8 connections
ytphoenix download <url> -m                   # mux video+audio (ffmpeg)
ytphoenix download <url> --mp3                # extract audio
ytphoenix download <url> --clip 60,30         # 30s clip @1:00
ytphoenix info|formats|search|playlist|subs|live <target>
ytphoenix channel @NASA [--tab videos|shorts|live] [--sort latest|popular|oldest] [--json]  # channel stalking
ytphoenix clients [--client tv]               # identities + live test
ytphoenix doctor                              # full diagnostics
```

### Client selection (no automatic rotation)

YouTube builds your IP's reputation from the identities it sees — **switching clients on the same IP tarnishes the IP**. So there's no rotation: you pick **one** identity and keep it, like a real device. The options (`tv`, `web_creator`, `mweb`…) are live-validated; the `clients` command lists them all with a real test.

```js
const ytdl = new Ytdl({ client: 'web_creator' }); // per instance
// or: export YTDL_CLIENT=web_creator             // per environment
```

Details in [`docs/clients.md`](docs/clients.md) *(PT-BR)*.

### How player self-adaptation works

YouTube renames functions and swaps `base.js` obfuscation on every update (we watched `Ka/La/jx` → XOR dispatchers → `Ja/qf` within a week). ytphoenix **doesn't chase names**: it runs the current player in a `vm` sandbox, finds the URL class **structurally** (prototype with `set`/`get`/`clone` + one extra method) and **behaviorally validates** that its constructor resolves the `n` parameter. Next rename, ytphoenix finds it on its own. Details in [`docs/`](docs/).

## Termux (Android)

```bash
pkg install nodejs ffmpeg
git clone https://github.com/eduhdev021/ytphoenix.git && cd ytphoenix
npm install && npm run build
node dist/bin/ytdl.js download "URL" -m -o ~/storage/downloads/movie.mp4
```

ytphoenix detects Termux automatically: uses `$PREFIX/tmp`, finds ffmpeg in `$PREFIX/bin`, and `doctor` shows shared storage.

## Docs

- [`docs/architecture.md`](docs/architecture.md) — layered architecture, InnerTube flow, base.js sandbox *(PT-BR)*
- [`docs/clients.md`](docs/clients.md) — InnerTube identities: how to choose, when to switch *(PT-BR)*
- [`docs/termux.md`](docs/termux.md) — Android/Termux setup *(PT-BR)*
- [`docs/api.md`](docs/api.md) — full API reference *(PT-BR)*
- [`examples/`](examples/) — ready-to-run snippets

## Tests

```bash
npm test                    # unit (no network): client selection, exports, dual ESM/CJS
npm run test:e2e            # real network: getInfo, download, mux, MP3, clip (needs cookies.txt)
npm run test:e2e:clients    # real network: live clients + download via require()
```

## Honest limitations

- **Per-IP** throttling (common in datacenters) can't be broken by any client — a residential IP/proxy is the real fix. Switching identities on the same IP only worsens your reputation.
- YouTube may require PO tokens for some clients at any time; the `clients` command shows each one's live status.
- DRM-protected video is not supported (and never will be).

## License

[MIT](LICENSE) © Eduh Develop

> ⚠️ **Responsible use:** only download content you own or are allowed to. Respect YouTube's Terms of Service and copyright.
