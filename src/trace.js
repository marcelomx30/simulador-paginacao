/*
 * Leitura de arquivos .trace (cadeia de referências).
 *
 * Formato (uma referência por linha):
 *   <página> [R|W]      sem letra, o acesso é uma leitura
 *   # comentário        ignorado
 *   (linha em branco)   ignorada
 *
 * Este arquivo roda no Node.js (CLI e testes) e no navegador (visualização).
 */
(function () {
  'use strict';

  /** Erro de conteúdo do traço; `line` é o número da linha (a partir de 1). */
  class TraceError extends Error {
    constructor(line, message) {
      super(`linha ${line}: ${message}`);
      this.name = 'TraceError';
      this.line = line;
    }
  }

  /** Corta textos longos para que a mensagem de erro continue legível. */
  function excerpt(text) {
    return JSON.stringify(text.length > 40 ? `${text.slice(0, 40)}...` : text);
  }

  /**
   * Converte o texto de um arquivo .trace em uma lista de referências.
   *
   * @param {string} text conteúdo completo do arquivo
   * @returns {{page: number, write: boolean}[]}
   * @throws {TraceError} se alguma linha não seguir o formato
   */
  function parseTrace(text) {
    const references = [];
    // Remove o BOM que alguns editores do Windows gravam no início do arquivo.
    const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);

    for (let i = 0; i < lines.length; i++) {
      const content = lines[i].trim();
      if (content === '' || content.startsWith('#')) continue;

      const fields = content.split(/\s+/);
      if (fields.length > 2) {
        throw new TraceError(i + 1, `esperado "<página> [R|W]", encontrado ${excerpt(content)}`);
      }

      const [pageText, mode = 'R'] = fields;
      if (!/^\d+$/.test(pageText)) {
        throw new TraceError(i + 1, `número de página inválido: ${excerpt(pageText)} (use um inteiro >= 0)`);
      }
      const page = Number(pageText);
      // Acima de 2^53 - 1 dois números diferentes poderiam virar a mesma página.
      if (!Number.isSafeInteger(page)) {
        throw new TraceError(i + 1, `número de página grande demais: ${excerpt(pageText)}`);
      }
      if (!/^[RW]$/i.test(mode)) {
        throw new TraceError(i + 1, `tipo de acesso inválido: ${excerpt(mode)} (use R ou W)`);
      }

      references.push({ page, write: mode.toUpperCase() === 'W' });
    }
    return references;
  }

  const api = { parseTrace, TraceError };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else Object.assign((globalThis.Pager = globalThis.Pager || {}), api);
})();
