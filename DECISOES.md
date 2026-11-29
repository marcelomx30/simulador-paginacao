# Decisões de implementação

## 1. Linguagem

JavaScript, executado com Node.js, sem bibliotecas externas.

- O mesmo código de simulação roda no terminal e no navegador. A visualização
  não reimplementa nenhum algoritmo, então as duas interfaces não podem divergir
  nas regras.
- O professor precisa apenas do Node.js para a linha de comando e de um
  navegador para a visualização. Não há compilação nem instalação de pacotes.
- `node pager.js ...` é uma das formas de execução citadas no enunciado.

Custo dessa escolha: os inteiros são exatos só até 2⁵³ − 1 (o parser rejeita
valores maiores) e uma linguagem compilada seria mais rápida em traços muito
grandes.

Cada arquivo de `src/` funciona como módulo do Node (`require`) e como
`<script>` comum no navegador (objeto global `Pager`). Assim a página abre direto
do disco: módulos ES são bloqueados pelo navegador em `file://`.

## 2. Arquitetura

```mermaid
flowchart LR
  T[arquivo .trace] --> P[trace.js]
  P --> S[simulator.js]
  S --> F[frame.js]
  S --> A[policies.js]
  S --> C[pager.js + format.js: terminal]
  S --> R[replay.js] --> W[web/app.js: navegador]
```

O motor não imprime nada: ele processa uma referência e devolve o que
aconteceu. Terminal e página apenas apresentam esse resultado.

### Classes

| Classe | Arquivo | Responsabilidade |
|---|---|---|
| `Frame` | `frame.js` | um bloco da memória física e o controle da página nele |
| `Simulator` | `simulator.js` | acerto/falta, frame livre, evicção e métricas |
| `Policy`, `RankedPolicy` | `policies.js` | contrato das políticas e escolha da vítima com desempate |
| `FifoPolicy`, `LruPolicy`, `OptimalPolicy`, `ClockPolicy`, `NruPolicy`, `LfuPolicy`, `MfuPolicy` | `policies.js` | uma regra cada |
| `Replay` | `replay.js` | estados intermediários para voltar passos |
| `TraceError` | `trace.js` | erro de formato com o número da linha |

### Padrões de projeto

- **Strategy:** cada algoritmo é uma política intercambiável. O `Simulator` não
  tem nenhum `if` por algoritmo.
- **Template Method:** `RankedPolicy` faz a busca da vítima e o desempate; as
  subclasses só definem `rank(frame)`.
- **Factory:** `createPolicy(nome, referências)` cria a política de `--algo`.
- **Memento** (simplificado): o `Replay` guarda cópias do simulador para
  restaurar estados anteriores.

## 3. Estruturas de dados

### Controle de cada bloco (`Frame`)

O enunciado sugere uma estrutura por bloco com informações como id e tamanho:

| Campo | Conteúdo | Usado por |
|---|---|---|
| `id` | posição do frame (0, 1, 2, ...) | todos |
| `sizeBytes` | tamanho nominal do bloco (4096). Informativo: o traço traz números de página, então o tamanho não altera o resultado | documentação do bloco |
| `page` | página residente; `null` = livre | todos |
| `loadedAt` | passo da carga | FIFO e desempate |
| `lastUse` | passo do último acesso | LRU |
| `referenced` | bit R | Clock, NRU |
| `modified` | bit M | NRU, escritas em disco |
| `count` | acessos desde a carga | LFU, MFU |
| `nextUse` | passo do próximo acesso; `Infinity` = nunca | Ótimo |

### Demais estruturas

| Estrutura | Para quê | Custo |
|---|---|---|
| vetor `references` de `{page, write}` | a cadeia lida | O(n) de memória |
| vetor `frames` | memória física; também é a fila circular do Clock | O(f) |
| `Map` `pageTable` (página → frame) | saber se houve acerto | O(1) |
| vetor `nextAccess` (Ótimo) | próximo uso de cada posição, calculado uma vez de trás para frente | O(n) |
| inteiro `hand` (Clock) | ponteiro | O(1) |

Custo por referência: O(1) nos acertos; em uma evicção, uma varredura O(f) dos
frames (no Clock, no máximo uma volta e um frame). O NRU ainda gasta O(f) a cada
4 referências para zerar os bits R. Uma fila de prioridade deixaria a escolha em
O(log f), mas complicaria o desempate e o NRU sem ganho perceptível nos tamanhos
deste trabalho.

