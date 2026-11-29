/*
 * Motor da simulação: processa uma referência por vez e acumula as métricas.
 * Não imprime nada; a CLI e a página web apenas apresentam o que ele devolve.
 */
(function () {
  'use strict';

  const isNode = typeof module === 'object' && module.exports;
  const { Frame } = isNode ? require('./frame.js') : globalThis.Pager;
  const { createPolicy } = isNode ? require('./policies.js') : globalThis.Pager;

  class Simulator {
    /**
     * @param {object} options
     * @param {{page: number, write: boolean}[]} options.references cadeia lida do traço
     * @param {number} options.frameCount número de frames (inteiro >= 1)
     * @param {string} options.algorithm fifo, lru, opt, clock, nru, lfu ou mfu
     */
    constructor({ references, frameCount, algorithm }) {
      if (!Number.isInteger(frameCount) || frameCount < 1) {
        throw new RangeError('o número de frames deve ser um inteiro >= 1');
      }
      this.references = references;
      this.algorithm = algorithm;
      this.policy = createPolicy(algorithm, references);
      this.frames = Array.from({ length: frameCount }, (_, id) => new Frame(id));
      this.pageTable = new Map(); // página residente -> frame (busca O(1))
      this.step = 0; // referências já processadas
      this.faults = 0;
      this.evictions = 0;
      this.diskWrites = 0;
    }

    get done() {
      return this.step >= this.references.length;
    }

    get hits() {
      return this.step - this.faults;
    }

    /** Taxa de faltas em % sobre as referências já processadas. */
    get faultRate() {
      return this.step === 0 ? 0 : (this.faults / this.step) * 100;
    }

    /**
     * Processa a próxima referência.
     *
     * @returns {object|null} o que aconteceu, ou null se o traço acabou:
     *   step      número do passo (a partir de 1)
     *   page      página referenciada
     *   write     true em acessos W
     *   hit       true = acerto, false = falta
     *   frameId   frame onde a página está após o acesso
     *   evicted   null ou { page, dirty }; dirty = houve escrita em disco
     *   bitsReset true quando o NRU zerou os bits R depois deste passo
     */
    next() {
      if (this.done) return null;

      const { page, write } = this.references[this.step];
      const step = ++this.step;
      let frame = this.pageTable.get(page);
      const hit = frame !== undefined;
      let evicted = null;

      if (hit) {
        frame.touch(step, write);
      } else {
        this.faults++;
        if (this.pageTable.size < this.frames.length) {
          // Frames nunca são liberados, então são ocupados em ordem e o menor
          // frame livre é sempre o de índice igual à quantidade de residentes.
          frame = this.frames[this.pageTable.size];
        } else {
          frame = this.policy.chooseVictim(this.frames);
          evicted = { page: frame.page, dirty: frame.modified === 1 };
          this.evictions++;
          if (evicted.dirty) this.diskWrites++;
          this.pageTable.delete(frame.page);
        }
        frame.load(page, step, write);
        this.pageTable.set(page, frame);
      }

      this.policy.onAccess(frame, step);
      const bitsReset = this.policy.afterReference(this.frames, step);

      return { step, page, write, hit, frameId: frame.id, evicted, bitsReset };
    }

    /** Executa o restante do traço, chamando onStep(resultado, simulador). */
    run(onStep) {
      while (!this.done) {
        const result = this.next();
        if (onStep) onStep(result, this);
      }
      return this;
    }

    /** Cópia independente do estado atual (o traço é compartilhado). */
    clone() {
      const copy = Object.assign(Object.create(Simulator.prototype), this);
      copy.policy = this.policy.clone();
      copy.frames = this.frames.map((frame) => frame.clone());
      copy.pageTable = new Map();
      for (const frame of copy.frames) {
        if (!frame.free) copy.pageTable.set(frame.page, frame);
      }
      return copy;
    }
  }

  const api = { Simulator };
  if (isNode) module.exports = api;
  else Object.assign((globalThis.Pager = globalThis.Pager || {}), api);
})();
