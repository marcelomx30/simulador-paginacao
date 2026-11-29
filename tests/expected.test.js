/* Confere todas as tabelas de resultados esperados do enunciado. */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ALL, loadTrace, run } = require('./helpers.js');

// Faltas de página: { frames: { algoritmo: faltas } }
const FAULTS = {
  'silberschatz2001.trace': {
    3: { fifo: 15, lru: 12, opt: 9, clock: 14, nru: 10, lfu: 13, mfu: 15 },
    4: { fifo: 10, lru: 8, opt: 8, clock: 9, nru: 9, lfu: 9, mfu: 12 },
  },
  'belady.trace': {
    3: { fifo: 9, lru: 10, opt: 7 },
    4: { fifo: 10, lru: 8, opt: 6 },
  },
};

for (const [name, table] of Object.entries(FAULTS)) {
  for (const [frames, expected] of Object.entries(table)) {
    for (const [algorithm, faults] of Object.entries(expected)) {
      test(`${name}, ${frames} frames, ${algorithm}: ${faults} faltas`, () => {
        const { simulator } = run(algorithm, Number(frames), loadTrace(name));
        assert.equal(simulator.faults, faults);
        assert.equal(simulator.evictions, faults - Number(frames));
        assert.equal(simulator.diskWrites, 0); // traço só com leituras
      });
    }
  }
}

// escritas.trace, 3 frames: [faltas, evicções, escritas em disco]
const WRITES = { fifo: [6, 3, 3], lru: [9, 6, 3], clock: [8, 5, 3], nru: [9, 6, 2] };

for (const [algorithm, expected] of Object.entries(WRITES)) {
  test(`escritas.trace, 3 frames, ${algorithm}: ${expected.join('/')}`, () => {
    const { simulator } = run(algorithm, 3, loadTrace('escritas.trace'));
    assert.deepEqual(
      [simulator.faults, simulator.evictions, simulator.diskWrites],
      expected,
    );
  });
}

test('conjunto residente final do exemplo LRU: frames 0,1,2 = páginas 1,0,7', () => {
  const { simulator, pages } = run('lru', 3, loadTrace('silberschatz2001.trace'));
  assert.deepEqual(pages, [1, 0, 7]);
  assert.equal(simulator.faultRate.toFixed(2), '60.00');
});

// Afirmações do documento de decisões sobre a anomalia de Belady.
const ANOMALIES = [
  // [algoritmo, arquivo, frames menor, faltas, frames maior, faltas]
  ['fifo', 'belady.trace', 3, 9, 4, 10],
  ['clock', 'belady.trace', 3, 9, 4, 10],
  ['mfu', 'belady.trace', 3, 9, 4, 10],
  ['clock', 'analise/anomalia-clock.trace', 4, 7, 5, 8],
  ['nru', 'analise/anomalia-nru.trace', 3, 10, 4, 11],
  ['lfu', 'analise/anomalia-lfu.trace', 2, 7, 3, 8],
  ['mfu', 'analise/anomalia-mfu.trace', 2, 5, 3, 6],
];

for (const [algorithm, name, few, fewFaults, many, manyFaults] of ANOMALIES) {
  test(`anomalia de Belady: ${algorithm} em ${name}`, () => {
    assert.equal(run(algorithm, few, loadTrace(name)).simulator.faults, fewFaults);
    assert.equal(run(algorithm, many, loadTrace(name)).simulator.faults, manyFaults);
  });
}

test('só FIFO, Clock e MFU apresentam anomalia nos dois traços principais (1 a 7 frames)', () => {
  const found = new Set();
  for (const name of ['silberschatz2001.trace', 'belady.trace']) {
    for (const algorithm of ALL) {
      const faults = [1, 2, 3, 4, 5, 6, 7]
        .map((frames) => run(algorithm, frames, loadTrace(name)).simulator.faults);
      if (faults.some((value, i) => i > 0 && value > faults[i - 1])) found.add(`${algorithm} ${name}`);
    }
  }
  assert.deepEqual([...found], ['fifo belady.trace', 'clock belady.trace', 'mfu belady.trace']);
});
