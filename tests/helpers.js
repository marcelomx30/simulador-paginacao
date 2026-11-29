'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseTrace } = require('../src/trace.js');
const { Simulator } = require('../src/simulator.js');

const ROOT = path.join(__dirname, '..');
const ALL = ['fifo', 'lru', 'opt', 'clock', 'nru', 'lfu', 'mfu'];

const loadTrace = (name) => parseTrace(fs.readFileSync(path.join(ROOT, name), 'utf8'));

/** "1 2W 3" -> lista de referências (atalho para os testes). */
const refs = (compact) => compact.trim().split(/\s+/).map((item) => ({
  page: parseInt(item, 10),
  write: item.endsWith('W'),
}));

/** Executa e devolve o simulador final e os resultados de cada passo. */
function run(algorithm, frameCount, references) {
  const simulator = new Simulator({ algorithm, frameCount, references });
  const results = [];
  simulator.run((result) => results.push(result));
  return { simulator, results, pages: simulator.frames.map((frame) => frame.page) };
}

/** Gerador pseudoaleatório com semente (mulberry32): testes reproduzíveis. */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomTrace(next, length, pages, writeRatio = 0.3) {
  return Array.from({ length }, () => ({
    page: Math.floor(next() * pages),
    write: next() < writeRatio,
  }));
}

module.exports = { ROOT, ALL, loadTrace, refs, run, random, randomTrace };
