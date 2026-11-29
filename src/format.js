/*
 * Saída em texto da linha de comando, no formato do enunciado.
 */
(function () {
  'use strict';

  const isNode = typeof module === 'object' && module.exports;
  const { ALGORITHMS } = isNode ? require('./policies.js') : globalThis.Pager;

  const EMPTY = '.'; // marca de frame vazio

  /** Larguras usadas para alinhar as colunas do modo verbose. */
  function verboseWidths(references) {
    let page = 1;
    for (const reference of references) page = Math.max(page, String(reference.page).length);
    return { step: Math.max(2, String(references.length).length), page };
  }

  /** Uma linha do modo verbose, com o estado dos frames após a referência. */
  function formatStep(result, frames, widths) {
    const step = String(result.step).padStart(widths.step);
    const reference = `ref=${String(result.page).padEnd(widths.page)}`;
    const content = frames
      .map((frame) => (frame.free ? EMPTY : String(frame.page)).padEnd(widths.page))
      .join(' ');

    let outcome = result.hit ? 'acerto' : 'falta';
    if (result.evicted) {
      const disk = result.evicted.dirty ? ', escrita em disco' : '';
      outcome += ` (remove ${result.evicted.page}${disk})`;
    }
    return `${step}  ${reference}  [${content}]  ${outcome}`;
  }

  /** Resumo final com as métricas e o conjunto residente por frame. */
  function formatSummary(simulator) {
    const ids = simulator.frames.map((frame) => String(frame.id));
    const pages = simulator.frames.map((frame) => (frame.free ? EMPTY : String(frame.page)));
    const width = 3 + [...ids, ...pages].reduce((max, text) => Math.max(max, text.length), 1);
    const row = (label, values) =>
      (label.padEnd(13) + values.map((value) => value.padEnd(width)).join('')).trimEnd();

    return [
      `Algoritmo: ${ALGORITHMS[simulator.algorithm].label}`,
      `Frames: ${simulator.frames.length}`,
      `Referências: ${simulator.step}`,
      `Faltas de página: ${simulator.faults}`,
      `Taxa de faltas: ${simulator.faultRate.toFixed(2)}%`,
      `Evicções: ${simulator.evictions}`,
      `Escritas em disco: ${simulator.diskWrites}`,
      'Conjunto residente final:',
      row('frame_ids:', ids),
      row('page_ids:', pages),
    ].join('\n');
  }

  const api = { verboseWidths, formatStep, formatSummary };
  if (isNode) module.exports = api;
  else Object.assign((globalThis.Pager = globalThis.Pager || {}), api);
})();