## 4. Regras de simulação

| Regra do enunciado | Implementação |
|---|---|
| menor frame livre | frames nunca são liberados, logo são ocupados em ordem: o próximo livre é o de índice igual ao número de páginas residentes |
| desempate: carga mais antiga | `RankedPolicy.chooseVictim` compara `rank` e depois `loadedAt` (único por carga) |
| FIFO / LRU | menor `loadedAt` / menor `lastUse` |
| Ótimo | maior `nextUse`; páginas sem próximo uso empatam em `Infinity` e saem primeiro |
| Clock | `hand` começa em 0 e só muda dentro de `chooseVictim`; carga em frame livre não o move. Segue o ponteiro, por isso não usa o desempate por carga |
| NRU | classe `2·R + M`; R zerado **depois** de processar a 4ª, 8ª, ... referência, inclusive a escolha de vítima daquele passo. M não é zerado |
| LFU / MFU | `count` começa em 1 no acesso que carrega a página e é descartado quando ela sai |
| escritas em disco | somadas somente na evicção de página com M = 1 |
| bit M | ligado por qualquer `W`; leituras não o apagam |

Contar a carga como 1 ou como 0 não muda a vítima, pois a diferença é igual para
todas as páginas. No Ótimo, quando várias páginas nunca voltam, a escolha entre
elas não altera o total de faltas, mas pode alterar o conjunto final e as
escritas em disco; a regra de carga mais antiga torna o resultado único.

### Decisões sobre a entrada

- Aceitos: espaços ou tabulações em volta e entre os campos, comentários com
  recuo, `r`/`w` minúsculos, finais de linha Windows e BOM.
- Rejeitados, com o número da linha: página negativa ou não inteira, letra
  diferente de R/W, campos a mais (inclusive comentário na mesma linha da
  referência).
- Traço sem referências: na linha de comando, métricas zeradas (taxa 0.00%); na
  interface, aviso de arquivo sem referências.
- O traço inteiro é validado antes da primeira linha de saída.
- A taxa de faltas é arredondada para duas casas.
- No `--verbose` e no conjunto final, as colunas se alargam quando as páginas têm
  mais de um dígito; com um dígito a saída é a do enunciado.
- O número de frames é limitado a 1000000 para evitar esgotar a memória.

## 5. Visualização

Página web estática, por permitir interface acessível sem instalar nada.

- **Voltar passos:** guardar todos os frames em todos os passos custaria
  O(n·f). O `Replay` guarda uma cópia a cada `max(16, ⌈√n⌉)` passos e refaz no
  máximo esse intervalo.
- **Identidade:** azul-marinho e amarelo, botões e painéis arredondados. No
  histórico, como no diagrama de livro-texto, as referências ficam em cima e os
  frames empilhados em cada coluna: amarelo para a falta, azul-marinho para o
  acerto. Um só tema, claro.
- **Hierarquia:** configuração no cabeçalho e controles compactos; depois o
  diagrama, a lista de frames do passo e, no desktop, as métricas ao lado.
- **Tipografia:** Archivo (SIL OFL), embutida em `web/fonts.css` para funcionar
  aberta do disco e sem internet.
- **Interação:** ícones em SVG; "Avançar" (amarelo) e "Reproduzir" (azul-marinho)
  são os botões preenchidos; os frames mudam sem animação, para a navegação
  repetida pelo teclado ser imediata.
- **Histórico:** mostra 20 colunas por vez; passos futuros ficam em branco.
- **Acessibilidade:** acerto e falta têm texto além da cor; uso por
  teclado; foco visível; avisos para leitor de tela; layout para telas pequenas.
- **Segurança:** o conteúdo do arquivo é inserido apenas como texto e não é
  enviado pela rede.

## 6. Resultados nos traços principais

Faltas de página (as colunas de 3 e 4 frames são as pedidas; as demais ajudam a
ver a curva). Nestes dois traços, evicções = faltas − frames e escritas em disco
= 0; a taxa de faltas é faltas ÷ 20 ou faltas ÷ 12. Reproduza com
`node scripts/comparar.js --frames 1,2,3,4,5,6,7 silberschatz2001.trace belady.trace`.

