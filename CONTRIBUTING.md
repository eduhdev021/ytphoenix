# Contribuindo

- Bugs de cliente/player: antes de abrir PR, rode `node dist/bin/ytdl.js doctor`
  e cole a saída na issue — ela mostra qual camada do solver venceu.
- O pool de clientes em `src/clients.ts` foi validado ao vivo; mudanças ali
  precisam de evidência (saida do probe/doctor).
- Testes: `npm test` (sem rede) deve passar sempre; E2Es de rede são
  best-effort (o YouTube muda de humor).
- Código em TypeScript strict, zero dependências em runtime.
- Respeite o estilo dos arquivos existentes (comentários em PT-BR).
