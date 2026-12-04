# CajuCoin (CAJU)

Token ERC-20 de engajamento estudantil do curso de Ciência da Computação da UESPI, publicado na rede de testes Ethereum Sepolia.

Alunos **ganham** CAJU participando de eventos, monitorias, maratonas de programação e projetos, e **gastam** CAJU em minicursos, impressões e produtos do curso. Todo CAJU gasto é **queimado**: sai de circulação, o que mantém a moeda escassa e dá valor à participação.

Trabalho da Prova Prática 2 da disciplina Blockchain, Smart Contracts e Web3.
Autores: João Emanuel Nery da Silva e Rebeka Beatriz Gonçalves de Oliveira.

## Contrato publicado

| | |
|---|---|
| Rede | Ethereum Sepolia (chainId 11155111) |
| Endereço | `0x25a5Df1D11D0377ACA1ED977A0032780f0f394e7` |
| Etherscan | https://sepolia.etherscan.io/token/0x25a5Df1D11D0377ACA1ED977A0032780f0f394e7 |
| Hash do deploy | `0xe9702a29e3d6f0056b3d9c7129bf5d52d521bc96d698d1a13fe408bc060f39fe` |

## Tokenomics

| Item | Valor |
|---|---|
| Nome / símbolo | CajuCoin / CAJU |
| Casas decimais | 18 |
| Supply máximo | 1.000.000 CAJU, garantido pelo contrato |
| Supply inicial | 500.000 CAJU (50%), criados no deploy para a tesouraria |
| Reserva de recompensas | 500.000 CAJU (50%), criados aos poucos, só por emissores autorizados |
| Saída de circulação | todo resgate queima os tokens gastos |

**Distribuição.** A tesouraria (carteira que fez o deploy) começa com metade do supply e o usa para premiações e eventos. A outra metade não existe ainda: só pode ser emitida como recompensa, por carteiras autorizadas (professores, organizadores de evento), e o contrato recusa qualquer emissão que passe de 1.000.000 CAJU.

**Utilidade.**

| Ganha CAJU | Gasta CAJU (e queima) |
|---|---|
| Presença em evento, palestra ou semana acadêmica | Minicurso (20 CAJU) |
| Monitoria | Impressões, 50 páginas (10 CAJU) |
| Maratona de programação, hackathon | Inscrição em evento (15 CAJU) |
| Projetos de extensão | Camiseta do curso (60 CAJU) |

## Funcionalidades

Padrão ERC-20, implementado sem bibliotecas: `name`, `symbol`, `decimals`, `totalSupply`, `balanceOf`, `transfer`, `approve`, `allowance`, `transferFrom` e os eventos `Transfer` e `Approval`.

Funcionalidades extras:

- **Mint com teto** (`recompensar`): emissores autorizados criam CAJU para um aluno, com motivo registrado no evento `Recompensa`.
- **Mint em lote** (`recompensarEmLote`): o mesmo valor para até 100 alunos numa transação, mais barato que transações separadas (nos testes locais, 47% menos gas para 10 alunos).
- **Burn** (`resgatar`): o aluno gasta CAJU num item, e o valor é destruído (evento `Resgate`).
- **Pausa** (`pausar` / `despausar`): o dono congela transferências, emissões e resgates numa emergência.
- **Controle de acesso**: dono do contrato e lista de emissores (`definirEmissor`, `transferirPropriedade`).

## Arquitetura

```
Navegador (frontend/)  ──leitura (view, sem gas)──►  RPC da Sepolia  ──►  Contrato CajuCoin
        │                                                                     ▲
        └──► MetaMask ──transação assinada (paga gas)─────────────────────────┘
```

- `contracts/CajuCoin.sol`: smart contract em Solidity 0.8.24.
- `frontend/`: HTML, CSS e JavaScript puros, com ethers.js v6. Conecta a MetaMask, mostra saldo, transfere, resgata, tem painéis de emissor e de dono e um dashboard com atividade recente e maiores saldos, lidos dos eventos do contrato.

## Como executar

**Frontend.** Em `frontend/app.js`, confira `ENDERECO_CONTRATO` e `BLOCO_DEPLOY`. Depois sirva a pasta por HTTP, porque a MetaMask não funciona em `file://`:

```bash
cd frontend
python -m http.server 8000
# abra http://localhost:8000
```

Ou, no VS Code, use a extensão Live Server em `frontend/index.html`.

**Testes** (Node.js 18 ou superior):

```bash
npm install
npm test
```

São 53 verificações numa blockchain local (Ganache): metadados, transferências, permissões, mint, lote, burn, pausa, controle de acesso e teto do supply.

## Estrutura

```
projeto-token/
├── contracts/CajuCoin.sol
├── frontend/          index.html, app.js, ethers.umd.min.js
├── scripts/compilar.js
├── test/testes.js
├── README.md
└── relatorio.pdf
```

## Licença

MIT
