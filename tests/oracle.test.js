/*
 * Comparação com uma segunda implementação, escrita de propósito de outro modo:
 * ela não mantém contadores, mas recalcula tudo olhando o histórico do traço.
 * Também confere o Ótimo contra uma busca exaustiva.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Replay } = require('../src/replay.js');
const { Simulator } = require('../src/simulator.js');
const { ALL, run, random, randomTrace } = require('./helpers.js');

function reference(algorithm, frameCount, trace) {
  const memory = Array(frameCount).fill(null); // { page, since }
  const clockBit = Array(frameCount).fill(false);
  let hand = 0;
  let faults = 0;
  let evictions = 0;
  let diskWrites = 0;
  const log = [];

  trace.forEach(({ page }, now) => {
    let slot = memory.findIndex((entry) => entry && entry.page === page);
    const hit = slot >= 0;
    let removed = null;
    if (!hit) {
      faults++;
      slot = memory.indexOf(null);
      if (slot < 0) {
        // Dados derivados do histórico anterior ao instante atual.
        const accesses = (e) => trace.slice(e.since, now).filter((r) => r.page === e.page);
        const lastUse = (e) => trace.slice(0, now).map((r) => r.page).lastIndexOf(e.page);
        const nextUse = (e) => {
          const found = trace.findIndex((r, i) => i > now && r.page === e.page);
          return found < 0 ? 1e9 : found;
        };
        const resetAt = Math.floor(now / 4) * 4; // referências antes do último zeramento
        const nru = (e) => {
          const r = trace.slice(Math.max(e.since, resetAt), now).some((x) => x.page === e.page);
          const m = accesses(e).some((x) => x.write);
          return (r ? 2 : 0) + (m ? 1 : 0);
        };
        const key = {
          fifo: (e) => e.since,
          lru: lastUse,
          opt: (e) => -nextUse(e),
          nru,
          lfu: (e) => accesses(e).length,
          mfu: (e) => -accesses(e).length,
        }[algorithm];

        if (algorithm === 'clock') {
          while (clockBit[hand]) {
            clockBit[hand] = false;
            hand = (hand + 1) % frameCount;
          }
          slot = hand;
          hand = (hand + 1) % frameCount;
        } else {
          const ordered = [...memory].sort((a, b) => key(a) - key(b) || a.since - b.since);
          slot = memory.indexOf(ordered[0]);
        }
        const old = memory[slot];
        const dirty = trace.slice(old.since, now).some((r) => r.page === old.page && r.write);
        removed = { page: old.page, dirty };
        evictions++;
        if (dirty) diskWrites++;
      }
      memory[slot] = { page, since: now };
    }
    clockBit[slot] = true;
    log.push({ hit, frameId: slot, evicted: removed });
  });

  return { faults, evictions, diskWrites, log, pages: memory.map((e) => (e ? e.page : null)) };
}

for (const algorithm of ALL) {
  test(`${algorithm}: igual à implementação de referência em 600 traços aleatórios`, () => {
    const next = random(1234);
    for (let round = 0; round < 600; round++) {
      const frames = 1 + Math.floor(next() * 6);
      const trace = randomTrace(next, 1 + Math.floor(next() * 80), 1 + Math.floor(next() * 10));
      const expected = reference(algorithm, frames, trace);
      const { simulator, results, pages } = run(algorithm, frames, trace);
      const context = `rodada ${round}, ${frames} frames`;

      assert.deepEqual(
        results.map(({ hit, frameId, evicted }) => ({ hit, frameId, evicted })),
        expected.log,
        context,
      );
      assert.deepEqual(pages, expected.pages, context);
      assert.deepEqual(
        [simulator.faults, simulator.evictions, simulator.diskWrites],
        [expected.faults, expected.evictions, expected.diskWrites],
        context,
      );
      // Invariante do enunciado: evicções = faltas - frames, quando há mais faltas.
      assert.equal(simulator.evictions, Math.max(0, simulator.faults - frames), context);
    }
  });
}

/** Menor número possível de faltas, testando todas as escolhas de vítima. */
function minimumFaults(frameCount, pages) {
  const memo = new Map();
  const solve = (index, resident) => {
    if (index === pages.length) return 0;
    const key = `${index}:${resident.join(',')}`;
    if (memo.has(key)) return memo.get(key);
    const page = pages[index];
    let best;
    if (resident.includes(page)) best = solve(index + 1, resident);
    else if (resident.length < frameCount) {
      best = 1 + solve(index + 1, [...resident, page].sort());
    } else {
      best = 1 + Math.min(...resident.map((victim) => (
        solve(index + 1, [...resident.filter((p) => p !== victim), page].sort())
      )));
    }
    memo.set(key, best);
    return best;
  };
  return solve(0, []);
}

test('Ótimo atinge o mínimo da busca exaustiva e nunca perde para os outros', () => {
  const next = random(99);
  for (let round = 0; round < 300; round++) {
    const frames = 1 + Math.floor(next() * 4);
    const trace = randomTrace(next, 18, 6);
    const best = minimumFaults(frames, trace.map((r) => r.page));
    assert.equal(run('opt', frames, trace).simulator.faults, best);
    for (const algorithm of ALL) {
      assert.ok(run(algorithm, frames, trace).simulator.faults >= best);
    }
  }
});

test('LRU e Ótimo nunca pioram com mais frames (algoritmos de pilha)', () => {
  const next = random(7);
  for (let round = 0; round < 500; round++) {
    const trace = randomTrace(next, 60, 8);
    for (const algorithm of ['lru', 'opt']) {
      let previous = Infinity;
      for (let frames = 1; frames <= 8; frames++) {
        const { faults } = run(algorithm, frames, trace).simulator;
        assert.ok(faults <= previous, `${algorithm}, rodada ${round}`);
        previous = faults;
      }
    }
  }
});

for (const algorithm of ALL) {
  test(`${algorithm}: voltar passos (Replay) devolve exatamente o mesmo estado`, () => {
    const references = randomTrace(random(5), 700, 12);
    const options = { algorithm, frameCount: 5, references };
    const simulator = new Simulator(options);
    const snapshot = (s) => ({
      frames: s.frames.map((f) => ({ ...f })),
      hand: s.policy.hand,
      totals: [s.step, s.faults, s.evictions, s.diskWrites],
    });
    const states = [{ state: snapshot(simulator), result: null }];
    simulator.run((result) => states.push({ state: snapshot(simulator), result }));

    const replay = new Replay(options);
    // Ordem de trás para frente e depois saltos repetidos no mesmo ponto.
    const order = [...states.keys()].reverse().concat([0, 700, 28, 27, 29, 27, 350, 350]);
    for (const step of order) {
      const { simulator: copy, result } = replay.stateAt(step);
      assert.deepEqual({ state: snapshot(copy), result }, states[step], `passo ${step}`);
    }
    for (const column of replay.columns(21, 40)) {
      assert.deepEqual(column.pages, states[column.step].state.frames.map((f) => f.page));
    }
    assert.deepEqual(snapshot(replay.final), states[700].state);
  });
}

test('Replay rejeita passos fora do traço e aceita intervalo vazio', () => {
  const replay = new Replay({ algorithm: 'fifo', frameCount: 1, references: [] });
  assert.equal(replay.stateAt(0).result, null);
  assert.deepEqual(replay.columns(1, 0), []);
  for (const step of [-1, 1, 0.5]) assert.throws(() => replay.stateAt(step), RangeError);
});
