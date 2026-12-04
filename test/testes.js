// Testes automatizados do CajuCoin numa blockchain local (Ganache).
// O Ganache cria contas com ETH fictício: nada é gasto de verdade.
// Uso: npm test   (ou: node scripts/compilar.js && node test/testes.js)
const fs = require("fs");
const path = require("path");
const ganache = require("ganache");
const { ethers } = require("ethers");

const { abi, bytecode } = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "build", "CajuCoin.json"), "utf8"));
const CAJU = (n) => ethers.parseUnits(String(n), 18); // "10" -> 10 * 10^18

let passou = 0, falhou = 0;
const gas = {};

function ok(cond, descricao) {
  if (cond) { passou++; console.log("  [OK]    " + descricao); }
  else { falhou++; console.log("  [FALHA] " + descricao); }
}

// Espera que a chamada reverta com a mensagem do require indicada.
// As chamadas usam staticCall: simulam a transação no bloco atual sem enviá-la,
// e devolvem a mensagem do require de forma confiável.
async function deveReverter(promessa, mensagem, descricao) {
  try {
    const tx = await promessa;
    if (tx && tx.wait) await tx.wait();
    ok(false, descricao + " (nao reverteu)");
  } catch (e) {
    // Dependendo do provider, a mensagem do require aparece em lugares diferentes
    const texto = [e.reason, e.shortMessage, e.message, JSON.stringify(e.info || {})].join(" ");
    if (process.env.DEBUG && !texto.includes(mensagem)) console.log("      >>", texto.slice(0, 400));
    ok(texto.includes(mensagem), `${descricao} -> "${mensagem}"`);
  }
}

async function medir(nome, txPromessa) {
  const recibo = await (await txPromessa).wait();
  gas[nome] = Number(recibo.gasUsed);
  return recibo;
}

