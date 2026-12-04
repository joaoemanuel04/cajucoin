// =====================================================================
// CajuCoin — frontend (HTML + JavaScript puro + ethers.js v6)
// =====================================================================

// ---------------------------------------------------------------------
// 1. Configuração — preencha depois do deploy
// ---------------------------------------------------------------------

// Endereço do contrato (o Remix mostra em "Deployed Contracts").
const ENDERECO_CONTRATO = "0x25a5Df1D11D0377ACA1ED977A0032780f0f394e7";

// Número do bloco do deploy (Etherscan, na transação de criação).
// Serve para o dashboard ler o histórico desde o início. Com 0, lê só
// os ~9.000 blocos mais recentes (cerca de 30 horas na Sepolia).
const BLOCO_DEPLOY = 12266094;

const SEPOLIA = {
  chainIdHex: "0xaa36a7",            // 11155111 em hexadecimal
  chainId: 11155111n,
  explorer: "https://sepolia.etherscan.io",
};

// RPCs públicos, usados só para LEITURA quando não há MetaMask na Sepolia.
const RPCS_PUBLICOS = [
  "https://ethereum-sepolia-rpc.publicnode.com",
  "https://sepolia.drpc.org",
];

// ABI "legível" do ethers: as assinaturas das funções e eventos do contrato.
const ABI = [
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)",
  "function supplyRestante() view returns (uint256)",
  "function dono() view returns (address)",
  "function emissores(address) view returns (bool)",
  "function pausado() view returns (bool)",
  "function transfer(address para, uint256 valor) returns (bool)",
  "function recompensar(address aluno, uint256 valor, string motivo)",
  "function recompensarEmLote(address[] alunos, uint256 valor, string motivo)",
  "function resgatar(uint256 valor, string item)",
  "function pausar()",
  "function despausar()",
  "function definirEmissor(address conta, bool autorizado)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "event Recompensa(address indexed aluno, uint256 valor, string motivo)",
  "event Resgate(address indexed aluno, uint256 valor, string item)",
];

const DECIMAIS = 18;
const LIMITE_LOTE = 100;
const PASSO_BLOCOS = 9000; // muitos RPCs limitam getLogs a 10.000 blocos por consulta

// ---------------------------------------------------------------------
// 2. Estado
// ---------------------------------------------------------------------

// Endereços Ethereum têm um "checksum" nas maiúsculas/minúsculas (EIP-55).
// Normalizar aqui evita o erro "bad address checksum" se alguém digitar
// uma letra com a caixa errada.
const ENDERECO = ethers.getAddress(ENDERECO_CONTRATO.toLowerCase());
const iface = new ethers.Interface(ABI);

let providerLeitura = null;
let contratoLeitura = null;  // só leitura
let contratoEscrita = null;  // ligado ao signer da MetaMask
let contaAtual = null;
let saldoAtual = 0n;
let donoAtual = null;
let pausadoAtual = false;
let geracaoDashboard = 0; // evita que uma leitura antiga sobrescreva uma nova
let ultimoBlocoConhecido = 0; // bloco da última transação feita nesta página

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------
// 3. Utilitários
// ---------------------------------------------------------------------

// Escapa texto antes de ir para o innerHTML. Motivos e itens vêm da
// blockchain e qualquer emissor pode gravar qualquer texto: sem isso, XSS.
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// bigint em unidades mínimas -> "1.234,5"
function fmt(valor) {
  return Number(ethers.formatUnits(valor, DECIMAIS)).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

// Lê um campo de quantidade e converte para unidades mínimas.
// Aceita "10", "10.5" e "10,5". Devolve null se for inválido.
function lerValor(id) {
  let t = $(id).value.trim().replace(/\s/g, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,18})?$/.test(t)) return null;
  const v = ethers.parseUnits(t, DECIMAIS);
  return v > 0n ? v : null;
}

function abreviar(endereco) {
  return endereco.slice(0, 6) + "…" + endereco.slice(-4);
}

function linkEndereco(endereco) {
  return `<a class="end" href="${SEPOLIA.explorer}/address/${endereco}" target="_blank" rel="noopener">${abreviar(endereco)}</a>`;
}