### silberschatz2001.trace

| Frames | FIFO | LRU | Ótimo | Clock | NRU | LFU | MFU |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 20 | 20 | 20 | 20 | 20 | 20 | 20 |
| 2 | 15 | 17 | 13 | 15 | 16 | 15 | 15 |
| **3** | **15** | **12** | **9** | **14** | **10** | **13** | **15** |
| **4** | **10** | **8** | **8** | **9** | **9** | **9** | **12** |
| 5 | 9 | 7 | 7 | 9 | 8 | 7 | 8 |
| 6 | 6 | 6 | 6 | 6 | 6 | 6 | 6 |
| 7 | 6 | 6 | 6 | 6 | 6 | 6 | 6 |

### belady.trace

| Frames | FIFO | LRU | Ótimo | Clock | NRU | LFU | MFU |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 12 | 12 | 12 | 12 | 12 | 12 | 12 |
| 2 | 12 | 12 | 9 | 12 | 12 | 12 | 12 |
| **3** | **9** | **10** | **7** | **9** | **10** | **10** | **9** |
| **4** | **10** | **8** | **6** | **10** | **6** | **8** | **10** |
| 5 | 5 | 5 | 5 | 5 | 5 | 5 | 5 |
| 6 | 5 | 5 | 5 | 5 | 5 | 5 | 5 |
| 7 | 5 | 5 | 5 | 5 | 5 | 5 | 5 |

### escritas.trace (faltas / evicções / escritas em disco)

| Frames | FIFO | LRU | Ótimo | Clock | NRU | LFU | MFU |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 3 | 6/3/3 | 9/6/3 | 6/3/3 | 8/5/3 | 9/6/2 | 8/5/2 | 6/3/3 |

O NRU empata com o LRU em faltas, mas faz uma escrita a menos: entre páginas
com o mesmo R, prefere remover a não modificada.

## 7. Anomalia de Belady

A anomalia é ter **mais** faltas com **mais** frames.

**Nos traços pedidos:** em `silberschatz2001.trace` nenhum algoritmo a
apresenta. Em `belady.trace`, de 3 para 4 frames, **FIFO, Clock e MFU**
apresentam (9 → 10). LRU, Ótimo, NRU e LFU não.

### Por que o FIFO piora

A ordem de saída depende só da ordem de carga; os acessos não a mudam. Após o
passo 7, a memória com 3 frames tem {5, 1, 2} e a com 4 frames tem
{5, 2, 3, 4}: a página 1 está na memória menor e não está na maior. Com 4
frames, os acertos nas páginas 1 e 2 (passos 5 e 6) não as protegem; elas
continuam sendo as mais antigas, saem nos passos 7 e 8 e logo são pedidas outra
vez. Com 3 frames há acertos nos passos 8, 9 e 12 (9 faltas); com 4, só nos
passos 5 e 6 (10 faltas).

### Por que o Clock repete o FIFO

Nos acertos dos passos 5 e 6 (4 frames), os bits R de 1 e 2 já valiam 1, então o
acesso não acrescenta informação. No passo 7 todos têm R = 1: o ponteiro zera
todos, dá a volta e remove o frame 0, o mais antigo. Neste traço o Clock escolhe
exatamente as mesmas vítimas que o FIFO, com 3 e com 4 frames. Segunda chance só
ajuda quando os bits distinguem páginas usadas das não usadas.

### Por que o MFU piora

Ele remove a página mais acessada. Com 4 frames, os acertos nos passos 5 e 6
elevam os contadores de 1 e 2, que por isso saem nos passos 7 e 8 e são pedidas
de novo em seguida. Nos empates vale a carga mais antiga, e o resultado coincide
vítima a vítima com o do FIFO.

### Por que LRU e Ótimo não têm anomalia

O **LRU** é um algoritmo de pilha: com *n* frames a memória contém as *n*
páginas distintas usadas mais recentemente, um subconjunto das *n* + 1 que
estariam na memória maior. Todo acerto com *n* frames também é acerto com
*n* + 1, logo as faltas não podem aumentar.

O **Ótimo** produz o menor número de faltas possível para cada tamanho. Com
*n* + 1 frames ele poderia, no mínimo, ignorar o frame extra e repetir as
decisões de *n* frames; portanto o mínimo não cresce.

