/* Regras de simulação do enunciado, uma a uma, em traços pequenos. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Simulator } = require('../src/simulator.js');
const { createPolicy } = require('../src/policies.js');
const { ALL, refs, run } = require('./helpers.js');

const victims = (results) => results.filter((r) => r.evicted).map((r) => r.evicted.page);

/** Simulador parado após `steps` referências. */
function after(algorithm, frameCount, trace, steps) {
  const simulator = new Simulator({ algorithm, frameCount, references: refs(trace) });
  for (let i = 0; i < steps; i++) simulator.next();
  return simulator;
}

for (const algorithm of ALL) {
  test(`${algorithm}: páginas novas ocupam o menor frame livre, sem evicção`, () => {
    const { results, simulator, pages } = run(algorithm, 5, refs('9 8 9 7'));
    assert.deepEqual(results.map((r) => r.frameId), [0, 1, 0, 2]);
    assert.deepEqual(pages, [9, 8, 7, null, null]);
    assert.equal(simulator.evictions, 0);
  });

  test(`${algorithm}: com 1 frame toda página diferente causa evicção`, () => {
    const { simulator, pages } = run(algorithm, 1, refs('1 1 2 2 1 3'));
    assert.deepEqual([simulator.faults, simulator.evictions], [4, 3]);
    assert.deepEqual(pages, [3]);
  });

  test(`${algorithm}: página modificada conta escrita só ao ser removida`, () => {
    // Escrita e depois remoção: 1 escrita em disco.
    assert.equal(run(algorithm, 1, refs('1W 2')).simulator.diskWrites, 1);
    // Modificada que continua residente no fim não é contada.
    assert.equal(run(algorithm, 1, refs('1 2W')).simulator.diskWrites, 0);
    // Leitura posterior não limpa o bit M.
    assert.equal(run(algorithm, 1, refs('1W 1 2')).simulator.diskWrites, 1);
    // Escrita em um acerto também modifica.
    assert.equal(run(algorithm, 1, refs('1 1W 2')).simulator.diskWrites, 1);
    // Recarregada por leitura, a página volta limpa.
    assert.equal(run(algorithm, 1, refs('1W 2 1 3')).simulator.diskWrites, 1);
  });

  test(`${algorithm}: traço vazio`, () => {
    const { simulator } = run(algorithm, 3, []);
    assert.deepEqual([simulator.faults, simulator.faultRate], [0, 0]);
  });
}

test('FIFO ignora acessos posteriores à carga', () => {
  assert.deepEqual(victims(run('fifo', 2, refs('1 2 1 1 3')).results), [1]);
});

test('LRU remove o acesso mais antigo', () => {
  assert.deepEqual(victims(run('lru', 2, refs('1 2 1 3')).results), [2]);
});

test('Ótimo prefere quem nunca mais será usada', () => {
  // 2 não volta; 1 volta só no fim.
  assert.deepEqual(victims(run('opt', 2, refs('1 2 3 3 3 1')).results), [2]);
});

test('Ótimo: empate entre páginas sem próximo uso sai a carga mais antiga', () => {
  // Frame 0 é reocupado por 3, então a carga mais antiga (2) está no frame 1.
  const { results } = run('opt', 2, refs('1 2 2 3 4'));
  assert.deepEqual(victims(results), [1, 2]);
});

test('Clock: ponteiro começa no frame 0 e só se move em evicções', () => {
  assert.equal(after('clock', 3, '1 2 3 1 2', 5).policy.hand, 0);
  const full = after('clock', 3, '1 2 3 4', 4);
  assert.equal(full.policy.hand, 1);
  assert.deepEqual(full.frames.map((f) => [f.page, f.referenced]), [[4, 1], [2, 0], [3, 0]]);
});

test('Clock: acesso dá segunda chance', () => {
  // Após carregar 4, o acesso a 2 repõe R=1; a próxima vítima é 3.
  assert.deepEqual(victims(run('clock', 3, refs('1 2 3 4 2 5')).results), [1, 3]);
});

test('Clock não usa a regra de carga mais antiga: segue o ponteiro', () => {
  const { results } = run('clock', 3, refs('1 2 3 4 2 3 5'));
  // Todos com R=1 quando 5 chega: volta completa e sai o frame do ponteiro.
  assert.deepEqual(victims(results), [1, 2]);
});

test('NRU zera os bits R somente depois da 4ª, 8ª, ... referência', () => {
  const trace = '1 2W 3 1 2 3 1 2 3';
  const bits = (steps) => after('nru', 3, trace, steps).frames.map((f) => f.referenced);
  assert.deepEqual(bits(3), [1, 1, 1]);
  assert.deepEqual(bits(4), [0, 0, 0]);
  assert.deepEqual(bits(5), [0, 1, 0]);
  assert.deepEqual(bits(8), [0, 0, 0]);
  // M não é zerado junto.
  assert.deepEqual(after('nru', 3, trace, 8).frames.map((f) => f.modified), [0, 1, 0]);
  const { results } = run('nru', 3, refs(trace));
  assert.deepEqual(results.filter((r) => r.bitsReset).map((r) => r.step), [4, 8]);
});

test('NRU: o zeramento do passo 4 não afeta a escolha feita no próprio passo 4', () => {
  // No passo 4 todas têm R=1; classes: 1 -> 3, 2 -> 2, 3 -> 3. Sai a 2.
  assert.deepEqual(victims(run('nru', 3, refs('1W 2 3W 4')).results), [2]);
});

test('NRU: a classe 2·R+M decide (R=0,M=1 sai antes de R=1,M=0)', () => {
  // Após o passo 4: 1 (M=1) e 2 com R=0. O passo 5 acessa 2 (classe 2).
  assert.deepEqual(victims(run('nru', 2, refs('1W 2 2 2 2 3')).results), [1]);
});

test('apenas o NRU zera bits R periodicamente', () => {
  const frames = after('clock', 3, '1 2 3 1 2', 4).frames;
  assert.deepEqual(frames.map((f) => f.referenced), [1, 1, 1]);
});

test('LFU remove o menor contador e MFU o maior', () => {
  assert.deepEqual(victims(run('lfu', 2, refs('1 1 2 3')).results), [2]);
  assert.deepEqual(victims(run('mfu', 2, refs('1 1 2 3')).results), [1]);
});

test('LFU/MFU: contador volta a zero quando a página é removida', () => {
  // 1 acumula 3 acessos, é removida pelo MFU e volta com contador 1.
  const simulator = after('mfu', 2, '1 1 1 2 3 1', 6);
  assert.equal(simulator.frames.find((f) => f.page === 1).count, 1);
});

for (const algorithm of ['fifo', 'nru', 'lfu', 'mfu']) {
  test(`${algorithm}: no empate sai a carga mais antiga, mesmo fora do frame 0`, () => {
    // Com 1 acesso cada, 10 sai primeiro (frame 0) e 30 entra nele; no empate
    // seguinte a mais antiga é 20, no frame 1.
    assert.deepEqual(victims(run(algorithm, 2, refs('10 20 30 40')).results), [10, 20]);
  });
}

test('parâmetros inválidos do simulador', () => {
  for (const frameCount of [0, -1, 1.5, NaN, '3']) {
    assert.throws(() => new Simulator({ algorithm: 'fifo', frameCount, references: [] }), RangeError);
  }
  for (const name of ['abc', 'toString', '__proto__', '']) {
    assert.throws(() => createPolicy(name, []), RangeError);
  }
});
