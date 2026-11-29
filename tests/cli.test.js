/* Testes de ponta a ponta da linha de comando (processo real). */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, ALL } = require('./helpers.js');

const PAGER = path.join(ROOT, 'pager.js');
const cli = (args, cwd = ROOT) => spawnSync(process.execPath, [PAGER, ...args], {
  cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
});
const base = (algo = 'lru', frames = '3', trace = 'silberschatz2001.trace') => [
  '--algo', algo, '--frames', frames, '--trace', trace,
];

function temporary(t, content) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pager-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'um traço.trace');
  fs.writeFileSync(file, content);
  return file;
}

const SUMMARY = `Algoritmo: LRU
Frames: 3
Referências: 20
Faltas de página: 12
Taxa de faltas: 60.00%
Evicções: 9
Escritas em disco: 0
Conjunto residente final:
frame_ids:   0   1   2
page_ids:    1   0   7
`;

const VERBOSE_START = ` 1  ref=7  [7 . .]  falta
 2  ref=0  [7 0 .]  falta
 3  ref=1  [7 0 1]  falta
 4  ref=2  [2 0 1]  falta (remove 7)
 5  ref=0  [2 0 1]  acerto
 6  ref=3  [2 0 3]  falta (remove 1)
 7  ref=0  [2 0 3]  acerto
 8  ref=4  [4 0 3]  falta (remove 2)
 9  ref=2  [4 0 2]  falta (remove 3)
10  ref=3  [4 3 2]  falta (remove 0)
`;

test('saída idêntica ao exemplo do enunciado', () => {
  const result = cli(base());
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, SUMMARY);
});

test('--verbose: 10 primeiros passos do enunciado, 20 linhas e o resumo', () => {
  const { stdout, status } = cli([...base(), '--verbose']);
  assert.equal(status, 0);
  assert.ok(stdout.startsWith(VERBOSE_START), stdout);
  assert.ok(stdout.endsWith(SUMMARY));
  assert.equal(stdout.split('\n').length, 20 + SUMMARY.split('\n').length);
});

test('--verbose informa escrita em disco na evicção de página modificada', () => {
  const { stdout } = cli([...base('fifo', '3', 'escritas.trace'), '--verbose']);
  assert.match(stdout, /^ 5 {2}ref=4 {2}\[4 2 3\] {2}falta \(remove 1, escrita em disco\)$/m);
  assert.equal(stdout.match(/escrita em disco\)/g).length, 3);
});

test('ordem livre dos argumentos e algoritmo em maiúsculas', () => {
  const result = cli(['--trace', 'silberschatz2001.trace', '--frames', '3', '--algo', 'LRU']);
  assert.equal(result.stdout, SUMMARY);
});

test('os sete algoritmos executam', () => {
  for (const algorithm of ALL) assert.equal(cli(base(algorithm)).status, 0, algorithm);
});

test('traço com qualquer nome, em outra pasta, com espaço no caminho', (t) => {
  const file = temporary(t, '100 W\r\n2\r\n100\r\n');
  const result = cli(base('fifo', '4', file), os.tmpdir());
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Faltas de página: 2\nTaxa de faltas: 66\.67%/);
  assert.ok(result.stdout.endsWith('frame_ids:   0     1     2     3\npage_ids:    100   2     .     .\n'));
});

test('--verbose alinha páginas com vários dígitos', (t) => {
  const file = temporary(t, '5\n1234\n7\n');
  const { stdout } = cli([...base('fifo', '2', file), '--verbose']);
  assert.ok(stdout.startsWith(
    ' 1  ref=5     [5    .   ]  falta\n' +
    ' 2  ref=1234  [5    1234]  falta\n' +
    ' 3  ref=7     [7    1234]  falta (remove 5)\n',
  ), stdout);
});

test('traço vazio: métricas zeradas', (t) => {
  const result = cli(base('opt', '2', temporary(t, '# vazio\n')));
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Referências: 0\nFaltas de página: 0\nTaxa de faltas: 0\.00%/);
});

test('atalho ./pager (sistemas Unix)', { skip: process.platform === 'win32' }, () => {
  const result = spawnSync(path.join(ROOT, 'pager'), base(), { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.stdout, SUMMARY);
});

test('--help', () => {
  const result = cli(['--help']);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^Uso: node pager\.js/);
});

const USAGE_ERRORS = {
  'sem argumentos': [],
  'sem --trace': ['--algo', 'lru', '--frames', '3'],
  'sem --frames': ['--algo', 'lru', '--trace', 'belady.trace'],
  'sem --algo': ['--frames', '3', '--trace', 'belady.trace'],
  'algoritmo desconhecido': base('xyz'),
  'algoritmo herdado de objeto': base('toString'),
  'frames zero': base('lru', '0'),
  'frames negativo': base('lru', '-2'),
  'frames decimal': base('lru', '2.5'),
  'frames em texto': base('lru', 'três'),
  'frames vazio': base('lru', ''),
  'frames em notação científica': base('lru', '1e3'),
  'frames acima do limite': base('lru', '1000001'),
  'argumento desconhecido': [...base(), '--x'],
  'argumento repetido': [...base(), '--algo', 'fifo'],
  'valor ausente': ['--algo', '--frames', '3', '--trace', 'belady.trace'],
  'último valor ausente': ['--algo', 'lru', '--frames', '3', '--trace'],
};

for (const [name, args] of Object.entries(USAGE_ERRORS)) {
  test(`erro de uso (código 2): ${name}`, () => {
    const result = cli(args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Erro: .+\n\nUso: /);
  });
}

test('arquivo inexistente e diretório (código 1)', () => {
  for (const [trace, message] of [['nao-existe.trace', /arquivo não encontrado/], ['src', /diretório/]]) {
    const result = cli(base('lru', '3', trace));
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.doesNotMatch(result.stderr, /\n\s+at /); // sem pilha de execução
  }
});

test('traço inválido informa arquivo e linha, sem saída parcial', (t) => {
  const result = cli([...base('lru', '3', temporary(t, '1\n2\nabc\n')), '--verbose']);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /um traço\.trace", linha 3: número de página inválido/);
});

test('traço grande com --verbose não perde linhas', (t) => {
  const lines = Array.from({ length: 200000 }, (_, i) => (i * 7919) % 1000).join('\n');
  const result = cli([...base('opt', '64', temporary(t, lines)), '--verbose']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trimEnd().split('\n').length, 200000 + 10);
});

test('saída cortada por pipe não gera erro', { skip: process.platform === 'win32' }, (t) => {
  const file = temporary(t, '1\n2\n3\n'.repeat(100000));
  const result = spawnSync('sh', ['-c', '"$0" "$1" --algo fifo --frames 2 --trace "$2" --verbose | head -n 1',
    process.execPath, PAGER, file], { encoding: 'utf8' });
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /ref=1/);
});
