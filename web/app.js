/*
 * Interface da visualização. Toda a lógica de paginação vem de ../src; aqui só
 * se lê a configuração do usuário e se desenha o estado de um passo.
 * O conteúdo do arquivo é sempre inserido com textContent (nunca como HTML).
 */
(function () {
  'use strict';

  const { parseTrace, Replay, ALGORITHMS, nruClass } = globalThis.Pager;

  // Limites da interface (a linha de comando não tem estes limites).
  const MAX_FRAMES = 1024;
  const MAX_REFERENCES = 200000;
  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_HISTORY_FRAMES = 32; // acima disso a tabela de histórico fica ilegível
  const HISTORY_COLUMNS = 20;

  const RULES = {
    fifo: 'FIFO: sai a página residente há mais tempo.',
    lru: 'LRU: sai a página com o acesso mais antigo.',
    opt: 'Ótimo: sai a página cujo próximo acesso está mais distante; quem não volta a ser usada sai primeiro.',
    clock: 'Clock: o ponteiro zera os bits R iguais a 1 e avança até achar R = 0.',
    nru: 'NRU: sai a menor classe (2·R + M). Os bits R são zerados a cada 4 referências.',
    lfu: 'LFU: sai a página com menos acessos desde que foi carregada.',
    mfu: 'MFU: sai a página com mais acessos desde que foi carregada.',
  };

  const $ = (id) => document.getElementById(id);
  const ui = {};
  for (const id of [
    'config', 'algo', 'frames', 'trace', 'file-status', 'rule', 'error', 'simulation', 'first',
    'previous', 'play', 'play-label', 'next', 'last', 'slider', 'position', 'speed', 'event', 'badge',
    'titulo-passo', 'changes', 'entered', 'left', 'disk', 'reason', 'legend', 'frame-list',
    'metrics', 'metrics-table', 'show-final', 'history', 'history-note', 'history-scroll', 'announcer',
  ]) ui[id] = $(id);

  let trace = null; // { name, references }
  let replay = null; // simulação carregada
  let step = 0;
  let timer = null; // reprodução automática em andamento
  let cards = [];
  let loadToken = 0; // descarta leituras de arquivo que ficaram para trás

  /** Cria um elemento com classe e texto opcionais. */
  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  /* ---------------------------------------------------------------- Entrada */

  function showError(message, field) {
    pause();
    replay = null;
    ui.simulation.hidden = true;
    ui.error.textContent = message;
    ui.error.hidden = false;
    if (field) field.setAttribute('aria-invalid', 'true');
  }

  function clearError() {
    ui.error.hidden = true;
    ui.error.textContent = '';
    ui.frames.removeAttribute('aria-invalid');
    ui.trace.removeAttribute('aria-invalid');
  }

  async function loadFile(file) {
    const token = ++loadToken;
    trace = null;
    document.body.classList.remove('has-trace');
    pause();
    clearError();
    ui['file-status'].textContent = `Lendo ${file.name}...`;
    try {
      if (file.size > MAX_FILE_BYTES) {
        throw new Error('arquivo maior que 10 MB; use a linha de comando');
      }
      const references = parseTrace(await file.text());
      if (token !== loadToken) return;
      if (references.length === 0) throw new Error('o arquivo não tem nenhuma referência');
      if (references.length > MAX_REFERENCES) {
        throw new Error(`a interface aceita até ${MAX_REFERENCES} referências; use a linha de comando`);
      }
      trace = { name: file.name, references };
      document.body.classList.add('has-trace');
      const writes = references.filter((reference) => reference.write).length;
      const pages = new Set(references.map((reference) => reference.page)).size;
      ui['file-status'].textContent =
        `Arquivo carregado: ${file.name} (referências: ${references.length}; ` +
        `páginas distintas: ${pages}; escritas: ${writes}).`;
      simulate();
    } catch (error) {
      if (token !== loadToken) return;
      ui['file-status'].textContent = 'Nenhum arquivo carregado.';
      showError(`Não foi possível usar "${file.name}": ${error.message}.`, ui.trace);
    }
  }

  /** (Re)cria a simulação com a configuração atual e volta ao passo 0. */
  function simulate() {
    pause();
    clearError();
    ui.rule.textContent = RULES[ui.algo.value];

    const text = ui.frames.value.trim();
    const frameCount = Number(text);
    if (!/^\d+$/.test(text) || frameCount < 1 || frameCount > MAX_FRAMES) {
      showError(`O número de frames deve ser um inteiro de 1 a ${MAX_FRAMES}.`, ui.frames);
      return;
    }
    if (!trace) return;

    replay = new Replay({ references: trace.references, frameCount, algorithm: ui.algo.value });
    buildFrames(frameCount);
    ui.slider.max = String(replay.length);
    ui.legend.textContent = legendFor(ui.algo.value);
    ui.simulation.hidden = false;
    go(0, true);
  }

  /* ---------------------------------------------------------------- Frames  */

  function legendFor(algorithm) {
    const common = 'Carga: passo em que a página entrou. M = 1: página modificada.';
    const extra = {
      lru: ' Último uso: passo do acesso mais recente.',
      opt: ' Próximo uso: passo do próximo acesso.',
      clock: ' R: bit de referência. "Ponteiro" marca o próximo frame a ser examinado.',
      nru: ' R: bit de referência. Classe = 2·R + M.',
      lfu: ' Acessos: contador desde a carga.',
      mfu: ' Acessos: contador desde a carga.',
    };
    return common + (extra[algorithm] || '');
  }

  /** Pares [nome, valor] de controle exibidos em um frame para cada algoritmo. */
  function details(frame, algorithm) {
    const rows = [['Carga', frame.free ? '—' : frame.loadedAt]];
    const value = (content) => (frame.free ? '—' : content);
    if (algorithm === 'lru') rows.push(['Último uso', value(frame.lastUse)]);
    if (algorithm === 'opt') {
      rows.push(['Próximo uso', value(frame.nextUse === Infinity ? 'nunca' : frame.nextUse)]);
    }
    if (algorithm === 'clock' || algorithm === 'nru') rows.push(['R', value(frame.referenced)]);
    rows.push(['M', value(frame.modified)]);
    if (algorithm === 'nru') rows.push(['Classe', value(nruClass(frame))]);
    if (algorithm === 'lfu' || algorithm === 'mfu') rows.push(['Acessos', value(frame.count)]);
    return rows;
  }

  function buildFrames(count) {
    ui['frame-list'].replaceChildren();
    // Com muitos frames a lista se divide em colunas.
    ui['frame-list'].classList.toggle('many', count > 8);
    cards = [];
    for (let id = 0; id < count; id++) {
      const item = element('li', 'frame');
      const title = element('h3', null, `Frame ${id}`);
      const tags = element('p', 'tags');
      const page = element('p', 'page');
      const out = element('p', 'out');
      const list = element('dl');
      item.append(title, tags, page, out, list);
      ui['frame-list'].append(item);
      cards.push({ item, tags, page, out, list, signature: '' });
    }
  }

  function renderFrames(simulator, result) {
    const algorithm = simulator.algorithm;
    simulator.frames.forEach((frame, id) => {
      const card = cards[id];
      const active = result !== null && result.frameId === id;
      const tags = [];
      let state = '';
      if (active) {
        state = result.hit ? 'is-hit' : 'is-fault';
        tags.push(result.hit ? 'acerto' : 'entrou');
      }
      const pointer = algorithm === 'clock' && simulator.policy.hand === id;
      if (pointer) tags.push('ponteiro');

      // O que deixou este frame no passo atual.
      const out = [];
      if (active && result.evicted) {
        out.push(`saiu ${result.evicted.page}`);
        if (result.evicted.dirty) out.push('gravada em disco');
      }

      const rows = details(frame, algorithm);
      // Só mexe no DOM quando o frame mudou (importa com centenas de frames).
      const signature = JSON.stringify([frame.page, state, tags, out, rows]);
      if (signature === card.signature) return;
      card.signature = signature;

      card.item.className = `frame ${state}${frame.free ? ' is-free' : ''}`;
      card.tags.replaceChildren(...tags.map((tag) => element('span', 'tag', tag)));
      card.out.replaceChildren(...out.map((text) => element('span', null, text)));
      card.page.replaceChildren(
        ...(frame.free
          ? [element('span', 'free-label', 'vazio')]
          : [element('span', 'sr-only', 'Página '), element('span', null, String(frame.page))]),
      );
      card.list.replaceChildren(
        ...rows.map(([name, content]) => {
          const row = element('div');
          row.append(element('dt', null, name), element('dd', null, String(content)));
          return row;
        }),
      );
    });
  }

  /* ---------------------------------------------------------------- Evento  */

  /** Explica, com o estado anterior ao passo, por que aquela vítima saiu. */
  function explain(before, result) {
    const algorithm = before.algorithm;
    if (result.hit) {
      return `A página já estava na memória; nada foi removido.${
        result.write ? ' Como o acesso é uma escrita, M passa a 1.' : ''
      }`;
    }
    if (!result.evicted) return 'Havia frame livre: a página ocupou o de menor número.';

    const victim = before.frames[result.frameId];
    if (algorithm === 'clock') {
      const count = before.frames.length;
      const start = before.policy.hand;
      // Se a própria vítima tinha R = 1, o ponteiro deu uma volta completa.
      const cleared = victim.referenced === 1 ? count : (victim.id - start + count) % count;
      const ids = Array.from({ length: cleared }, (_, i) => (start + i) % count);
      let swept = 'não precisou zerar nenhum bit R';
      if (cleared === 1) swept = `zerou o bit R do frame ${ids[0]}`;
      else if (cleared > 8) swept = `zerou o bit R de ${cleared} frames`;
      else if (cleared > 1) swept = `zerou os bits R dos frames ${ids.join(', ')}`;
      return `O ponteiro partiu do frame ${start}, ${swept} e escolheu o frame ${victim.id} ` +
        `(R = 0). Depois avançou para o frame ${(victim.id + 1) % count}.`;
    }

    const rank = before.policy.rank(victim);
    const tied = before.frames.filter((frame) => before.policy.rank(frame) === rank).length;
    const reasons = {
      fifo: () => `era a residente há mais tempo (carregada no passo ${victim.loadedAt})`,
      lru: () => `tinha o acesso mais antigo (passo ${victim.lastUse})`,
      opt: () => (victim.nextUse === Infinity
        ? 'não volta a ser usada'
        : `tinha o próximo uso mais distante (passo ${victim.nextUse})`),
      nru: () => `estava na menor classe presente (classe ${nruClass(victim)}: ` +
        `R = ${victim.referenced}, M = ${victim.modified})`,
      lfu: () => `tinha o menor contador de acessos (${victim.count})`,
      mfu: () => `tinha o maior contador de acessos (${victim.count})`,
    };
    const tie = tied > 1
      ? ` Houve empate entre ${tied} páginas; saiu a carregada há mais tempo (passo ${victim.loadedAt}).`
      : '';
    return `A página ${victim.page} ${reasons[algorithm]()}.${tie}`;
  }

  /** Atualiza o quadro do passo atual e devolve a frase para leitores de tela. */
  function renderEvent(result) {
    const title = ui['titulo-passo'];
    if (result === null) {
      ui.event.className = 'stage';
      ui.badge.textContent = 'Início';
      title.textContent = 'Memória vazia';
      ui.changes.hidden = true;
      ui.reason.textContent = 'Use "Avançar" para processar a primeira referência.';
      return 'Passo 0. Memória vazia.';
    }

    const access = result.write ? 'escrita (W)' : 'leitura (R)';
    ui.event.className = `stage ${result.hit ? 'is-hit' : 'is-fault'}`;
    ui.badge.textContent = result.hit ? 'Acerto' : 'Falta';
    title.textContent = `Passo ${result.step}: página ${result.page}, ${access}`;
    ui.changes.hidden = false;
    ui.entered.textContent = result.hit
      ? 'nenhuma'
      : `página ${result.page} no frame ${result.frameId}`;
    ui.left.textContent = result.evicted
      ? `página ${result.evicted.page} do frame ${result.frameId}`
      : 'nenhuma';
    const dirty = Boolean(result.evicted && result.evicted.dirty);
    ui.disk.textContent = dirty ? `sim, a página ${result.evicted.page} estava modificada` : 'não';

    let reason = explain(replay.stateAt(result.step - 1).simulator, result);
    if (result.bitsReset) reason += ' Ao fim deste passo, o NRU zerou todos os bits R.';
    ui.reason.textContent = reason;

    return `Passo ${result.step} de ${replay.length}: página ${result.page}, ${access}. ` +
      (result.hit
        ? `Acerto no frame ${result.frameId}.`
        : `Falta. Entrou no frame ${result.frameId}. ` +
          (result.evicted ? `Saiu a página ${result.evicted.page}. ` : 'Nenhuma página saiu. ') +
          (dirty ? 'Houve escrita em disco.' : ''));
  }

  /* ---------------------------------------------------------------- Métricas */

  function renderMetrics(simulator) {
    const columns = [simulator, replay.final];
    const rows = [
      ['Referências', (s) => s.step],
      ['Acertos', (s) => s.hits],
      ['Faltas de página', (s) => s.faults],
      ['Taxa de faltas', (s) => `${s.faultRate.toFixed(2)}%`],
      ['Evicções', (s) => s.evictions],
      ['Escritas em disco', (s) => s.diskWrites],
    ];
    ui.metrics.replaceChildren(
      ...rows.map(([name, read]) => {
        const row = element('tr');
        const header = element('th', null, name);
        header.scope = 'row';
        row.append(header, ...columns.map((s) => element('td', null, String(read(s)))));
        return row;
      }),
    );
  }

  /* ---------------------------------------------------------------- Histórico */

  /** Tabela no estilo de livro-texto: uma coluna por referência. */
  function renderHistory() {
    const frameCount = replay.final.frames.length;
    ui['history-scroll'].hidden = frameCount > MAX_HISTORY_FRAMES;
    if (frameCount > MAX_HISTORY_FRAMES) {
      ui['history-note'].textContent =
        `A tabela de histórico é exibida com até ${MAX_HISTORY_FRAMES} frames. ` +
        'O estado completo de cada passo está em "Memória física".';
      return;
    }

    const first = Math.floor((Math.max(step, 1) - 1) / HISTORY_COLUMNS) * HISTORY_COLUMNS + 1;
    const last = Math.min(first + HISTORY_COLUMNS - 1, replay.length);
    const done = replay.columns(first, Math.min(step, last));
    ui['history-note'].textContent =
      `Referências ${first} a ${last} de ${replay.length}. Selecione um número de passo para ir até ele. ` +
      'F = falta, A = acerto.';

    const head = element('thead');
    const stepRow = element('tr');
    const referenceRow = element('tr');
    stepRow.append(headerCell('Passo', 'row'));
    referenceRow.append(headerCell('Referência', 'row'));
    for (let n = first; n <= last; n++) {
      const cell = headerCell('', 'col');
      const button = element('button', 'step-button', String(n));
      button.type = 'button';
      button.dataset.step = String(n);
      button.setAttribute('aria-label', `Ir para o passo ${n}`);
      if (n === step) {
        cell.classList.add('current');
        button.setAttribute('aria-current', 'step');
      }
      cell.append(button);
      stepRow.append(cell);

      const reference = replay.final.references[n - 1];
      referenceRow.append(
        element('td', `reference${n === step ? ' current' : ''}`,
          `${reference.page}${reference.write ? ' W' : ''}`),
      );
    }
    head.append(stepRow, referenceRow);

    const body = element('tbody');
    for (let id = 0; id <= frameCount; id++) {
      const isOutcome = id === frameCount;
      const row = element('tr');
      row.append(headerCell(isOutcome ? 'Resultado' : `Frame ${id}`, 'row'));
      for (let n = first; n <= last; n++) {
        const column = done[n - first]; // indefinido para passos ainda não executados
        const cell = element('td', n === step ? 'current' : '');
        if (column && isOutcome) {
          cell.textContent = column.hit ? 'A' : 'F';
          cell.classList.add(column.hit ? 'hit' : 'fault');
        } else if (column) {
          cell.textContent = column.pages[id] === null ? '.' : String(column.pages[id]);
          cell.classList.add('filled');
          if (column.frameId === id) cell.classList.add(column.hit ? 'hit' : 'fault');
        }
        row.append(cell);
      }
      body.append(row);
    }
    ui.history.style.setProperty('--columns', String(last - first + 1));
    ui.history.replaceChildren(head, body);

    // Mantém a coluna atual visível sem rolar a página inteira.
    const current = ui.history.querySelector('th.current');
    const box = ui['history-scroll'];
    if (!current) {
      box.scrollLeft = 0;
    } else {
      const labelWidth = stepRow.firstElementChild.offsetWidth;
      const left = current.offsetLeft - labelWidth;
      const right = current.offsetLeft + current.offsetWidth;
      if (left < box.scrollLeft) box.scrollLeft = left;
      else if (right > box.scrollLeft + box.clientWidth) box.scrollLeft = right - box.clientWidth;
    }
  }

  function headerCell(text, scope) {
    const cell = element('th', null, text);
    cell.scope = scope;
    return cell;
  }

  /* ---------------------------------------------------------------- Navegação */

  /** Mostra o estado após `target` referências. */
  function go(target, announce) {
    if (!replay) return;
    step = Math.min(Math.max(target, 0), replay.length);
    const { simulator, result } = replay.stateAt(step);

    renderFrames(simulator, result);
    const sentence = renderEvent(result);
    renderMetrics(simulator);
    renderHistory();

    ui.slider.value = String(step);
    ui.slider.setAttribute('aria-valuetext', `Passo ${step} de ${replay.length}`);
    ui.position.textContent = `${step} de ${replay.length}`;
    // aria-disabled (em vez de disabled) não tira o foco de quem usa teclado.
    for (const id of ['first', 'previous']) ui[id].setAttribute('aria-disabled', String(step === 0));
    for (const id of ['next', 'last']) {
      ui[id].setAttribute('aria-disabled', String(step === replay.length));
    }

    if (announce) {
      const finished = step === replay.length
        ? ` Fim do traço: ${simulator.faults} faltas, ${simulator.evictions} evicções, ` +
          `${simulator.diskWrites} escritas em disco.`
        : '';
      ui.announcer.textContent = sentence + finished;
    }
  }

  function pause() {
    clearTimeout(timer);
    timer = null;
    showPlayButton(false);
  }

  function showPlayButton(playing) {
    ui.play.classList.toggle('is-playing', playing);
    ui['play-label'].textContent = playing ? 'Pausar' : 'Reproduzir';
  }

  /** Navegação pedida pelo usuário: interrompe a reprodução automática. */
  function jump(target) {
    pause();
    go(target, true);
  }

  function schedule() {
    timer = setTimeout(() => {
      const finished = step + 1 >= replay.length;
      if (finished) pause();
      go(step + 1, finished); // não anuncia cada passo durante a reprodução
      if (!finished) schedule();
    }, Number(ui.speed.value));
  }

  function togglePlay() {
    if (!replay) return;
    if (timer !== null) {
      pause();
      go(step, true);
      return;
    }
    if (step === replay.length) go(0, false);
    showPlayButton(true);
    schedule();
  }

  /* ---------------------------------------------------------------- Eventos  */

  for (const [name, { label }] of Object.entries(ALGORITHMS)) {
    const option = element('option', null, label);
    option.value = name;
    ui.algo.append(option);
  }
  ui.algo.value = 'fifo';
  ui.rule.textContent = RULES.fifo;
  ui.frames.max = String(MAX_FRAMES);

  ui.config.addEventListener('submit', (event) => {
    event.preventDefault();
    simulate();
    if (!trace && ui.error.hidden) showError('Escolha um arquivo .trace.', ui.trace);
  });
  ui.algo.addEventListener('change', simulate);
  ui.frames.addEventListener('change', simulate);
  // Limpar o valor permite escolher de novo o mesmo arquivo depois de editá-lo.
  ui.trace.addEventListener('click', () => { ui.trace.value = ''; });
  ui.trace.addEventListener('change', () => {
    if (ui.trace.files.length > 0) loadFile(ui.trace.files[0]);
  });

  document.addEventListener('dragover', (event) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    document.body.classList.add('dragging');
  });
  document.addEventListener('dragleave', (event) => {
    if (event.relatedTarget === null) document.body.classList.remove('dragging');
  });
  document.addEventListener('drop', (event) => {
    document.body.classList.remove('dragging');
    if (event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    ui.trace.value = '';
    loadFile(event.dataTransfer.files[0]);
  });

  /** Permite esconder o resultado final para não antecipar a resposta. */
  function showFinalColumn() {
    ui['metrics-table'].classList.toggle('hide-final', !ui['show-final'].checked);
  }
  ui['show-final'].addEventListener('change', showFinalColumn);
  showFinalColumn(); // o navegador pode restaurar a caixa desmarcada ao recarregar

  ui.first.addEventListener('click', () => jump(0));
  ui.previous.addEventListener('click', () => jump(step - 1));
  ui.next.addEventListener('click', () => jump(step + 1));
  ui.last.addEventListener('click', () => jump(replay.length));
  ui.play.addEventListener('click', togglePlay);
  ui.slider.addEventListener('input', () => jump(Number(ui.slider.value)));
  ui.speed.addEventListener('change', () => {
    if (timer === null) return;
    clearTimeout(timer);
    schedule();
  });
  ui.history.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-step]');
    if (!button) return;
    jump(Number(button.dataset.step));
    // A tabela foi redesenhada: devolve o foco ao mesmo passo.
    ui.history.querySelector(`button[data-step="${step}"]`).focus({ preventScroll: true });
  });

  document.addEventListener('keydown', (event) => {
    if (!replay || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    // Campos de formulário (e a área rolável do histórico) usam estas teclas.
    if (event.target.closest('input, select, textarea, #history-scroll')) return;
    if (event.key === ' ') {
      if (event.target.closest('button, a, summary')) return; // Espaço já aciona o controle
      event.preventDefault();
      togglePlay();
      return;
    }
    const targets = { ArrowLeft: step - 1, ArrowRight: step + 1, Home: 0, End: replay.length };
    if (!(event.key in targets)) return;
    event.preventDefault();
    jump(targets[event.key]);
  });
})();
