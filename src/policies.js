/*
 * Políticas de substituição de páginas (padrão de projeto Strategy).
 *
 * O simulador cuida do que é comum a todas (acerto/falta, frame livre,
 * contadores). Cada política só decide qual frame perde a página e, quando
 * precisa, mantém o próprio estado.
 *
 * Interface:
 *   onAccess(frame, step)         chamado após cada acerto ou carga
 *   chooseVictim(frames)          chamado só com todos os frames ocupados
 *   afterReference(frames, step)  chamado ao fim de cada referência
 *   clone()                       cópia independente (usada para voltar passos)
 */
(function () {
  'use strict';

  /** NRU zera os bits R após cada bloco deste número de referências. */
  const NRU_RESET_INTERVAL = 4;

  class Policy {
    onAccess() {}

    afterReference() {
      return false; // true quando os bits R foram zerados
    }

    chooseVictim() {
      throw new Error('política sem chooseVictim');
    }

    clone() {
      // Cópia rasa: suficiente porque o estado mutável das políticas é primitivo
      // e as tabelas pré-calculadas (Ótimo) são somente leitura.
      return Object.assign(Object.create(Object.getPrototypeOf(this)), this);
    }
  }

  /**
   * Base das políticas "menor chave vence". A regra de desempate do enunciado
   * (sai a página residente há mais tempo) fica em um único lugar.
   */
  class RankedPolicy extends Policy {
    /** Quanto menor o valor, mais cedo a página é removida. */
    rank() {
      throw new Error('política sem rank');
    }

    chooseVictim(frames) {
      let victim = frames[0];
      let best = this.rank(victim);
      for (let i = 1; i < frames.length; i++) {
        const frame = frames[i];
        const rank = this.rank(frame);
        if (rank < best || (rank === best && frame.loadedAt < victim.loadedAt)) {
          victim = frame;
          best = rank;
        }
      }
      return victim;
    }
  }

  /** FIFO: sai a página carregada há mais tempo. */
  class FifoPolicy extends RankedPolicy {
    rank(frame) {
      return frame.loadedAt;
    }
  }

  /** LRU: sai a página com o acesso mais antigo. */
  class LruPolicy extends RankedPolicy {
    rank(frame) {
      return frame.lastUse;
    }
  }

  /** Ótimo: sai a página cujo próximo acesso está mais distante. */
  class OptimalPolicy extends RankedPolicy {
    /** @param {{page: number}[]} references a cadeia inteira (o "futuro") */
    constructor(references) {
      super();
      // nextAccess[i] = passo (a partir de 1) do próximo acesso à mesma página
      // de references[i]; Infinity se ela nunca mais for usada. Calculado de
      // trás para frente em uma única passada: O(n).
      this.nextAccess = new Array(references.length);
      const seen = new Map();
      for (let i = references.length - 1; i >= 0; i--) {
        const { page } = references[i];
        this.nextAccess[i] = seen.has(page) ? seen.get(page) : Infinity;
        seen.set(page, i + 1);
      }
    }

    onAccess(frame, step) {
      frame.nextUse = this.nextAccess[step - 1];
    }

    rank(frame) {
      // Sinal invertido: o uso mais distante tem a menor chave. Páginas que não
      // voltam a ser usadas valem -Infinity e empatam entre si (vale a carga).
      return -frame.nextUse;
    }
  }

  /** Segunda Chance/Clock: fila circular de frames com um ponteiro. */
  class ClockPolicy extends Policy {
    constructor() {
      super();
      this.hand = 0; // só se move durante evicções
    }

    chooseVictim(frames) {
      // Dá segunda chance (zera R) até encontrar R = 0. Termina em no máximo
      // uma volta completa mais um frame.
      while (frames[this.hand].referenced === 1) {
        frames[this.hand].referenced = 0;
        this.hand = (this.hand + 1) % frames.length;
      }
      const victim = frames[this.hand];
      this.hand = (this.hand + 1) % frames.length;
      return victim;
    }
  }

  /** Classe NRU de um frame: 2·R + M (0 a 3). */
  function nruClass(frame) {
    return 2 * frame.referenced + frame.modified;
  }

  /** NRU: sai uma página da menor classe. */
  class NruPolicy extends RankedPolicy {
    rank(frame) {
      return nruClass(frame);
    }

    afterReference(frames, step) {
      if (step % NRU_RESET_INTERVAL !== 0) return false;
      for (const frame of frames) frame.referenced = 0;
      return true;
    }
  }

  /** LFU: sai a página com o menor contador de acessos. */
  class LfuPolicy extends RankedPolicy {
    rank(frame) {
      return frame.count;
    }
  }

  /** MFU: sai a página com o maior contador de acessos. */
  class MfuPolicy extends RankedPolicy {
    rank(frame) {
      return -frame.count;
    }
  }

  /** Catálogo usado pela CLI e pela interface (a ordem é a do enunciado). */
  const ALGORITHMS = Object.freeze({
    fifo: { label: 'FIFO', Policy: FifoPolicy },
    lru: { label: 'LRU', Policy: LruPolicy },
    opt: { label: 'Ótimo', Policy: OptimalPolicy },
    clock: { label: 'Clock', Policy: ClockPolicy },
    nru: { label: 'NRU', Policy: NruPolicy },
    lfu: { label: 'LFU', Policy: LfuPolicy },
    mfu: { label: 'MFU', Policy: MfuPolicy },
  });

  /** Fábrica: cria a política pelo nome usado em --algo. */
  function createPolicy(name, references) {
    if (!Object.prototype.hasOwnProperty.call(ALGORITHMS, name)) {
      throw new RangeError(`algoritmo desconhecido: ${name}`);
    }
    return new ALGORITHMS[name].Policy(references);
  }

  const api = { ALGORITHMS, createPolicy, nruClass, NRU_RESET_INTERVAL };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else Object.assign((globalThis.Pager = globalThis.Pager || {}), api);
})();