### NRU e LFU: sem anomalia aqui, mas não imunes

Nenhum dos dois garante a propriedade de inclusão:

- no **NRU**, a vítima depende de uma classe de apenas 4 valores, zerada em
  intervalos fixos, com desempate pela carga; o momento da carga muda com o
  número de frames;
- no **LFU** do enunciado, o contador zera quando a página sai. Como memórias de
  tamanhos diferentes removem páginas em momentos diferentes, os contadores
  passam a divergir. (Com contadores globais, nunca zerados, o LFU seria um
  algoritmo de pilha; não é esta a regra.)

Os traços em `analise/` foram encontrados por busca aleatória e comprovam que a
anomalia ocorre (verificado também pelos testes):

| Traço | Algoritmo | Menos frames | Mais frames |
|---|---|---:|---:|
| `anomalia-nru.trace` | NRU | 3 → 10 faltas | 4 → 11 faltas |
| `anomalia-lfu.trace` | LFU | 2 → 7 faltas | 3 → 8 faltas |
| `anomalia-clock.trace` | Clock | 4 → 7 faltas | 5 → 8 faltas |
| `anomalia-mfu.trace` | MFU | 2 → 5 faltas | 3 → 6 faltas |

```sh
node scripts/comparar.js --frames 3,4 analise/anomalia-nru.trace
```

No experimento, 600000 traços aleatórios curtos por algoritmo não produziram
anomalia em LRU nem no Ótimo, como a teoria prevê.

## 8. Localidade de referência

Programas tendem a usar por um tempo um pequeno **conjunto de trabalho** de
páginas. `node scripts/localidade.js` compara duas cadeias sintéticas de 20000
leituras sobre 50 páginas, com semente fixa: uma uniforme (sem localidade) e
outra em que 95% dos acessos caem em 8 páginas, conjunto que muda a cada 1000
referências.

Taxa de faltas **sem** localidade:

| Frames | FIFO | LRU | Ótimo | Clock | NRU | LFU | MFU |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 | 89.7% | 89.7% | 67.9% | 89.7% | 89.7% | 89.2% | 89.5% |
| 10 | 79.6% | 79.6% | 50.4% | 79.8% | 79.7% | 79.3% | 79.5% |
| 20 | 60.0% | 59.9% | 29.3% | 59.8% | 59.9% | 59.1% | 60.3% |

Taxa de faltas **com** localidade:

| Frames | FIFO | LRU | Ótimo | Clock | NRU | LFU | MFU |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 | 45.1% | 44.4% | 23.7% | 44.9% | 45.0% | 79.2% | 47.3% |
| 10 | 12.6% | 5.8% | 4.3% | 8.4% | 12.5% | 69.5% | 33.6% |
| 20 | 5.3% | 3.8% | 2.2% | 3.9% | 5.3% | 51.0% | 27.0% |

Observações deste experimento (não são regras gerais):

- Sem localidade, o passado quase não indica o futuro: os algoritmos realizáveis
  ficam próximos entre si e só o Ótimo, que conhece o futuro, se destaca.
- Com localidade, as faltas caem muito, sobretudo quando o conjunto de trabalho
  cabe na memória. LRU é o melhor realizável, seguido pelo Clock, que o aproxima
  com um único bit.
- O NRU fica perto do FIFO, provavelmente porque, com R zerado a cada 4
  referências, muitas páginas empatam na mesma classe e vale a carga mais antiga.
- LFU e MFU sofrem na troca de fase. No LFU, páginas antigas com contador alto
  permanecem e as novas, com contador baixo, saem. No MFU, as páginas mais usadas
  da fase atual são as primeiras candidatas.
- O Ótimo serve de limite inferior; não é implementável em um sistema real.

## 9. Verificação

- Todas as tabelas de resultados esperados do enunciado, o exemplo de saída e os
  10 primeiros passos do `--verbose` são testes automatizados.
- Os sete algoritmos são comparados, passo a passo, com uma segunda
  implementação em `tests/oracle.test.js` que recalcula tudo a partir do
  histórico, em 600 traços aleatórios cada.
- O Ótimo é comparado com uma busca exaustiva do mínimo de faltas.
- A interface é testada em um Chromium real contra os resultados do motor, passo
  a passo, avançando e voltando.
