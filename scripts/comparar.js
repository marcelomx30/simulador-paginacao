#!/usr/bin/env node
/*
 * Compara os sete algoritmos e imprime uma tabela (Markdown) por traço.
 *
 *   node scripts/comparar.js --frames 3,4 silberschatz2001.trace belady.trace
 *
 * Cada célula é "faltas"; em traços com escritas, "faltas/evicções/escritas".
 */
'use strict';

const fs = require('node:fs');
const { parseTrace } = require('../src/trace.js');
const { ALGORITHMS } = require('../src/policies.js');
const { Simulator } = require('../src/simulator.js');

const USAGE = 'Uso: node scripts/comparar.js --frames 3,4 <arquivo.trace> [...]';

function main(argv) {
  const [flag, list, ...files] = argv;
  const frameCounts = (list || '').split(',').map(Number);
  if (flag !== '--frames' || files.length === 0
    || !frameCounts.every((n) => Number.isInteger(n) && n >= 1)) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }

  for (const file of files) {
    const references = parseTrace(fs.readFileSync(file, 'utf8'));
    const hasWrites = references.some((reference) => reference.write);
    const names = Object.keys(ALGORITHMS);

    console.log(`\n${file}${hasWrites ? ' (faltas/evicções/escritas em disco)' : ' (faltas)'}\n`);
    console.log(`| Frames | ${names.map((name) => ALGORITHMS[name].label).join(' | ')} |`);
    console.log(`|---:|${names.map(() => '---:').join('|')}|`);
    for (const frameCount of frameCounts) {
      const cells = names.map((algorithm) => {
        const s = new Simulator({ references, frameCount, algorithm }).run();
        return hasWrites ? `${s.faults}/${s.evictions}/${s.diskWrites}` : String(s.faults);
      });
      console.log(`| ${frameCount} | ${cells.join(' | ')} |`);
    }
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
