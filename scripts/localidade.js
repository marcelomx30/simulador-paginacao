#!/usr/bin/env node
/*
 * Experimento de localidade de referência: compara duas cadeias sintéticas com
 * o mesmo tamanho e o mesmo universo de páginas, uma sem e outra com
 * localidade. A semente é fixa, então os números se repetem a cada execução.
 *
 *   node scripts/localidade.js
 */
'use strict';

const { ALGORITHMS } = require('../src/policies.js');
const { Simulator } = require('../src/simulator.js');

const LENGTH = 20000;
const PAGES = 50;
const PHASE = 1000; // referências até o conjunto de trabalho mudar
const WORKING_SET = 8;
const INSIDE = 0.95; // chance de o acesso cair no conjunto de trabalho

/** Gerador pseudoaleatório mulberry32 (Math.random não aceita semente). */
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

function generate(local) {
  const next = random(2026);
  const anyPage = () => Math.floor(next() * PAGES);
  return Array.from({ length: LENGTH }, (_, i) => {
    let page = anyPage();
    if (local && next() < INSIDE) {
      // Janela de páginas vizinhas que salta a cada fase.
      const base = (Math.floor(i / PHASE) * 13) % PAGES;
      page = (base + Math.floor(next() * WORKING_SET)) % PAGES;
    }
    return { page, write: false };
  });
}

const names = Object.keys(ALGORITHMS);
for (const local of [false, true]) {
  const references = generate(local);
  console.log(`\n${local ? 'Com' : 'Sem'} localidade (taxa de faltas)\n`);
  console.log(`| Frames | ${names.map((name) => ALGORITHMS[name].label).join(' | ')} |`);
  console.log(`|---:|${names.map(() => '---:').join('|')}|`);
  for (const frameCount of [5, 10, 20]) {
    const cells = names.map((algorithm) => {
      const s = new Simulator({ references, frameCount, algorithm }).run();
      return `${s.faultRate.toFixed(1)}%`;
    });
    console.log(`| ${frameCount} | ${cells.join(' | ')} |`);
  }
}
