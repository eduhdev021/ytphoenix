// Testes unitários (sem rede): ClientRotation, ThrottleDetector, detectEnvironment.
import assert from 'node:assert/strict';
import { ClientRotation, ThrottleDetector } from '../dist/src/rotation.js';
import { detectEnvironment } from '../dist/src/ffmpeg.js';
import { CLIENTS } from '../dist/src/clients.js';

let passed = 0;
const ok = (fn, label) => {
  try { fn(); passed++; console.log(`PASS  ${label}`); }
  catch (e) { console.log(`FAIL  ${label}: ${e.message}`); process.exitCode = 1; }
};

console.log('== ytphoenix unit tests ==\n');

// --- ClientRotation ---
ok(() => {
  const r = new ClientRotation();
  assert.ok(r.clients.length >= 3, 'pool default tem 3+ clientes');
  assert.ok(r.clients.includes('tv'));
}, 'pool default inclui clientes validados');

ok(() => {
  const r = new ClientRotation();
  const pick = r.pick();
  assert.ok(typeof pick === 'string' && r.clients.includes(pick));
}, 'pick() devolve cliente do pool');

ok(() => {
  const r = new ClientRotation();
  // tv falha 2x com 403 → score cai + cooldown
  r.recordFailure('tv', 403);
  r.recordFailure('tv', 403);
  const report = r.report().find(h => h.key === 'tv');
  assert.ok(report.score < 50, `score caiu: ${report.score}`);
  assert.ok(report.cooldownUntil > Date.now(), 'cooldown ativo');
  // pick não escolhe tv enquanto esfria (outros disponíveis)
  for (let i = 0; i < 5; i++) {
    assert.notEqual(r.pick(), 'tv', 'tv em cooldown não é escolhido');
  }
}, 'falhas 403 penalizam e ativam cooldown');

ok(() => {
  const r = new ClientRotation();
  // sucesso com boa velocidade sobe o score
  for (let i = 0; i < 10; i++) r.recordSuccess('web_creator', { mbps: 10 });
  const report = r.report().find(h => h.key === 'web_creator');
  assert.ok(report.score > 60, `score subiu: ${report.score}`);
  assert.equal(report.lastMbps, 10);
}, 'sucessos com velocidade sobem score');

ok(() => {
  const r = new ClientRotation();
  // todos em cooldown → pick ainda devolve alguém (não falha)
  for (const c of r.clients) { r.recordFailure(c, 403); r.recordFailure(c, 403); }
  assert.ok(r.clients.includes(r.pick()));
}, 'pool todo em cooldown ainda devolve um cliente');

ok(() => {
  const r = new ClientRotation({ clients: ['tv', 'web_creator'] });
  assert.deepEqual(r.clients, ['tv', 'web_creator']);
  r.disable('tv');
  assert.deepEqual(r.clients, ['web_creator']);
}, 'disable remove cliente do pool');

ok(() => {
  const r = new ClientRotation();
  r.recordFailure('tv', 403);
  r.reset();
  const report = r.report().find(h => h.key === 'tv');
  assert.equal(report.score, 50);
  assert.equal(report.failures, 0);
}, 'reset limpa histórico');

// --- ThrottleDetector ---
ok(() => {
  const d = new ThrottleDetector(1.5, 60_000);
  assert.equal(d.sample(0.5), false, 'poucas amostras = sem verdict');
  assert.equal(d.sample(0.3), false);
  assert.equal(d.sample(0.2), true, 'queda sustentada = throttle');
}, 'ThrottleDetector detecta queda sustentada');

ok(() => {
  const d = new ThrottleDetector(1.5, 60_000);
  // o pico 5 entra nas 3 recentes quando a amostra chega: [5, 0.3, 0.2] média 1.83 > 1.5
  assert.equal(d.sample(5), false);
  assert.equal(d.sample(0.3), false);
  assert.equal(d.sample(0.2), false, 'pico na janela recente inibe verdict');
  // próxima janela [0.3, 0.2, 0.1]: queda sustentada
  assert.equal(d.sample(0.1), true, 'após pico sair da janela, detecta');
}, 'ThrottleDetector ignora picos isolados');

// --- detectEnvironment ---
ok(() => {
  const env = detectEnvironment();
  assert.equal(env.termux, false, 'sandbox não é termux');
  assert.ok(env.ffmpegCandidates.includes('ffmpeg'));
}, 'detectEnvironment no desktop');

ok(() => {
  // simula Termux via env
  process.env.TERMUX_VERSION = '0.118';
  process.env.PREFIX = '/data/data/com.termux/files/usr';
  const env = detectEnvironment();
  assert.equal(env.termux, true);
  assert.ok(env.ffmpegCandidates.includes('/data/data/com.termux/files/usr/bin/ffmpeg'));
  assert.ok(env.tmpDir?.includes('com.termux'));
  delete process.env.TERMUX_VERSION;
  delete process.env.PREFIX;
}, 'detectEnvironment reconhece Termux');

// --- CLIENTS ---
ok(() => {
  assert.ok(CLIENTS.tv.directUrls === true);
  assert.ok(CLIENTS.web_creator.directUrls === true);
  assert.equal(CLIENTS.tv.name, 'TVHTML5');
  assert.equal(CLIENTS.web.nameId, 1);
}, 'definições de clientes consistentes');

console.log(`\n${process.exitCode ? '>>> FALHAS <<<' : `>>> ${passed} testes OK <<<`}`);
