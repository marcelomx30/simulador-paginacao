/*
 * Navegação para frente e para trás na simulação (usada pela interface web).
 *
 * Guardar o estado de todos os frames em todos os passos custaria
 * O(referências x frames) de memória. Em vez disso, guardamos uma cópia do
 * simulador a cada `interval` passos (padrão Memento) e refazemos a partir da
 * cópia mais próxima, o que custa no máximo `interval` passos.
 */
(function () {
  'use strict';

  const isNode = typeof module === 'object' && module.exports;
  const { Simulator } = isNode ? require('./simulator.js') : globalThis.Pager;

  class Replay {
    /** Recebe as mesmas opções do Simulator e executa o traço uma vez. */
    constructor(options) {
      const simulator = new Simulator(options);
      this.length = options.references.length;
      this.interval = Math.max(16, Math.ceil(Math.sqrt(this.length)));
      // checkpoints[i] = estado após i * interval passos.
      this.checkpoints = [simulator.clone()];
      simulator.run((_, current) => {
        if (current.step % this.interval === 0) this.checkpoints.push(current.clone());
      });
      this.final = simulator; // estado e métricas ao fim do traço
    }

    /**
     * Estado após `step` referências.
     *
     * @param {number} step de 0 (memória vazia) até o tamanho do traço
     * @returns {{simulator: Simulator, result: object|null}} cópia independente
     *   do simulador e o resultado do passo `step` (null no passo 0)
     */
    stateAt(step) {
      if (!Number.isInteger(step) || step < 0 || step > this.length) {
        throw new RangeError(`passo fora do intervalo 0..${this.length}: ${step}`);
      }
      const index = step === 0 ? 0 : Math.floor((step - 1) / this.interval);
      const simulator = this.checkpoints[index].clone();
      let result = null;
      while (simulator.step < step) result = simulator.next();
      return { simulator, result };
    }

    /** Resultados e conteúdo dos frames dos passos `from` até `to` (inclusive). */
    columns(from, to) {
      if (to < from) return [];
      const { simulator } = this.stateAt(from - 1);
      const columns = [];
      while (simulator.step < to) {
        const result = simulator.next();
        columns.push({ ...result, pages: simulator.frames.map((frame) => frame.page) });
      }
      return columns;
    }
  }

  const api = { Replay };
  if (isNode) module.exports = api;
  else Object.assign((globalThis.Pager = globalThis.Pager || {}), api);
})();
