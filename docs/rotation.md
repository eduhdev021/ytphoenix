# Rotação de clientes (anti-throttle)

O YouTube aplica limites de taxa e bloqueios por **IP + cliente + sessão**. A resposta do ytphoenix não é desistir: é **trocar de identidade**.

## O pool

Clientes InnerTube **validados ao vivo** (datacenter + cookie, dez/2026):

| Cliente | nameId | Formatos | URLs | Papel no pool |
| --- | --- | --- | --- | --- |
| `tv` (TVHTML5/Samsung Tizen) | 7 | 41 | diretas | principal — melhor formato/qualidade |
| `web_creator` (Studio) | 62 | 32 | diretas | segundo — perfis de navegador |
| `mweb` (mobile web) | 2 | 41 | cifradas (decipher legado) | terceiro — variedade mobile |
| `web_embedded` | 56 | — | — | reserva |

Rejeitados nos testes: `tv_lg` ("page needs to be reloaded"), `android`/`ios` (exigem PO token/apk).

## Scores e cooldown

Cada cliente tem um score (0–100, começa em 50):

- **sucesso** +4, e bônus proporcional à velocidade medida (até +15 a >7 MB/s);
- **falha** −12, ou **−25 se 403/429** (limitação explícita);
- **2 falhas seguidas** → cooldown (5 min default): o cliente sai da rotação mas volta.

`pick()` escolhe entre os disponíveis (score ≥ 25 e fora de cooldown) o de maior score; empates próximos (≤10) alternam round-robin. Se **todos** estiverem em cooldown, o melhor score é usado mesmo assim — tentar é melhor que falhar.

## ThrottleDetector

Mede a taxa de download em MB/s e acusa **queda sustentada**: média das últimas 3 amostras abaixo do limiar (default 1.5 MB/s) sem pico isolado na janela. Uso:

```js
import { ThrottleDetector } from 'ytphoenix';

const detector = new ThrottleDetector(1.5, 15_000);
if (detector.sample(mbps)) {
  // sugere ao pool que o cliente atual está sendo limitado
}
```

## API

```js
const ytdl = new Ytdl({
  rotation: {
    clients: ['tv', 'web_creator', 'mweb'], // pool customizado
    minScore: 25,          // mínimo para ser escolhido
    cooldownAfter: 2,      // falhas seguidas → cooldown
    cooldownMs: 5 * 60_000,
    speedWeight: 0.3,      // peso da velocidade no score
  },
});
// new Ytdl({ rotation: false }) desliga

ytdl.rotationReport();  // [{ key, score, successes, failures, lastMbps, cooldownUntil }]
```

Manualmente (o mesmo motor):

```js
import { ClientRotation } from 'ytphoenix';

const rot = new ClientRotation();
rot.pick();                    // melhor cliente do momento
rot.recordSuccess('tv', { mbps: 11.2 });
rot.recordFailure('web_creator', 403);
rot.disable('mweb');           // remover do pool
rot.reset();                   // zerar histórico
```

## O que a rotação NÃO resolve

Throttle **por IP** (típico de datacenter) atinge todos os clientes igual. Nesse caso a saída real é IP residencial ou proxy — a rotação reduz a superfície de bloqueio por comportamento, mas não muda seu IP. O `doctor` mostra a velocidade observada por cliente para você diagnosticar: se todos caem junto, é o IP.
