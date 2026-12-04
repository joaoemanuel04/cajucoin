// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title  CajuCoin (CAJU)
 * @notice Token ERC-20 de engajamento estudantil do curso de Computação.
 *
 * Como funciona:
 *  - Alunos GANHAM CAJU participando de eventos, monitorias, maratonas de
 *    programação e projetos. Quem paga a recompensa é um "emissor"
 *    autorizado (professor, organizador de evento, centro acadêmico).
 *  - Alunos GASTAM CAJU em minicursos, impressões e produtos. O valor gasto
 *    é QUEIMADO (sai de circulação), o que mantém a moeda escassa.
 *  - Alunos podem TRANSFERIR CAJU entre si livremente.
 *
 * Tokenomics:
 *  - Supply máximo: 1.000.000 CAJU (nunca pode passar disso).
 *  - No deploy: 500.000 CAJU vão para a tesouraria (carteira do dono).
 *  - Os outros 500.000 só podem ser criados aos poucos, como recompensa.
 *
 * Implementação própria do padrão ERC-20 (EIP-20), sem bibliotecas, para
 * deixar visíveis os mappings de saldo e de permissão e cada require.
 *
 * Funcionalidades extras: mint com teto (recompensar), mint em lote,
 * burn (resgatar) e pausa de emergência.
 */
