#!/usr/bin/env node
/*
 * Simulador de substituição de páginas - interface de linha de comando.
 *
 *   node pager.js --algo <ALGO> --frames <N> --trace <arquivo> [--verbose]
 */
'use strict';

const fs = require('node:fs');
const { parseTrace, TraceError } = require('./src/trace.js');
const { ALGORITHMS } = require('./src/policies.js');
const { Simulator } = require('./src/simulator.js');
const { verboseWidths, formatStep, formatSummary } = require('./src/format.js');

/** Limite de segurança: acima disso a tabela de frames esgotaria a memória. */
const MAX_FRAMES = 1_000_000;

const USAGE = `Uso: node pager.js --algo <ALGO> --frames <N> --trace <arquivo> [--verbose]

  --algo     ${Object.keys(ALGORITHMS).join(', ')}
  --frames   número de frames (inteiro de 1 a ${MAX_FRAMES})
  --trace    arquivo de referências (.trace)
  --verbose  mostra o estado dos frames a cada referência
  --help     mostra esta ajuda`;

/** Erro nos argumentos: a mensagem é seguida da ajuda. */
class UsageError extends Error {}

/** Interpreta os argumentos; aceita "--opção valor" em qualquer ordem. */
function parseArguments(argv) {
  const options = { verbose: false, help: false };
  const seen = new Set();

  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
      return options;
    }
    if (!['--algo', '--frames', '--trace', '--verbose'].includes(argument)) {
      throw new UsageError(`argumento desconhecido: ${argument}`);
    }
    if (seen.has(argument)) throw new UsageError(`argumento repetido: ${argument}`);
    seen.add(argument);

    if (argument === '--verbose') {
      options.verbose = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) {
      throw new UsageError(`falta o valor de ${argument}`);
    }
    options[argument.slice(2)] = value;
  }

  for (const name of ['algo', 'frames', 'trace']) {
    if (options[name] === undefined) throw new UsageError(`argumento obrigatório ausente: --${name}`);
  }

  options.algo = options.algo.toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(ALGORITHMS, options.algo)) {
    throw new UsageError(`algoritmo desconhecido: ${options.algo}`);
  }

  const frames = /^\d+$/.test(options.frames) ? Number(options.frames) : NaN;
  if (!(frames >= 1 && frames <= MAX_FRAMES)) {
    throw new UsageError(`--frames deve ser um inteiro de 1 a ${MAX_FRAMES}: ${options.frames}`);
  }
  options.frames = frames;
  return options;
}

/** Lê e interpreta o arquivo de traço indicado pelo usuário. */
function readTrace(path) {
  let text;
  try {
    text = fs.readFileSync(path, 'utf8');
  } catch (error) {
    const reasons = {
      ENOENT: 'arquivo não encontrado',
      EISDIR: 'o caminho é um diretório',
      EACCES: 'sem permissão de leitura',
    };
    throw new Error(`não foi possível ler "${path}": ${reasons[error.code] || error.message}`);
  }
  try {
    return parseTrace(text);
  } catch (error) {
    if (error instanceof TraceError) throw new Error(`traço inválido "${path}", ${error.message}`);
    throw error;
  }
}

/**
 * Agrupa linhas em blocos antes de escrever, para o modo verbose continuar
 * rápido em traços grandes sem guardar a saída inteira na memória.
 */
function createWriter(fd) {
  let buffer = '';
  const flush = () => {
    let bytes = Buffer.from(buffer, 'utf8');
    while (bytes.length > 0) {
      try {
        bytes = bytes.subarray(fs.writeSync(fd, bytes));
      } catch (error) {
        if (error.code !== 'EAGAIN') throw error; // pipe cheio: tenta de novo
      }
    }
    buffer = '';
  };
  return {
    line(text) {
      buffer += `${text}\n`;
      if (buffer.length >= 65536) flush();
    },
    flush,
  };
}

/** Ponto de entrada. Devolve o código de saída: 0 ok, 1 traço, 2 argumentos. */
function main(argv) {
  try {
    const options = parseArguments(argv);
    if (options.help) {
      process.stdout.write(`${USAGE}\n`);
      return 0;
    }

    const references = readTrace(options.trace);
    const simulator = new Simulator({
      references,
      frameCount: options.frames,
      algorithm: options.algo,
    });
    const output = createWriter(1);

    if (options.verbose) {
      const widths = verboseWidths(references);
      simulator.run((result) => output.line(formatStep(result, simulator.frames, widths)));
    } else {
      simulator.run();
    }
    output.line(formatSummary(simulator));
    output.flush();
    return 0;
  } catch (error) {
    // Quem lê a saída fechou o pipe (ex.: "| head"): encerra em silêncio.
    if (error.code === 'EPIPE') return 0;
    process.stderr.write(`Erro: ${error.message}\n`);
    if (error instanceof UsageError) {
      process.stderr.write(`\n${USAGE}\n`);
      return 2;
    }
    return 1;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { main, parseArguments, MAX_FRAMES };
