/*
 * Testes de ponta a ponta da visualização, aberta como arquivo local (file://)
 * em um Chromium real: npm run test:web
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const { findBrowser, launch } = require('./browser.js');
const { Simulator } = require('../src/simulator.js');
const { ROOT, ALL, loadTrace } = require('./helpers.js');

const executable = findBrowser();
const skip = !executable ? 'Chromium não encontrado (defina CHROME_PATH)'
  : typeof WebSocket === 'undefined' ? 'requer Node 22 ou mais recente' : false;

test('visualização web', { skip, timeout: 180000 }, async (t) => {
  const browser = await launch(executable);
  const { send, evaluate, waitFor, problems } = browser;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pager-traces-'));
  t.after(async () => {
    await browser.close();
    fs.rmSync(temp, { recursive: true, force: true });
  });

  const file = (name, content) => {
    const target = path.join(temp, name);
    fs.writeFileSync(target, content);
    return target;
  };
  const text = (id) => evaluate(`document.getElementById('${id}').textContent`);
  const visible = (id) => evaluate(`document.getElementById('${id}').offsetParent !== null`);
  const click = (id) => evaluate(`document.getElementById('${id}').click()`);
  const position = () => text('position');

  async function open(width = 1280, height = 900) {
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 1, mobile: width < 600,
    });
    await send('Page.navigate', { url: pathToFileURL(path.join(ROOT, 'web', 'index.html')).href });
    await waitFor("document.readyState === 'complete' && !!document.querySelector('#algo option')");
  }

  async function configure(algorithm, frames) {
    await evaluate(`(() => {
      const algo = document.getElementById('algo');
      const input = document.getElementById('frames');
      algo.value = '${algorithm}';
      input.value = ${JSON.stringify(String(frames))};
      algo.dispatchEvent(new Event('change'));
    })()`);
  }

  async function upload(target) {
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#trace' });
    // Como no clique real: limpa a seleção para o mesmo arquivo disparar "change".
    await evaluate(`document.getElementById('trace').value = '';
      document.getElementById('file-status').textContent = ''`);
    await send('DOM.setFileInputFiles', { nodeId, files: [target] });
    await waitFor(`(() => { const s = document.getElementById('file-status').textContent;
      return s.startsWith('Arquivo carregado') || s.startsWith('Nenhum'); })()`);
  }

  /** O que a tela mostra no passo atual. */
  const screen = () => evaluate(`({
    pages: [...document.querySelectorAll('#frame-list .page')].map((p) =>
      p.querySelector('.free-label') ? null : Number(p.lastChild.textContent)),
    active: [...document.querySelectorAll('#frame-list .frame')].findIndex((f) =>
      f.classList.contains('is-hit') || f.classList.contains('is-fault')),
    badge: document.getElementById('badge').textContent,
    left: document.getElementById('left').textContent,
    disk: document.getElementById('disk').textContent,
    // "saiu N" e "gravada em disco" escritos nos próprios cartões.
    out: [...document.querySelectorAll('#frame-list .out')].map((o) =>
      [...o.children].map((c) => c.textContent).join(', ')),
    metrics: [...document.querySelectorAll('#metrics tr')].map((r) =>
      [...r.cells].slice(1).map((c) => c.textContent)),
  })`);

  const key = async (name, code) => {
    const params = { key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: code };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...params });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...params });
  };

  await t.test('abre do disco, sem erros, aguardando um arquivo', async () => {
    await open();
    assert.equal(await visible('simulation'), false);
    assert.equal(await evaluate("document.querySelectorAll('#algo option').length"), 7);
    await evaluate("document.getElementById('config').requestSubmit()");
    assert.match(await text('error'), /Escolha um arquivo/);
  });

  await t.test('todos os algoritmos: cada passo na tela igual ao motor, ida e volta', async () => {
    await open();
    for (const [trace, frames] of [['silberschatz2001.trace', 3], ['silberschatz2001.trace', 4],
      ['belady.trace', 3], ['belady.trace', 4], ['escritas.trace', 3]]) {
      for (const algorithm of ALL) {
        await configure(algorithm, frames);
        await upload(path.join(ROOT, trace));
        const references = loadTrace(trace);
        // Conteúdo esperado dos frames após cada passo.
        const simulator = new Simulator({ algorithm, frameCount: frames, references });
        const results = [];
        simulator.run((result) => results.push({
          ...result, pages: simulator.frames.map((f) => f.page),
        }));
        const context = `${trace} ${frames} ${algorithm}`;
        assert.equal(await position(), `0 de ${references.length}`, context);
        assert.deepEqual((await screen()).pages, Array(frames).fill(null), context);

        const seen = [];
        for (const result of results) {
          await click('next');
          const shown = await screen();
          seen.push(shown);
          assert.deepEqual(shown.pages, result.pages, context);
          assert.equal(shown.active, result.frameId, context);
          assert.equal(shown.badge, result.hit ? 'Acerto' : 'Falta', context);
          assert.equal(shown.left, result.evicted
            ? `página ${result.evicted.page} do frame ${result.frameId}` : 'nenhuma', context);
          assert.equal(shown.disk.startsWith('sim'), Boolean(result.evicted?.dirty), context);
          const out = Array(frames).fill('');
          if (result.evicted) {
            out[result.frameId] = `saiu ${result.evicted.page}` +
              (result.evicted.dirty ? ', gravada em disco' : '');
          }
          assert.deepEqual(shown.out, out, context);
        }
        const final = seen.at(-1);
        assert.deepEqual(final.pages, simulator.frames.map((f) => f.page), context);
        const totals = [simulator.step, simulator.hits, simulator.faults,
          `${simulator.faultRate.toFixed(2)}%`, simulator.evictions, simulator.diskWrites].map(String);
        assert.deepEqual(final.metrics.map((row) => row[0]), totals, context);
        assert.deepEqual(final.metrics.map((row) => row[1]), totals, context);

        for (let step = results.length - 1; step >= 1; step--) {
          await click('previous');
          assert.deepEqual(await screen(), seen[step - 1], `${context} voltando ao ${step}`);
        }
        await click('last');
        assert.deepEqual(await screen(), final, context);
        await click('first');
        assert.equal(await position(), `0 de ${references.length}`);
      }
    }
  });

  await t.test('a tela confere com a saída --verbose da linha de comando', async () => {
    await open();
    await configure('clock', 3);
    await upload(path.join(ROOT, 'escritas.trace'));
    const lines = spawnSync(process.execPath, ['pager.js', '--algo', 'clock', '--frames', '3',
      '--trace', 'escritas.trace', '--verbose'], { cwd: ROOT, encoding: 'utf8' }).stdout.split('\n');
    for (let step = 1; step <= 10; step++) {
      await click('next');
      const { pages } = await screen();
      assert.ok(lines[step - 1].includes(`[${pages.map((p) => p ?? '.').join(' ')}]`), lines[step - 1]);
    }
  });

  await t.test('explicações, histórico e salto por número de passo', async () => {
    await open();
    await configure('clock', 3);
    await upload(path.join(ROOT, 'silberschatz2001.trace'));
    await evaluate("document.querySelector('#history button[data-step=\"4\"]').click()");
    assert.equal(await position(), '4 de 20');
    assert.match(await text('reason'), /partiu do frame 0, zerou os bits R dos frames 0, 1, 2 e escolheu o frame 0/);
    assert.equal(await evaluate('document.activeElement.dataset.step'), '4');
    // Passos futuros ficam em branco no histórico.
    assert.equal(await evaluate("document.querySelector('#history tbody tr').cells[5].textContent"), '');
    await configure('nru', 3);
    await evaluate("document.querySelector('#history button[data-step=\"4\"]').click()");
    assert.match(await text('reason'), /zerou todos os bits R/);
    await configure('lfu', 3);
    await evaluate("document.querySelector('#history button[data-step=\"4\"]').click()");
    assert.match(await text('reason'), /empate entre 3 páginas.*passo 1/);
  });

  await t.test('controle deslizante, reproduzir, pausar e executar tudo', async () => {
    await open();
    await configure('fifo', 3);
    await upload(path.join(ROOT, 'silberschatz2001.trace'));
    await evaluate(`(() => { const s = document.getElementById('slider'); s.value = '13';
      s.dispatchEvent(new Event('input')); })()`);
    assert.equal(await position(), '13 de 20');
    await evaluate("document.getElementById('speed').value = '80'");
    await click('play');
    assert.equal(await text('play-label'), 'Pausar');
    await waitFor("document.getElementById('position').textContent === '20 de 20'");
    assert.equal(await text('play-label'), 'Reproduzir');
    assert.match(await text('announcer'), /Fim do traço: 15 faltas, 12 evicções/);
    await click('play'); // no fim, recomeça
    await waitFor("Number.parseInt(document.getElementById('position').textContent, 10) >= 2");
    await click('play');
    const paused = await position();
    await sleep(300);
    assert.equal(await position(), paused);
    await click('play');
    await configure('lru', 3); // mudar a configuração interrompe a reprodução
    await sleep(300);
    assert.equal(await position(), '0 de 20');
    await click('last');
    assert.deepEqual((await screen()).pages, [1, 0, 7]);
  });

  await t.test('opção de traço inteiro, ícones de reprodução e atalhos', async () => {
    await open();
    await configure('fifo', 3);
    await upload(path.join(ROOT, 'belady.trace'));
    const hidden = () => evaluate(`getComputedStyle(
      document.querySelector('#metrics tr').cells[2]).display === 'none'`);
    assert.equal(await hidden(), false);
    await click('show-final');
    assert.equal(await hidden(), true);
    await click('next'); // continua oculto depois de redesenhar a tabela
    assert.equal(await hidden(), true);
    await click('show-final');
    assert.equal(await hidden(), false);

    const shownIcons = () => evaluate(`[...document.querySelectorAll('#play svg')]
      .filter((i) => getComputedStyle(i).display !== 'none').map((i) => i.getAttribute('class'))`);
    assert.deepEqual(await shownIcons(), ['icon icon-play']);
    await click('play');
    assert.deepEqual(await shownIcons(), ['icon icon-pause']);
    await click('play');
    assert.deepEqual(await shownIcons(), ['icon icon-play']);

    // Espaço no resumo dos atalhos abre o resumo; não inicia a reprodução.
    await evaluate("document.querySelector('.shortcuts summary').focus()");
    await key(' ', 32);
    assert.equal(await text('play-label'), 'Reproduzir');
  });

  await t.test('teclado', async () => {
    await open();
    await configure('fifo', 3);
    await upload(path.join(ROOT, 'belady.trace'));
    await evaluate('document.activeElement.blur()');
    await key('ArrowRight', 39);
    await key('ArrowRight', 39);
    assert.equal(await position(), '2 de 12');
    await key('ArrowLeft', 37);
    assert.equal(await position(), '1 de 12');
    await key('End', 35);
    assert.equal(await position(), '12 de 12');
    await key('Home', 36);
    assert.equal(await position(), '0 de 12');
    await key(' ', 32);
    assert.equal(await text('play-label'), 'Pausar');
    await key(' ', 32);
    assert.equal(await text('play-label'), 'Reproduzir');
    // Dentro de um campo, as setas não movem a simulação.
    await evaluate("document.getElementById('frames').focus()");
    await key('ArrowRight', 39);
    assert.equal(await position(), '0 de 12');
    // Botão no limite continua focável e não faz nada.
    await evaluate("document.getElementById('previous').focus()");
    await click('previous');
    assert.equal(await evaluate('document.activeElement.id'), 'previous');
    assert.equal(await position(), '0 de 12');
  });

  await t.test('entradas inválidas mostram erro e escondem a simulação', async () => {
    await open();
    await upload(path.join(ROOT, 'belady.trace'));
    for (const value of ['0', '-1', '2.5', '', '1025']) {
      await configure('fifo', value);
      assert.equal(await visible('simulation'), false, value);
      assert.match(await text('error'), /inteiro de 1 a 1024/);
    }
    await configure('fifo', 3);
    assert.equal(await visible('simulation'), true);
    assert.equal(await visible('error'), false);

    await upload(file('ruim.trace', '1\n<img src=x onerror=alert(1)>\n'));
    assert.match(await text('error'), /linha 2: .*esperado|linha 2: .*inválido/);
    assert.equal(await evaluate("document.querySelectorAll('#error img').length"), 0);
    assert.equal(await visible('simulation'), false);
    await configure('lru', 3); // não pode ressuscitar o traço anterior
    assert.equal(await visible('simulation'), false);

    await upload(file('vazio.trace', '# nada\n'));
    assert.match(await text('error'), /nenhuma referência/);
    await upload(file('longo.trace', '1\n'.repeat(200001)));
    assert.match(await text('error'), /até 200000/);
    await upload(path.join(ROOT, 'belady.trace'));
    assert.equal(await visible('simulation'), true);
  });

  await t.test('arrastar e soltar um arquivo', async () => {
    await open();
    const data = { items: [], files: [path.join(ROOT, 'escritas.trace')], dragOperationsMask: 1 };
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await send('Input.dispatchDragEvent', { type, x: 400, y: 300, data });
    }
    await waitFor("document.getElementById('file-status').textContent.startsWith('Arquivo carregado: escritas.trace')");
    assert.equal(await position(), '0 de 10');
  });

  await t.test('traço grande, muitos frames e páginas enormes', async () => {
    await open();
    const lines = Array.from({ length: 200000 }, (_, i) => `${(i * 7919) % 2000}${i % 3 ? '' : ' W'}`);
    await configure('opt', 1024);
    const started = Date.now();
    await upload(file('grande.trace', lines.join('\n')));
    await click('last');
    assert.equal(await position(), '200000 de 200000');
    assert.equal(await evaluate("document.querySelectorAll('#frame-list li').length"), 1024);
    assert.equal(await visible('history-scroll'), false);
    await click('previous');
    assert.equal(await position(), '199999 de 200000');
    assert.ok(Date.now() - started < 30000);

    await configure('lru', 32);
    await click('last');
    assert.equal(await visible('history-scroll'), true);
    assert.equal(await evaluate("document.querySelectorAll('#history thead button').length"), 20);
  });

  await t.test('os frames aparecem já na primeira tela', async () => {
    for (const [width, height] of [[1366, 650], [390, 760]]) {
      await open(width, height);
      await configure('clock', 3);
      await upload(path.join(ROOT, 'escritas.trace'));
      for (let step = 0; step < 5; step++) await click('next');
      const bottom = await evaluate(`Math.max(...[...document.querySelectorAll('#frame-list .page')]
        .map((p) => p.getBoundingClientRect().bottom + scrollY))`);
      assert.ok(bottom <= height, `${width}x${height}: páginas terminam em ${bottom}px`);
    }
  });

  await t.test('sem rolagem horizontal da página em telas de 320 a 1280 px', async () => {
    const huge = file('paginas-enormes.trace', '9007199254740991 W\n9007199254740990\n1\n2\n');
    const long = file(`${'nome-muito-longo-'.repeat(8)}.trace`, '1\n2\n3\n');
    for (const width of [320, 390, 768, 1280]) {
      await open(width, 800);
      for (const target of [huge, long, path.join(ROOT, 'silberschatz2001.trace')]) {
        await configure('nru', 8);
        await upload(target);
        await click('last');
        const overflow = await evaluate('document.documentElement.scrollWidth - innerWidth');
        assert.ok(overflow <= 0, `${width}px, ${path.basename(target)}: sobra ${overflow}px`);
      }
      // A coluna atual do histórico fica visível.
      assert.ok(await evaluate(`(() => {
        const box = document.getElementById('history-scroll').getBoundingClientRect();
        const cell = document.querySelector('#history th.current').getBoundingClientRect();
        return cell.left >= box.left - 1 && cell.right <= box.right + 1;
      })()`), `coluna atual fora da área em ${width}px`);
    }
  });

  assert.deepEqual(problems, [], 'erros no console do navegador');
});
