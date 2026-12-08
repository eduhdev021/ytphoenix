# Clientes InnerTube (escolha de identidade)

O ytphoenix fala com a API privada InnerTube do YouTube. Cada **cliente** é uma
identidade de app oficial (TV Samsung, Studio, mobile web…) com seu próprio
fingerprint: `clientName`, `clientVersion`, User-Agent e contexto de device.

**Por que ESCOLHER e não rotacionar:** o YouTube constrói a reputação do seu IP
a partir do comportamento das identidades que ele vê. Ficar trocando de cliente
no mesmo IP — pior ainda, em resposta a bloqueio — é um sinal claro de
automação e **mancha o IP para todas as identidades**. A abordagem do ytphoenix
é o oposto: você adota **uma** identidade e mantém o comportamento de um
aparelho real.

## Identidades disponíveis

Testadas ao vivo (dez/2026, IP de datacenter + cookie logado):

| Identidade | clientName | nameId | Estado ao vivo | Uso |
| --- | --- | --- | --- | --- |
| `tv` | TVHTML5 (Samsung Tizen) | 7 | ✅ 42 formatos com URL direta | **recomendado** (default) |
| `web_creator` | WEB_CREATOR (Studio) | 62 | ✅ 32 formatos com URL direta | exige cookie |
| `mweb` | MWEB (mobile web) | 2 | ⚠️ formatos cifrados | reserva — decipher não resolveu no player de dez/2026 |
| `web_embedded` | WEB_EMBEDDED_PLAYER | 56 | ⚠️ depende do vídeo | reserva |
| `web` | WEB | 1 | ❌ playback SABR-only | só metadados (interno) |
| `tv_lg` | TVHTML5 (LG WebOS) | 7 | ❌ "page needs to be reloaded" | não recomendado |
| `android` | ANDROID (app oficial) | 3 | ⚠️ `LOGIN_REQUIRED` no datacenter | **experimental** — teste no Termux/IP residencial |

`ios` foi testado e rejeitado (bind de conta/attest) e não está no pacote.

## Como escolher

```js
import { Ytdl } from 'ytphoenix';            // ESM
// const { Ytdl } = require('ytphoenix');    // CommonJS — mesmo pacote!

// 1) na instância (preferido)
const ytdl = new Ytdl({ client: 'web_creator' });

// 2) via ambiente (default para o processo todo)
process.env.YTDL_CLIENT = 'web_creator';
// ou no shell: export YTDL_CLIENT=web_creator

// 3) CLI
// ytphoenix download <url> --client web_creator
```

Precedência: opção `client` > `YTDL_CLIENT` > `clients[0]` (default `tv`).
O cliente é **fixo por instância** — não há troca automática. Instâncias
diferentes podem usar clientes diferentes, se você souber o que está fazendo.

```js
new Ytdl({ client: 'nao-existe' });
// YtdlError: Cliente desconhecido: "nao-existe". Disponíveis: tv, tv_lg, web_creator, ...
```

## Descobrindo identidades

```bash
ytphoenix clients              # tabela de identidades + teste ao vivo da escolhida
ytphoenix clients --client tv  # testa outra
```

Saída (dez/2026):

```text
identidade     nameId  clientName             descrição
← tv            7       TVHTML5                TV Samsung Tizen — melhor: 41 formatos com URL direta
  tv_lg         7       TVHTML5                TV LG WebOS — rejeitado ao vivo ("page needs to be reloaded")
  web_creator   62      WEB_CREATOR            YouTube Studio — 32 formatos com URL direta (exige cookie)
  web_embedded  56      WEB_EMBEDDED_PLAYER    player embutido — reserva
  mweb          2       MWEB                   mobile web — 41 formatos cifrados (decipher legado)
  web           1       WEB                    web puro — só metadados (playback SABR-only)
```

O `doctor` também mostra o cliente em uso.

## Quando trocar de cliente

Troque **por decisão sua, uma vez**, não como reação a bloqueio:

- `tv` parou de entregar URL direta após um update do YouTube → valide com
  `ytphoenix clients` e considere `web_creator`;
- você tem cookie de uma conta gerenciando o Studio → `web_creator`
  (fragilidade: o *download* dele tomou 403 em IP de datacenter no benchmark
  de dez/2026 — ver [`benchmark.md`](benchmark.md));
- seu uso é só metadados/busca → qualquer cliente serve.

### `android` (experimental)

O request ANDROID bem-formado é rejeitado com `LOGIN_REQUIRED` em IP de
datacenter: o app real carrega attestation do Play Services que o datacenter
não tem. A hipótese é que **no Termux, em IP residencial (Wi-Fi de casa)**,
seja aceito. Como testar está em [`benchmark.md`](benchmark.md#cliente-android--por-que-só-em-ip-residencial).
Detalhe técnico: app nativo não envia `Origin` nem `Authorization` de sessão
WEB — o módulo já trata isso (`isNativeApp` / `acceptsCookie`).

Se a sua instância começou a tomar 403/429/"sign in to confirm", o problema é a
reputação do **IP** (ou cookie ausente) — trocar de cliente no mesmo IP só
piora. Veja [`README.md`](../README.md#limitações-honestas).
