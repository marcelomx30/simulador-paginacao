# Simulador de substituição de páginas

Atividade prática de Sistemas Operacionais (2026). Simula FIFO, LRU, Ótimo,
Segunda Chance/Clock, NRU, LFU e MFU sobre um arquivo `.trace`, pela linha de
comando ou por uma visualização web passo a passo.

## Requisitos

- [Node.js](https://nodejs.org) 20 ou mais recente (testado nas versões 20, 24 e 25).
- Nenhuma dependência externa: não há `npm install` nem etapa de compilação.
- Visualização: um navegador atual.

## Linha de comando

Execute dentro da pasta do projeto:

```sh
node pager.js --algo <ALGO> --frames <N> --trace <arquivo> [--verbose]
```

No Linux e no macOS também vale a forma do enunciado, `./pager ...`.

| Parâmetro | Valor |
|---|---|
| `--algo` | `fifo`, `lru`, `opt`, `clock`, `nru`, `lfu` ou `mfu` |
| `--frames` | inteiro de 1 a 1000000 |
| `--trace` | caminho de qualquer arquivo de referências |
| `--verbose` | opcional: uma linha por referência antes do resumo |
| `--help` | mostra a ajuda |

Exemplo:

```sh
node pager.js --algo lru --frames 3 --trace silberschatz2001.trace
```

```text
Algoritmo: LRU
Frames: 3
Referências: 20
Faltas de página: 12
Taxa de faltas: 60.00%
Evicções: 9
Escritas em disco: 0
Conjunto residente final:
frame_ids:   0   1   2
page_ids:    1   0   7
```

Com `--verbose`:

```sh
node pager.js --algo fifo --frames 3 --trace escritas.trace --verbose
```

Cada linha traz o passo, a página, o conteúdo dos frames (`.` = vazio) e o
resultado: `acerto`, `falta`, `falta (remove P)` ou
`falta (remove P, escrita em disco)`.

Códigos de saída: `0` sucesso, `1` problema no arquivo de traço, `2` argumentos
inválidos. Erros vão para a saída de erro e indicam a linha do traço.

## Formato do traço

Uma referência por linha: número da página (inteiro maior ou igual a 0) e,
opcionalmente, `R` (leitura, padrão) ou `W` (escrita). Linhas em branco e
linhas iniciadas por `#` são ignoradas.

```text
# comentário
7
0 R
1 W
```

## Visualização web (bônus)

Abra o arquivo `web/index.html` no navegador (duplo clique). Não precisa de
servidor nem de internet. Mantenha as pastas `web/` e `src/` juntas. A fonte
Archivo (licença em `web/OFL.txt`) vai embutida em `web/fonts.css`.

1. Escolha o algoritmo e o número de frames.
2. Selecione um arquivo `.trace` (ou arraste-o para a página).
3. Navegue pela simulação:

| Ação | Botão | Teclado |
|---|---|---|
| Voltar um passo | Voltar | ← |
| Avançar um passo | Avançar | → |
| Voltar ao início | Início | Home |
| Ir direto ao resultado final | Executar tudo | End |
| Animar ou pausar | Reproduzir / Pausar | Espaço |

Também há um controle deslizante, a escolha de velocidade e o diagrama do
histórico (referências no topo, frames empilhados), em que cada número de passo
é clicável. Para cada referência a página
mostra todos os frames, acerto ou falta, a página que entrou, a que saiu, a
escrita em disco, o motivo da escolha e os bits e contadores usados pelo
algoritmo. O frame trocado indica também qual página saiu dele e se ela foi
gravada em disco. Desmarque "Mostrar traço inteiro", nas métricas, para não
antecipar o resultado final. Em telas pequenas o botão "Simular" some depois do
carregamento, pois qualquer mudança de configuração já refaz a simulação. Mudar o algoritmo ou o número de frames reinicia no passo 0 com o
mesmo arquivo. Se o arquivo for editado, selecione-o novamente.

## Testes

```sh
npm test           # motor, parser, CLI e tabelas do enunciado
npm run test:web   # interface em um Chromium real (Node 22+ e Chromium/Chrome)
```

`npm` só é usado como atalho; nada é baixado. Se o navegador não for achado,
informe o caminho na variável `CHROME_PATH`. Sem navegador, o teste web é
marcado como ignorado.

## Comparações e experimentos

```sh
node scripts/comparar.js --frames 3,4 silberschatz2001.trace belady.trace
node scripts/comparar.js --frames 3 escritas.trace
node scripts/localidade.js
```

A análise está em [DECISOES.md](DECISOES.md).

## Organização

```text
pager.js, pager            linha de comando (e atalho para Unix)
src/trace.js               leitura do arquivo .trace
src/frame.js               estrutura de controle de cada frame
src/policies.js            os sete algoritmos
src/simulator.js           motor da simulação e métricas
src/format.js              saída em texto
src/replay.js              voltar e avançar passos (interface web)
web/                       visualização (HTML, CSS e JavaScript)
tests/                     testes automatizados
scripts/                   comparação e experimento de localidade
analise/                   traços pequenos que mostram a anomalia de Belady
silberschatz2001.trace, belady.trace, escritas.trace
```

## Limitações

- A interface web aceita até 1024 frames, 200000 referências e 10 MB por
  arquivo; a tabela de histórico aparece com até 32 frames. A linha de comando
  não tem esses limites (só o teto de 1000000 frames).
- O traço é carregado inteiro na memória (o Ótimo precisa conhecer o futuro).
- Números de página vão até 9007199254740991 (2⁵³ − 1).
