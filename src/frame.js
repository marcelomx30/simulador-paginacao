/*
 * Frame (bloco de memória física) e os dados de controle da página residente.
 */
(function () {
  'use strict';

  /** Tamanho nominal de um bloco. É informativo: não altera a simulação. */
  const FRAME_SIZE_BYTES = 4096;

  class Frame {
    /** @param {number} id posição do frame na memória física (0, 1, 2, ...) */
    constructor(id) {
      this.id = id;
      this.sizeBytes = FRAME_SIZE_BYTES;
      this.page = null; // página residente; null = frame livre
      this.loadedAt = 0; // passo em que a página foi carregada (FIFO e desempate)
      this.lastUse = 0; // passo do acesso mais recente (LRU)
      this.referenced = 0; // bit R (Clock e NRU)
      this.modified = 0; // bit M (NRU e escritas em disco)
      this.count = 0; // acessos desde a carga (LFU e MFU)
      this.nextUse = Infinity; // passo do próximo acesso (Ótimo)
    }

    get free() {
      return this.page === null;
    }

    /** Coloca uma página no frame, descartando todo o controle da anterior. */
    load(page, step, write) {
      this.page = page;
      this.loadedAt = step;
      this.lastUse = step;
      this.referenced = 1;
      this.modified = write ? 1 : 0;
      this.count = 1; // o acesso que causou a carga já conta
      this.nextUse = Infinity;
    }

    /** Registra um acesso (acerto) à página residente. */
    touch(step, write) {
      this.lastUse = step;
      this.referenced = 1;
      if (write) this.modified = 1; // M só volta a 0 quando a página sai
      this.count += 1;
    }

    clone() {
      return Object.assign(new Frame(this.id), this);
    }
  }

  const api = { Frame, FRAME_SIZE_BYTES };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else Object.assign((globalThis.Pager = globalThis.Pager || {}), api);
})();
