/*
 * Controle mínimo de um Chromium sem janela pelo protocolo DevTools, sem
 * dependências externas (usa o WebSocket nativo do Node 22+).
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

/** Caminho de um navegador baseado em Chromium, ou null. */
function findBrowser() {
  const candidates = [process.env.CHROME_PATH, 'chromium', 'chromium-browser', 'google-chrome',
    'google-chrome-stable', 'microsoft-edge'].filter(Boolean);
  return candidates.find((name) => spawnSync(name, ['--version']).status === 0) || null;
}

async function launch(executable) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pager-web-'));
  const child = spawn(executable, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--disable-gpu', 'about:blank',
  ], { stdio: 'ignore' });

  // O navegador grava a porta escolhida neste arquivo quando está pronto.
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port;
  for (let i = 0; i < 200 && !port; i++) {
    await sleep(100);
    if (fs.existsSync(portFile)) port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  }
  if (!port) {
    child.kill();
    throw new Error('o navegador não iniciou');
  }

  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });

  let id = 0;
  const pending = new Map();
  const problems = []; // exceções e mensagens de erro/aviso da página
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method === 'Runtime.exceptionThrown') {
      problems.push(message.params.exceptionDetails.exception?.description
        || message.params.exceptionDetails.text);
    } else if (message.method === 'Runtime.consoleAPICalled'
      && ['error', 'warning'].includes(message.params.type)) {
      problems.push(message.params.args.map((a) => a.value ?? a.description).join(' '));
    } else if (message.method === 'Log.entryAdded'
      && ['error', 'warning'].includes(message.params.entry.level)) {
      problems.push(message.params.entry.text);
    }
  };

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });

  /** Avalia uma expressão na página e devolve o valor. */
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    }
    return result.value;
  }

  async function waitFor(expression, timeout = 20000) {
    const limit = Date.now() + timeout;
    while (Date.now() < limit) {
      if (await evaluate(expression)) return;
      await sleep(20);
    }
    throw new Error(`tempo esgotado esperando: ${expression}`);
  }

  async function close() {
    const exited = new Promise((resolve) => child.once('exit', resolve));
    socket.close();
    child.kill();
    await exited;
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }

  for (const domain of ['Runtime', 'Log', 'Page', 'DOM']) await send(`${domain}.enable`);
  return { send, evaluate, waitFor, close, problems };
}

module.exports = { findBrowser, launch };