contract CajuCoin {

    // ------------------------------------------------------------------
    // Metadados do token (o padrão ERC-20 pede name, symbol e decimals)
    // ------------------------------------------------------------------

    string public constant name = "CajuCoin";
    string public constant symbol = "CAJU";
    uint8  public constant decimals = 18;

    /// 1 CAJU = 10^18 unidades mínimas, como 1 ETH = 10^18 wei.
    uint256 public constant SUPPLY_MAXIMO = 1_000_000 * 10 ** 18;
    uint256 public constant SUPPLY_INICIAL = 500_000 * 10 ** 18;

    /// Limite do envio em lote, para a transação não estourar o gas do bloco.
    uint256 public constant MAX_LOTE = 100;

    // ------------------------------------------------------------------
    // Estado
    // ------------------------------------------------------------------

    /// Total de CAJU em circulação. Sobe no mint e desce no burn.
    uint256 public totalSupply;

    address public dono;
    bool public pausado;

    /// Controle de saldo: carteira => quantidade de CAJU.
    /// Por ser public, o Solidity cria a função balanceOf(address).
    mapping(address => uint256) public balanceOf;

    /// Permissões: dono dos tokens => quem pode gastar => quanto.
    /// Usado por approve/transferFrom (por exemplo, a loja do CA cobrar).
    mapping(address => mapping(address => uint256)) public allowance;

    /// Carteiras autorizadas a pagar recompensas (criar CAJU novo).
    mapping(address => bool) public emissores;

    // ------------------------------------------------------------------
    // Eventos
    // ------------------------------------------------------------------

    // Exigidos pelo padrão ERC-20 (carteiras e o Etherscan leem estes dois)
    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    // Próprios do CajuCoin
    event Recompensa(address indexed aluno, uint256 valor, string motivo);
    event Resgate(address indexed aluno, uint256 valor, string item);
    event EmissorAlterado(address indexed conta, bool autorizado);
    event PausaAlterada(bool pausado);
    event DonoTransferido(address indexed anterior, address indexed novo);

    // ------------------------------------------------------------------
    // Modifiers
    // ------------------------------------------------------------------

    modifier apenasDono() {
        require(msg.sender == dono, "Apenas o dono");
        _;
    }

    modifier apenasEmissor() {
        require(emissores[msg.sender], "Apenas emissor autorizado");
        _;
    }

    modifier quandoAtivo() {
        require(!pausado, "Token pausado");
        _;
    }

    // ------------------------------------------------------------------
    // Constructor: roda uma vez, no deploy
    // ------------------------------------------------------------------

    constructor() {
        dono = msg.sender;
        emissores[msg.sender] = true;
        emit EmissorAlterado(msg.sender, true);
        _emitir(msg.sender, SUPPLY_INICIAL);
    }

    // ------------------------------------------------------------------
    // Funções do padrão ERC-20
    // ------------------------------------------------------------------

    /// Envia CAJU da sua carteira para outra.
    function transfer(address para, uint256 valor) public quandoAtivo returns (bool) {
        _transferir(msg.sender, para, valor);
        return true;
    }

    /// Autoriza `gastador` a mover até `valor` dos seus CAJU.
    /// Para trocar uma permissão existente com segurança, zere antes.
    function approve(address gastador, uint256 valor) public returns (bool) {
        require(gastador != address(0), "Gastador invalido");
        allowance[msg.sender][gastador] = valor;
        emit Approval(msg.sender, gastador, valor);
        return true;
    }

    /// Move CAJU de `de` para `para`, gastando a permissão dada por `de`.
    function transferFrom(address de, address para, uint256 valor) public quandoAtivo returns (bool) {
        uint256 permitido = allowance[de][msg.sender];
        // Permissão "infinita" (o maior uint256) não é descontada: economiza gas.
        if (permitido != type(uint256).max) {
            require(permitido >= valor, "Permissao insuficiente");
            unchecked { allowance[de][msg.sender] = permitido - valor; }
        }
        _transferir(de, para, valor);
        return true;
    }

    // ------------------------------------------------------------------
    // Extra 1: Mint com teto (recompensa)
    // ------------------------------------------------------------------

    /// Paga uma recompensa criando CAJU novo para o aluno.
    function recompensar(address aluno, uint256 valor, string calldata motivo)
        public apenasEmissor quandoAtivo
    {
        require(valor > 0, "Valor deve ser maior que zero");
        require(bytes(motivo).length > 0, "Motivo obrigatorio");
        _emitir(aluno, valor);
        emit Recompensa(aluno, valor, motivo);
    }

    /// Paga a mesma recompensa a vários alunos numa transação só
    /// (ex.: todos os presentes num evento). Mais barato que N transações.
    function recompensarEmLote(address[] calldata alunos, uint256 valor, string calldata motivo)
        public apenasEmissor quandoAtivo
    {
        uint256 n = alunos.length;
        require(n > 0 && n <= MAX_LOTE, "Lote vazio ou maior que 100");
        require(valor > 0, "Valor deve ser maior que zero");
        require(bytes(motivo).length > 0, "Motivo obrigatorio");
        require(totalSupply + valor * n <= SUPPLY_MAXIMO, "Supply maximo excedido");

        for (uint256 i = 0; i < n; ) {
            _emitir(alunos[i], valor);
            emit Recompensa(alunos[i], valor, motivo);
            unchecked { ++i; } // i < 100: nunca transborda
        }
    }

    // ------------------------------------------------------------------
    // Extra 2: Burn (resgate)
    // ------------------------------------------------------------------

    /// O aluno gasta CAJU num item; o valor é destruído.
    function resgatar(uint256 valor, string calldata item) public quandoAtivo {
        require(valor > 0, "Valor deve ser maior que zero");
        require(bytes(item).length > 0, "Item obrigatorio");
        uint256 saldo = balanceOf[msg.sender];
        require(saldo >= valor, "Saldo insuficiente");

        unchecked {
            balanceOf[msg.sender] = saldo - valor; // saldo >= valor, checado acima
            totalSupply -= valor;                  // totalSupply >= saldo de qualquer um
        }
        emit Transfer(msg.sender, address(0), valor);
        emit Resgate(msg.sender, valor, item);
    }

    // ------------------------------------------------------------------
    // Extra 3: Pausa de emergência
    // ------------------------------------------------------------------

    /// Congela transferências, recompensas e resgates (ex.: se uma carteira
    /// emissora for roubada). Consultas continuam funcionando.
    function pausar() public apenasDono {
        require(!pausado, "Ja esta pausado");
        pausado = true;
        emit PausaAlterada(true);
    }

    function despausar() public apenasDono {
        require(pausado, "Nao esta pausado");
        pausado = false;
        emit PausaAlterada(false);
    }

    // ------------------------------------------------------------------
    // Administração
    // ------------------------------------------------------------------

    function definirEmissor(address conta, bool autorizado) public apenasDono {
        require(conta != address(0), "Endereco invalido");
        require(emissores[conta] != autorizado, "Nada a alterar");
        emissores[conta] = autorizado;
        emit EmissorAlterado(conta, autorizado);
    }

    function transferirPropriedade(address novoDono) public apenasDono {
        require(novoDono != address(0), "Endereco invalido");
        emit DonoTransferido(dono, novoDono);
        dono = novoDono;
    }

    // ------------------------------------------------------------------
    // Consulta
    // ------------------------------------------------------------------

    /// Quanto CAJU ainda pode ser criado como recompensa.
    function supplyRestante() public view returns (uint256) {
        return SUPPLY_MAXIMO - totalSupply;
    }

    // ------------------------------------------------------------------
    // Funções internas
    // ------------------------------------------------------------------

    function _transferir(address de, address para, uint256 valor) internal {
        require(para != address(0), "Destino invalido");
        // Tokens enviados ao próprio contrato ficariam presos para sempre.
        require(para != address(this), "Nao envie para o contrato");
        uint256 saldo = balanceOf[de];
        require(saldo >= valor, "Saldo insuficiente");

        unchecked {
            balanceOf[de] = saldo - valor; // saldo >= valor, checado acima
            balanceOf[para] += valor;      // soma de saldos <= SUPPLY_MAXIMO
        }
        emit Transfer(de, para, valor);
    }

    function _emitir(address para, uint256 valor) internal {
        require(para != address(0), "Destino invalido");
        require(para != address(this), "Nao envie para o contrato");
        require(totalSupply + valor <= SUPPLY_MAXIMO, "Supply maximo excedido");

        totalSupply += valor;
        unchecked { balanceOf[para] += valor; } // limitado pelo SUPPLY_MAXIMO
        emit Transfer(address(0), para, valor);
    }
}
