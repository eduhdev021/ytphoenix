# Termux (Android)

O ytphoenix roda nativo no Android via [Termux](https://termux.dev) — sem Python, sem binários pesados, só Node.

## Instalação

```bash
# 1. Termux do F-Droid (a versão da Play Store está desatualizada)
# 2. dependências
pkg update
pkg install nodejs ffmpeg git

# 3. clone e build
git clone https://github.com/eduhdev021/ytphoenix.git
cd ytphoenix
npm install && npm run build

# 4. (opcional) acesso ao armazenamento compartilhado
termux-setup-storage
```

## Uso

```bash
# saída direto na pasta Downloads do celular
node dist/bin/ytdl.js download "URL" -m -o ~/storage/downloads/filme.mp4 -p 4

# MP3
node dist/bin/ytdl.js download "URL" --mp3 -o ~/storage/downloads/musica.mp3

# diagnóstico (mostra o ambiente Termux detectado)
node dist/bin/ytdl.js doctor
```

CLI global (opcional):

```bash
npm link
ytphoenix download "URL" -m
```

## O que o ytphoenix detecta sozinho

| Detecção | Efeito |
| --- | --- |
| `TERMUX_VERSION` / `PREFIX` contendo `com.termux` / `platform === 'android'` | modo Termux |
| ffmpeg em `$PREFIX/bin/ffmpeg` (ou override em `YTDL_FFMPEG_PATH`) | resolve o binário |
| temporários em `$PREFIX/tmp` (criado se necessário) | `os.tmpdir()` do Android aponta para path inacessível |
| `~/storage/shared` | mostrado no `doctor` como storage compartilhado |

Erros de ffmpeg no Termux trazem a dica: `pkg install ffmpeg`.

## Cookie no celular

Em IP mobile o YouTube costuma liberar sem cookie. Se pedir ("Sign in to confirm you're not a bot"):

1. exporte os cookies do YouTube logado no PC (extensão tipo "Get cookies.txt", formato Netscape);
2. copie para o celular: `termux-storage-copy-in cookies.txt ~/cookies.txt`
3. `export YTDL_COOKIE_FILE=~/cookies.txt`

## Dicas de desempenho

- `-p 4` já aproveita bem redes mobile; mais conexões podem ativar throttle por IP;
- MP3/opus (`--mp3`) economiza bateria e espaço vs. vídeo;
- vídeos grandes: o download paralelo usa **memória constante** (spill em disco), então 1–2 GB rodam tranquilo com 4–8 conexões.