async function main() {
  const provider = new ethers.BrowserProvider(
    ganache.provider({ logging: { quiet: true }, chain: { hardfork: "shanghai" }, wallet: { totalAccounts: 120 } })
  );
  const contas = await Promise.all(Array.from({ length: 120 }, (_, i) => provider.getSigner(i)));
  const [dono, ana, bruno, loja, professor, intruso] = contas;

  console.log("\n1. Deploy e metadados");
  const fabrica = new ethers.ContractFactory(abi, bytecode, dono);
  const token = await fabrica.deploy();
  gas["deploy"] = Number((await token.deploymentTransaction().wait()).gasUsed);
  const end = await token.getAddress();
  ok(await token.name() === "CajuCoin" && await token.symbol() === "CAJU", "nome CajuCoin e simbolo CAJU");
  ok(Number(await token.decimals()) === 18, "decimals = 18");
  ok(await token.totalSupply() === CAJU(500000), "totalSupply inicial = 500.000 CAJU");
  ok(await token.balanceOf(dono.address) === CAJU(500000), "supply inicial vai para a tesouraria (dono)");
  ok(await token.dono() === dono.address && await token.emissores(dono.address), "quem fez o deploy e dono e emissor");
  ok(await token.supplyRestante() === CAJU(500000), "supplyRestante = 500.000 CAJU");

  console.log("\n2. Transferencia (transfer)");
  let r = await medir("transfer (destino novo)", token.transfer(ana.address, CAJU(1000)));
  ok(await token.balanceOf(ana.address) === CAJU(1000), "Ana recebe 1.000 CAJU");
  ok(await token.balanceOf(dono.address) === CAJU(499000), "saldo do dono diminui");
  const evT = token.interface.parseLog(r.logs[0]);
  ok(evT.name === "Transfer" && evT.args.value === CAJU(1000), "evento Transfer emitido com o valor certo");
  await medir("transfer (destino com saldo)", token.transfer(ana.address, CAJU(1)));
  await deveReverter(token.connect(bruno).transfer.staticCall(ana.address, CAJU(1)), "Saldo insuficiente", "nao transfere sem saldo");
  await deveReverter(token.transfer.staticCall(ethers.ZeroAddress, CAJU(1)), "Destino invalido", "nao transfere para endereco zero");
  await deveReverter(token.transfer.staticCall(end, CAJU(1)), "Nao envie para o contrato", "nao transfere para o proprio contrato");
  await (await token.connect(bruno).transfer(ana.address, 0)).wait();
  ok(true, "transferencia de 0 e aceita (exigencia do padrao ERC-20)");
  ok(await token.totalSupply() === CAJU(500000), "transferencias nao mudam o totalSupply");

  console.log("\n3. Permissao (approve / transferFrom)");
  await medir("approve", token.connect(ana).approve(loja.address, CAJU(100)));
  ok(await token.allowance(ana.address, loja.address) === CAJU(100), "allowance registrada");
  await medir("transferFrom", token.connect(loja).transferFrom(ana.address, loja.address, CAJU(60)));
  ok(await token.balanceOf(loja.address) === CAJU(60), "loja cobra 60 CAJU da Ana");
  ok(await token.allowance(ana.address, loja.address) === CAJU(40), "permissao desce para 40");
  await deveReverter(token.connect(loja).transferFrom.staticCall(ana.address, loja.address, CAJU(41)), "Permissao insuficiente", "nao passa da permissao");
  await deveReverter(token.connect(intruso).transferFrom.staticCall(ana.address, intruso.address, CAJU(1)), "Permissao insuficiente", "sem permissao, nao move tokens alheios");
  await (await token.connect(ana).approve(loja.address, ethers.MaxUint256)).wait();
  await (await token.connect(loja).transferFrom(ana.address, loja.address, CAJU(1))).wait();
  ok(await token.allowance(ana.address, loja.address) === ethers.MaxUint256, "permissao infinita nao e descontada");
  await deveReverter(token.approve.staticCall(ethers.ZeroAddress, 1), "Gastador invalido", "approve para endereco zero rejeitado");

  console.log("\n4. Mint com teto (recompensar)");
  r = await medir("recompensar", token.recompensar(bruno.address, CAJU(50), "Monitoria de Algoritmos"));
  ok(await token.balanceOf(bruno.address) === CAJU(50), "Bruno recebe 50 CAJU de recompensa");
  ok(await token.totalSupply() === CAJU(500050), "totalSupply sobe com o mint");
  const evR = r.logs.map((l) => token.interface.parseLog(l)).find((e) => e.name === "Recompensa");
  ok(evR && evR.args.motivo === "Monitoria de Algoritmos", "evento Recompensa guarda o motivo");
  await deveReverter(token.connect(intruso).recompensar.staticCall(intruso.address, CAJU(1), "x"), "Apenas emissor autorizado", "carteira comum nao cria CAJU");
  await deveReverter(token.recompensar.staticCall(bruno.address, 0, "x"), "Valor deve ser maior que zero", "recompensa zero rejeitada");
  await deveReverter(token.recompensar.staticCall(bruno.address, CAJU(1), ""), "Motivo obrigatorio", "recompensa sem motivo rejeitada");

  console.log("\n5. Mint em lote");
  const presentes = contas.slice(10, 20).map((c) => c.address);
  await medir("recompensarEmLote (10 alunos)", token.recompensarEmLote(presentes, CAJU(5), "Hackathon UESPI"));
  const saldos = await Promise.all(presentes.map((a) => token.balanceOf(a)));
  ok(saldos.every((s) => s === CAJU(5)), "os 10 presentes recebem 5 CAJU cada");
  await deveReverter(token.recompensarEmLote.staticCall([], CAJU(1), "x"), "Lote vazio ou maior que 100", "lote vazio rejeitado");
  await deveReverter(token.recompensarEmLote.staticCall(contas.slice(0, 101).map((c) => c.address), CAJU(1), "x"), "Lote vazio ou maior que 100", "lote com 101 alunos rejeitado");

  console.log("\n6. Burn (resgatar)");
  const antes = await token.totalSupply();
  r = await medir("resgatar", token.connect(bruno).resgatar(CAJU(20), "Minicurso de Docker"));
  ok(await token.balanceOf(bruno.address) === CAJU(30), "Bruno gasta 20 e fica com 30");
  ok(await token.totalSupply() === antes - CAJU(20), "os 20 CAJU saem de circulacao");
  const evs = r.logs.map((l) => token.interface.parseLog(l));
  ok(evs[0].name === "Transfer" && evs[0].args.to === ethers.ZeroAddress && evs[1].name === "Resgate", "emite Transfer para o endereco zero e Resgate");
  await deveReverter(token.connect(bruno).resgatar.staticCall(CAJU(31), "Camiseta"), "Saldo insuficiente", "nao resgata mais do que tem");
  await deveReverter(token.connect(bruno).resgatar.staticCall(CAJU(1), ""), "Item obrigatorio", "resgate sem item rejeitado");

  console.log("\n7. Pausa");
  await deveReverter(token.connect(intruso).pausar.staticCall(), "Apenas o dono", "so o dono pausa");
  await medir("pausar", token.pausar());
  ok(await token.pausado(), "token pausado");
  await deveReverter(token.connect(ana).transfer.staticCall(bruno.address, 1), "Token pausado", "transfer bloqueado na pausa");
  await deveReverter(token.recompensar.staticCall(ana.address, 1, "x"), "Token pausado", "recompensa bloqueada na pausa");
  await deveReverter(token.connect(bruno).resgatar.staticCall(1, "x"), "Token pausado", "resgate bloqueado na pausa");
  await deveReverter(token.connect(loja).transferFrom.staticCall(ana.address, loja.address, 1), "Token pausado", "transferFrom bloqueado na pausa");
  ok(await token.balanceOf(ana.address) > 0n, "consultas continuam funcionando na pausa");
  await deveReverter(token.pausar.staticCall(), "Ja esta pausado", "nao pausa duas vezes");
  await (await token.despausar()).wait();
  await (await token.connect(ana).transfer(bruno.address, 1)).wait();
  ok(!(await token.pausado()), "despausado: transferencias voltam a funcionar");

  console.log("\n8. Emissores e propriedade");
  await deveReverter(token.connect(intruso).definirEmissor.staticCall(intruso.address, true), "Apenas o dono", "so o dono autoriza emissores");
  await medir("definirEmissor", token.definirEmissor(professor.address, true));
  await (await token.connect(professor).recompensar(ana.address, CAJU(10), "Maratona de Programacao")).wait();
  ok(true, "professor autorizado consegue recompensar");
  await deveReverter(token.definirEmissor.staticCall(professor.address, true), "Nada a alterar", "nao autoriza duas vezes");
  await (await token.definirEmissor(professor.address, false)).wait();
  await deveReverter(token.connect(professor).recompensar.staticCall(ana.address, 1, "x"), "Apenas emissor autorizado", "emissor removido perde o acesso");
  await (await token.transferirPropriedade(ana.address)).wait();
  ok(await token.dono() === ana.address, "propriedade transferida para a Ana");
  await deveReverter(token.pausar.staticCall(), "Apenas o dono", "dono antigo perde o controle");
  await (await token.connect(ana).transferirPropriedade(dono.address)).wait();

  console.log("\n9. Teto do supply");
  const restante = await token.supplyRestante();
  await (await token.recompensar(ana.address, restante, "Teste do teto")).wait();
  ok(await token.totalSupply() === CAJU(1000000), "da para chegar exatamente a 1.000.000 CAJU");
  await deveReverter(token.recompensar.staticCall(ana.address, 1, "x"), "Supply maximo excedido", "nem 1 unidade passa do teto");
  await deveReverter(token.recompensarEmLote.staticCall([ana.address], 1, "x"), "Supply maximo excedido", "lote tambem respeita o teto");

  console.log(`\nResultado: ${passou} passaram, ${falhou} falharam`);
  console.log("\nGas usado (regras de gas antigas, pre-Glamsterdam; na Sepolia sera maior):");
  for (const [k, v] of Object.entries(gas)) console.log(`  ${k.padEnd(32)} ${v.toLocaleString("pt-BR")}`);
  fs.writeFileSync(path.join(__dirname, "..", "build", "gas.json"), JSON.stringify(gas, null, 2));
  process.exit(falhou ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
