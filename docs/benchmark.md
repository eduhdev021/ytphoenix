# Benchmark de velocidade

Medido em 2026-12-08 no sandbox deste projeto (IP de **datacenter** + cookie de
sessão logada), cliente `tv`, vídeo Big Buck Bunny 1080p (`aqz-KE-bpKQ`),
200 MB por teste, 3 rodadas. Reproduza com `node scripts/benchmark.mjs`
(dados brutos em `scripts/benchmark-results.json`).

## Sequencial vs paralelo (cliente `tv`)

| Configuração | Média | Mín–Máx |
| --- | --- | --- |
| **sequencial (p=1)** | **47,3 MB/s** | 41,0–51,6 |
| paralelo p=4 | 15,5 MB/s | 15,4–15,6 |
| paralelo p=8 | 26,3 MB/s | 26,0–26,5 |
| paralelo p=16 | 38,1 MB/s | 37,0–39,5 |
| mux 1080p (vídeo+áudio sobrepostos) | 29,6 MB/s | 29,3–29,8 |

≈ 380–410 Mbps no pico (p=1), ~300 Mbps no p=16.

## A curva em U do `parallel` (contraintuitivo, mas consistente)

**p=1 (47 MB/s) > p=16 (38) > p=8 (26) > p=4 (15)**. Não é bug: o googlevideo
aplica **throttle por conexão** — cada conexão extra sozinha anda mais devagar,
e a partir de ~4 conexões o ganho de paralelismo não compensa a penalização
por fluxo. Com 16 conexões o total volta a subir (16 fluxos lentos > 1 fluxo
rápido), mas ainda perde do sequencial.

Recomendação prática:

- **Default `p=1` (sequencial) é a melhor escolha na maioria dos casos** —
  mais rápido E mais gentil com a reputação do IP (uma conexão parece um
  player de TV de verdade).
- Use `p=16` só quando a velocidade de uma única conexão cair muito
  (throttle pesado) — 16 fluxos são mais lentos individualmente mas o total
  se recupera.
- Evite `p=4`/`p=8` (pior dos dois mundos neste ambiente).

Em IP residencial a curva pode ser diferente (menos throttle por conexão) —
rode o benchmark no seu ambiente antes de decidir.

## Por cliente (p=8, IP de datacenter)

| Cliente | Resultado |
| --- | --- |
| `tv` | ✅ 26,3 MB/s |
| `web_creator` | ❌ bloqueado no meio do download (403 após alguns MB — fragilidade do Studio em IP sujo) |
| `mweb` | ❌ sem formato utilizável (URLs cifradas; decipher não resolveu no player atual) |
| `android` | ❌ `LOGIN_REQUIRED` no datacenter (ver abaixo) |

O `web_creator` entrega `getInfo` perfeitamente (33 formatos com URL), mas o
**download** dele é interrompido por 403 neste IP — mais um sinal de que a
saída de datacenter é o gargalo, não o módulo.

## Cliente `android` — por que só em IP residencial

O request ANDROID bem-formado (sem `Origin` de browser, sem `Authorization`
WEB) recebe `LOGIN_REQUIRED / "Sign in to confirm you're not a bot"` de IP de
datacenter. O app oficial do Android no celular real nunca vê essa tela porque
carrega **attestation do Play Services** ligada ao dispositivo — coisa que um
IP de datacenter não tem como apresentar.

Hipótese (não validada daqui — não temos IP residencial): rodando no **Termux
do seu celular, em Wi-Fi de casa**, o IP é residencial e o YouTube tende a
aceitar o ANDROID sem PO token. Teste:

```bash
pkg install nodejs git
git clone https://github.com/eduhdev021/ytphoenix.git && cd ytphoenix
npm install && npm run build
node -e "new (require('./dist/cjs/src/index.js').Ytdl)({client:'android'}).getInfo('https://www.youtube.com/watch?v=aqz-KE-bpKQ').then(i => console.log('ANDROID OK:', i.formats.length, 'formatos')).catch(e => console.log('falhou:', e.message.slice(0,120)))"
```

Se funcionar, `android` vira uma boa opção residencial (URLs diretas, sem
player.js). Se ainda pedir login, o YouTube passou a exigir PO token também
residencial — aí `tv` continua sendo a escolha.

## Metodologia

- `downloadFromInfo` com `range` de 200 MB do melhor formato videoonly 1080p;
- aquecimento de rede ignorado (cada teste abre conexões novas);
- 3 rodadas completas em janela de ~30 min (variância baixa: p=4 variou 0,2 MB/s).
