'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTrace, TraceError } = require('../src/trace.js');
const { loadTrace } = require('./helpers.js');

const read = (page) => ({ page, write: false });
const write = (page) => ({ page, write: true });

test('os quatro tipos de linha do enunciado', () => {
  assert.deepEqual(parseTrace('7\n0 R\n1 W\n# texto\n'), [read(7), read(0), write(1)]);
});

test('ignora linhas em branco, comentários e espaços nas bordas', () => {
  const text = '\n   \n# a\n   # recuado\n#sem espaço\n  3  \n\t4\tW\t\n\n';
  assert.deepEqual(parseTrace(text), [read(3), write(4)]);
});

test('aceita CRLF, CR, BOM, minúsculas e falta de quebra no final', () => {
  assert.deepEqual(parseTrace('﻿1 w\r\n2 r\r3'), [write(1), read(2), read(3)]);
});

test('zeros à esquerda representam a mesma página', () => {
  assert.deepEqual(parseTrace('007\n7'), [read(7), read(7)]);
});

test('arquivo vazio ou só com comentários não tem referências', () => {
  assert.deepEqual(parseTrace(''), []);
  assert.deepEqual(parseTrace('# nada\n\n'), []);
});

test('aceita o maior inteiro representável com exatidão', () => {
  assert.deepEqual(parseTrace('9007199254740991'), [read(Number.MAX_SAFE_INTEGER)]);
});

for (const line of ['a', '-1', '+1', '1.5', '0x10', '1e3', '1W', 'W 1', '1 X', '1 RW',
  '1 R W', '1 2', '1,2', '1 # comentário', '9007199254740992']) {
  test(`rejeita a linha ${JSON.stringify(line)} informando o número dela`, () => {
    assert.throws(() => parseTrace(`# cabeçalho\n5\n${line}\n6`), (error) => {
      assert.ok(error instanceof TraceError);
      assert.equal(error.line, 3);
      assert.match(error.message, /^linha 3: /);
      return true;
    });
  });
}

test('mensagem de erro corta linhas muito longas', () => {
  assert.throws(() => parseTrace('x'.repeat(100000)), (error) => error.message.length < 200);
});

test('os três arquivos de traço têm o conteúdo do enunciado', () => {
  const compact = (name) => loadTrace(name)
    .map((r) => `${r.page}${r.write ? 'W' : ''}`).join(' ');
  assert.equal(compact('silberschatz2001.trace'), '7 0 1 2 0 3 0 4 2 3 0 3 2 1 2 0 1 7 0 1');
  assert.equal(compact('belady.trace'), '1 2 3 4 1 2 5 1 2 3 4 5');
  assert.equal(compact('escritas.trace'), '1W 2 3W 1 4 2W 5 3 1W 4');
});