function tempoRelativo(timestamp) {
  const s = Math.floor(Date.now() / 1000) - Number(timestamp);
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86400)} d`;
}

function mostrar(idCaixa, tipo, html) {
  const caixa = $(idCaixa);
  caixa.className = "resultado " + tipo;
  caixa.innerHTML = html;
}

// Erros do ethers/MetaMask -> mensagem legível.
// Quando um require() falha, a mensagem dele vem em e.reason.
function mensagemDeErro(e) {
  if (e.code === "ACTION_REJECTED" || e?.info?.error?.code === 4001) return "Transação cancelada na MetaMask.";
  if (e.code === "INSUFFICIENT_FUNDS") return "Sem SepoliaETH para pagar o gas. Peça num faucet.";
  const motivo = motivoDoRevert(e);
  if (motivo) return "O contrato recusou: " + motivo;
  return e.shortMessage || e.message || String(e);
}

// Acha a mensagem do require() em qualquer formato de erro.
// Cada carteira/RPC embrulha o erro de um jeito; quando o ethers não
// reconhece o formato, ele devolve "could not coalesce error" e perde o
// motivo. Aqui procuramos o motivo no erro inteiro:
//  1) e.reason, quando o ethers já decodificou;
//  2) os dados de revert padrão: 0x08c379a0 + string codificada em ABI
//     (é o que o Solidity gera para require(cond, "mensagem"));
//  3) o texto "execution reverted: mensagem" que alguns nós devolvem.
function motivoDoRevert(e) {
  if (e.reason) return e.reason;
  let texto = String(e.message || "");
  try {
    texto += " " + JSON.stringify(e, (_, v) => (typeof v === "bigint" ? v.toString() : v));
  } catch (_) { /* erro com referência circular: fica só a mensagem */ }
  const dados = texto.match(/0x08c379a0[0-9a-fA-F]{128,}/);
  if (dados) {
    try {
      return ethers.AbiCoder.defaultAbiCoder().decode(["string"], "0x" + dados[0].slice(10))[0];
    } catch (_) { /* dados incompletos: tenta o texto */ }
  }
  const frase = texto.match(/execution reverted:\s*([^"\\]+?)(?:"|\\|$)/i);
  if (frase) return frase[1].trim();
  return null;
}

// Simula, envia, espera o bloco e mostra o resultado.
// A simulação (staticCall) roda o contrato sem gravar nada: se um require
// for falhar, o usuário vê o motivo antes de abrir a MetaMask e não paga gas.
async function enviarTransacao(idCaixa, metodo, args, textoSucesso) {
  try {
    mostrar(idCaixa, "info", "Simulando a transação…");
    await contratoEscrita[metodo].staticCall(...args);
    mostrar(idCaixa, "info", "Confirme na MetaMask…");
    const tx = await contratoEscrita[metodo](...args);
    const linkTx = `<a href="${SEPOLIA.explorer}/tx/${tx.hash}" target="_blank" rel="noopener">ver no Etherscan</a>`;
    mostrar(idCaixa, "info", `Enviada. Aguardando o bloco… ${linkTx}`);
    const recibo = await tx.wait();
    ultimoBlocoConhecido = Math.max(ultimoBlocoConhecido, recibo.blockNumber);
    const custo = ethers.formatEther(recibo.gasUsed * (recibo.gasPrice ?? 0n));
    mostrar(idCaixa, "ok",
      `<strong>${textoSucesso}</strong><br>Bloco ${recibo.blockNumber} · gas ${recibo.gasUsed.toLocaleString("pt-BR")} · custo ${Number(custo).toFixed(6)} SepoliaETH · ${linkTx}`);
    atualizarTudo();
    return true;
  } catch (e) {
    mostrar(idCaixa, "bad", esc(mensagemDeErro(e)));
    return false;
  }
}

function exigirConexao(idCaixa) {
  if (contratoEscrita) return true;
  mostrar(idCaixa, "warn", "Conecte a MetaMask primeiro.");
  return false;
}

// ---------------------------------------------------------------------
// 4. Conexão
// ---------------------------------------------------------------------

async function criarProviderLeitura() {
  // Se a MetaMask já está na Sepolia, lê por ela.
  if (window.ethereum) {
    const p = new ethers.BrowserProvider(window.ethereum);
    if ((await p.getNetwork()).chainId === SEPOLIA.chainId) return p;
  }
  // Senão, tenta os RPCs públicos em ordem.
  for (const url of RPCS_PUBLICOS) {
    try {
      const p = new ethers.JsonRpcProvider(url, Number(SEPOLIA.chainId), { staticNetwork: true });
      await p.getBlockNumber();
      return p;
    } catch (_) { /* tenta o próximo */ }
  }
  throw new Error("Nenhum RPC da Sepolia respondeu.");
}

async function garantirSepolia() {
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA.chainIdHex }] });
  } catch (e) {
    if (e.code !== 4902) throw e; // 4902 = rede desconhecida pela MetaMask
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: SEPOLIA.chainIdHex, chainName: "Sepolia",
        nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
        rpcUrls: [RPCS_PUBLICOS[0]], blockExplorerUrls: [SEPOLIA.explorer],
      }],
    });
  }
}

async function conectar() {
  if (!window.ethereum) {
    alert("MetaMask não encontrada. Instale em metamask.io.\nO dashboard funciona sem ela.");
    return;
  }
  try {
    await window.ethereum.request({ method: "eth_requestAccounts" });
    await garantirSepolia();
    const provider = new ethers.BrowserProvider(window.ethereum);
    const signer = await provider.getSigner();
    contaAtual = await signer.getAddress();
    providerLeitura = provider;
    contratoLeitura = new ethers.Contract(ENDERECO, ABI, provider);
    contratoEscrita = new ethers.Contract(ENDERECO, ABI, signer);
    $("conta").textContent = abreviar(contaAtual);
    $("btn-conectar").textContent = "Conectado";
    $("btn-conectar").disabled = true;
    await atualizarTudo();
  } catch (e) {
    alert(mensagemDeErro(e));
  }
}

// ---------------------------------------------------------------------
// 5. Leitura do contrato
// ---------------------------------------------------------------------

async function atualizarNumeros() {
  const [total, restante, dono, pausado] = await Promise.all([
    contratoLeitura.totalSupply(), contratoLeitura.supplyRestante(),
    contratoLeitura.dono(), contratoLeitura.pausado(),
  ]);
  donoAtual = dono;
  pausadoAtual = pausado;
  const maximo = total + restante;
  $("circulacao").textContent = fmt(total);
  $("restante").textContent = fmt(restante);
  const pct = Number((total * 10000n) / maximo) / 100;
  $("pct-supply").textContent = pct.toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%";
  $("barra-supply").style.width = pct + "%";

  $("status-token").textContent = pausado ? "Pausado" : "Ativo";
  $("status-token").className = "selo " + (pausado ? "pausado" : "ativo");
  $("btn-pausa").textContent = pausado ? "Despausar token" : "Pausar token";
}

// Mostra o saldo e libera os painéis conforme o papel da carteira.
async function atualizarConta() {
  if (!contaAtual) return;
  const [saldo, ehEmissor] = await Promise.all([
    contratoLeitura.balanceOf(contaAtual), contratoLeitura.emissores(contaAtual),
  ]);
  saldoAtual = saldo;
  const ehDono = donoAtual && donoAtual.toLowerCase() === contaAtual.toLowerCase();
  $("saldo").textContent = fmt(saldo);
  $("saldo-dica").textContent = "Carteira " + abreviar(contaAtual);

  const selo = $("selo-papel");
  selo.textContent = ehDono ? "Dono · Tesouraria" : ehEmissor ? "Emissor" : "Aluno";
  selo.className = "selo " + (ehDono ? "dono" : ehEmissor ? "emissor" : "");
  document.querySelectorAll(".restrito").forEach((el) => {
    const ver = el.dataset.papel === "dono" ? ehDono : ehEmissor;
    el.style.display = ver ? "grid" : "none";
  });
}

// Lê os eventos do contrato em fatias de blocos.
async function lerEventos() {
  const ultimo = await providerLeitura.getBlockNumber();
  const inicio = BLOCO_DEPLOY > 0 ? BLOCO_DEPLOY : Math.max(0, ultimo - PASSO_BLOCOS);
  const logs = [];
  for (let de = inicio; de <= ultimo; de += PASSO_BLOCOS + 1) {
    // A última faixa vai até "latest": o número do bloco pode vir de um
    // cache de instantes atrás e deixar de fora a transação que acabou de entrar.
    const ate = de + PASSO_BLOCOS >= ultimo ? "latest" : de + PASSO_BLOCOS;
    logs.push(...await providerLeitura.getLogs({ address: ENDERECO, fromBlock: de, toBlock: ate }));
  }
  // Maior bloco visto entre TODOS os logs do contrato (inclusive eventos que
  // o painel não exibe, como PausaAlterada), para saber se a leitura está em dia.
  const maxBloco = logs.reduce((m, l) => Math.max(m, l.blockNumber), 0);
  const eventos = logs.map((log) => {
    try { return { log, ev: iface.parseLog(log) }; } catch (_) { return null; }
  }).filter((x) => x && x.ev);
  return { eventos, maxBloco };
}

async function atualizarDashboard(tentativa = 0) {
  // Se outra atualização começar depois desta, só a mais nova desenha a tela.
  const minha = ++geracaoDashboard;
  const desatualizada = () => minha !== geracaoDashboard;
  let eventos, maxBloco;
  try {
    ({ eventos, maxBloco } = await lerEventos());
  } catch (e) {
    if (desatualizada()) return;
    $("atividade").innerHTML = $("ranking").innerHTML =
      `<li class="vazio">Não foi possível ler o histórico: ${esc(mensagemDeErro(e))}</li>`;
    return;
  }

  // Logo após uma transação, o RPC pode ainda não ter indexado o bloco dela
  // (os RPCs públicos têm vários servidores, e um pode estar um bloco atrás).
  // Nesse caso, desenha o que tem e tenta de novo em instantes.
  if (maxBloco < ultimoBlocoConhecido && tentativa < 5) {
    setTimeout(() => { if (!desatualizada()) atualizarDashboard(tentativa + 1); }, 1500);
  }

  // ----- Ranking e total queimado, calculados pelos eventos -----
  const saldos = new Map();
  let queimado = 0n;
  for (const { ev } of eventos) {
    if (ev.name === "Transfer") {
      const { from, to, value } = ev.args;
      if (from !== ethers.ZeroAddress) saldos.set(from, (saldos.get(from) || 0n) - value);
      if (to !== ethers.ZeroAddress) saldos.set(to, (saldos.get(to) || 0n) + value);
    } else if (ev.name === "Resgate") {
      queimado += ev.args.valor;
    }
  }
  const top = [...saldos.entries()].filter(([, v]) => v > 0n).sort((a, b) => (b[1] > a[1] ? 1 : -1)).slice(0, 5);
  const totalCirc = top.length ? await contratoLeitura.totalSupply() : 1n;
  if (desatualizada()) return;
  $("queimado").textContent = fmt(queimado);
  $("ranking").innerHTML = top.length ? top.map(([end, v], i) => {
    const tags = [];
    if (donoAtual && end === donoAtual) tags.push("Tesouraria");
    if (contaAtual && end.toLowerCase() === contaAtual.toLowerCase()) tags.push("você");
    const pct = Number((v * 10000n) / totalCirc) / 100;
    return `<li><span class="pos">${i + 1}</span>
      <div class="item-corpo">${linkEndereco(end)}${tags.length ? ` <span class="sub">· ${tags.join(" · ")}</span>` : ""}
        <div class="sub">${pct === 0 ? "< 0,01" : pct.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% em circulação</div></div>
      <span class="valor">${fmt(v)} CAJU</span></li>`;
  }).join("") : `<li class="vazio">Nenhum saldo ainda.</li>`;

  // ----- Atividade: junta os eventos de cada transação num item só -----
  const porTx = new Map();
  for (const x of eventos) {
    const h = x.log.transactionHash;
    if (!porTx.has(h)) porTx.set(h, []);
    porTx.get(h).push(x);
  }
  const itens = [];
  for (const [hash, lista] of porTx) {
    const bloco = lista[0].log.blockNumber;
    const recs = lista.filter((x) => x.ev.name === "Recompensa");
    const ress = lista.filter((x) => x.ev.name === "Resgate");
    if (recs.length > 1) {
      itens.push({ hash, bloco, tipo: "rec", icone: "+", titulo: `Recompensa em lote para ${recs.length} alunos`,
        sub: esc(recs[0].ev.args.motivo), valor: recs[0].ev.args.valor * BigInt(recs.length), sinal: "mais" });
    } else if (recs.length === 1) {
      const a = recs[0].ev.args;
      itens.push({ hash, bloco, tipo: "rec", icone: "+", titulo: `Recompensa para ${linkEndereco(a.aluno)}`,
        sub: esc(a.motivo), valor: a.valor, sinal: "mais" });
    } else if (ress.length) {
      const a = ress[0].ev.args;
      itens.push({ hash, bloco, tipo: "res", icone: "−", titulo: `Resgate por ${linkEndereco(a.aluno)}`,
        sub: esc(a.item), valor: a.valor, sinal: "menos" });
    } else {
      for (const { ev } of lista.filter((x) => x.ev.name === "Transfer")) {
        const { from, to, value } = ev.args;
        if (from === ethers.ZeroAddress) {
          itens.push({ hash, bloco, tipo: "ini", icone: "★", titulo: "Emissão inicial para a tesouraria", sub: linkEndereco(to), valor: value, sinal: "mais" });
        } else {
          itens.push({ hash, bloco, tipo: "tra", icone: "→", titulo: `${linkEndereco(from)} → ${linkEndereco(to)}`, sub: "Transferência", valor: value, sinal: "" });
        }
      }
    }
  }
  itens.sort((a, b) => b.bloco - a.bloco);
  const recentes = itens.slice(0, 8);
  // Busca o horário dos blocos (uma consulta por bloco distinto)
  const blocos = [...new Set(recentes.map((i) => i.bloco))];
  const horarios = new Map(await Promise.all(blocos.map(async (b) => {
    try { return [b, (await providerLeitura.getBlock(b)).timestamp]; } catch (_) { return [b, null]; }
  })));
  if (desatualizada()) return;
  $("atividade").innerHTML = recentes.length ? recentes.map((i) => {
    const quando = horarios.get(i.bloco) ? tempoRelativo(horarios.get(i.bloco)) : `bloco ${i.bloco}`;
    return `<li><span class="icone ${i.tipo}">${i.icone}</span>
      <div class="item-corpo">${i.titulo}
        <div class="sub">${i.sub} · <a href="${SEPOLIA.explorer}/tx/${i.hash}" target="_blank" rel="noopener">${quando}</a></div></div>
      <span class="valor ${i.sinal}">${i.sinal === "menos" ? "−" : i.sinal === "mais" ? "+" : ""}${fmt(i.valor)}</span></li>`;
  }).join("") : `<li class="vazio">Nenhuma movimentação no período lido.</li>`;
}

async function atualizarTudo() {
  try {
    await atualizarNumeros();
    await atualizarConta();
  } catch (e) {
    $("atividade").innerHTML = `<li class="vazio">Não foi possível ler o contrato: ${esc(mensagemDeErro(e))}</li>`;
    return;
  }
  atualizarDashboard();
}

// ---------------------------------------------------------------------
// 6. Ações
// ---------------------------------------------------------------------

async function transferir() {
  if (!exigirConexao("res-transferir")) return;
  const para = $("para").value.trim();
  const valor = lerValor("valor-transferir");
  if (!ethers.isAddress(para)) return mostrar("res-transferir", "warn", "Endereço de destino inválido.");
  if (!valor) return mostrar("res-transferir", "warn", "Informe uma quantidade maior que zero.");
  if (valor > saldoAtual) return mostrar("res-transferir", "warn", `Você só tem ${fmt(saldoAtual)} CAJU.`);
  await enviarTransacao("res-transferir", "transfer", [ethers.getAddress(para.toLowerCase()), valor], `${fmt(valor)} CAJU enviados`);
}

async function resgatar() {
  if (!exigirConexao("res-resgatar")) return;
  const valor = lerValor("valor-resgatar");
  if (!valor) return mostrar("res-resgatar", "warn", "Informe uma quantidade maior que zero.");
  await enviarTransacao("res-resgatar", "resgatar", [valor, $("item").value], `Resgate feito: ${fmt(valor)} CAJU queimados`);
}

async function recompensar() {
  if (!exigirConexao("res-recompensar")) return;
  const aluno = $("aluno").value.trim();
  const valor = lerValor("valor-recompensa");
  const motivo = $("motivo").value.trim();
  if (!ethers.isAddress(aluno)) return mostrar("res-recompensar", "warn", "Endereço do aluno inválido.");
  if (!valor || !motivo) return mostrar("res-recompensar", "warn", "Informe a quantidade e o motivo.");
  await enviarTransacao("res-recompensar", "recompensar", [ethers.getAddress(aluno.toLowerCase()), valor, motivo], `${fmt(valor)} CAJU de recompensa enviados`);
}

async function recompensarLote() {
  if (!exigirConexao("res-lote")) return;
  const partes = $("lote").value.split(/[\s,;]+/).filter(Boolean);
  const invalidos = partes.filter((p) => !ethers.isAddress(p));
  const alunos = [...new Set(partes.filter((p) => ethers.isAddress(p)).map((p) => ethers.getAddress(p.toLowerCase())))];
  const valor = lerValor("valor-lote");
  const motivo = $("motivo-lote").value.trim();
  if (invalidos.length) return mostrar("res-lote", "warn", `Endereço inválido: ${esc(invalidos[0])}`);
  if (!alunos.length || alunos.length > LIMITE_LOTE) return mostrar("res-lote", "warn", `Informe de 1 a ${LIMITE_LOTE} carteiras.`);
  if (!valor || !motivo) return mostrar("res-lote", "warn", "Informe a quantidade e o motivo.");
  await enviarTransacao("res-lote", "recompensarEmLote", [alunos, valor, motivo], `${alunos.length} alunos recompensados com ${fmt(valor)} CAJU cada`);
}

async function alterarEmissor(autorizar) {
  if (!exigirConexao("res-emissor")) return;
  const conta = $("emissor").value.trim();
  if (!ethers.isAddress(conta)) return mostrar("res-emissor", "warn", "Endereço inválido.");
  await enviarTransacao("res-emissor", "definirEmissor", [ethers.getAddress(conta.toLowerCase()), autorizar],
    autorizar ? "Emissor autorizado" : "Emissor removido");
}

async function alternarPausa() {
  if (!exigirConexao("res-pausa")) return;
  if (!pausadoAtual && !confirm("Pausar congela todas as transferências. Continuar?")) return;
  await enviarTransacao("res-pausa", pausadoAtual ? "despausar" : "pausar", [], pausadoAtual ? "Token reativado" : "Token pausado");
}

// Pede à MetaMask para exibir o CAJU na lista de tokens.
async function adicionarNaMetaMask() {
  if (!window.ethereum) return alert("MetaMask não encontrada.");
  try {
    await window.ethereum.request({
      method: "wallet_watchAsset",
      params: { type: "ERC20", options: { address: ENDERECO, symbol: "CAJU", decimals: DECIMAIS } },
    });
  } catch (e) {
    alert(mensagemDeErro(e));
  }
}

// ---------------------------------------------------------------------
// 7. Inicialização
// ---------------------------------------------------------------------

async function iniciar() {
  $("link-contrato").href = `${SEPOLIA.explorer}/token/${ENDERECO}`;
  $("btn-conectar").onclick = conectar;
  $("btn-transferir").onclick = transferir;
  $("btn-resgatar").onclick = resgatar;
  $("btn-recompensar").onclick = recompensar;
  $("btn-lote").onclick = recompensarLote;
  $("btn-autorizar").onclick = () => alterarEmissor(true);
  $("btn-remover").onclick = () => alterarEmissor(false);
  $("btn-pausa").onclick = alternarPausa;
  $("btn-watch").onclick = adicionarNaMetaMask;
  $("btn-max").onclick = () => { $("valor-transferir").value = ethers.formatUnits(saldoAtual, DECIMAIS); };
  // Preço sugerido de cada item do resgate
  const precos = { "Minicurso": 20, "Impressoes (50 paginas)": 10, "Camiseta do curso": 60, "Inscricao em evento": 15 };
  $("item").onchange = () => { $("valor-resgatar").value = precos[$("item").value] ?? ""; };

  if (ENDERECO === ethers.ZeroAddress) {
    $("atividade").innerHTML = `<li class="vazio">Configure ENDERECO_CONTRATO no app.js depois do deploy.</li>`;
    $("ranking").innerHTML = "";
    return;
  }

  try {
    providerLeitura = await criarProviderLeitura();
  } catch (e) {
    $("atividade").innerHTML = `<li class="vazio">${esc(e.message)}</li>`;
    return;
  }
  contratoLeitura = new ethers.Contract(ENDERECO, ABI, providerLeitura);
  atualizarTudo();

  if (window.ethereum) {
    window.ethereum.on("accountsChanged", () => location.reload());
    window.ethereum.on("chainChanged", () => location.reload());
  }
}

iniciar();