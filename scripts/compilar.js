// Compila contracts/CajuCoin.sol com o solc 0.8.24 (o mesmo do Remix)
// e salva ABI + bytecode em build/CajuCoin.json.
// Uso: node scripts/compilar.js
const fs = require("fs");
const path = require("path");
const solc = require("solc");

const raiz = path.join(__dirname, "..");
const fonte = fs.readFileSync(path.join(raiz, "contracts", "CajuCoin.sol"), "utf8");

const entrada = {
  language: "Solidity",
  sources: { "CajuCoin.sol": { content: fonte } },
  settings: {
    optimizer: { enabled: true, runs: 200 },
    evmVersion: "shanghai",
    outputSelection: { "*": { "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"] } },
  },
};

const saida = JSON.parse(solc.compile(JSON.stringify(entrada)));
(saida.errors || []).forEach((e) => console.log(e.formattedMessage));
if ((saida.errors || []).some((e) => e.severity === "error")) process.exit(1);

const c = saida.contracts["CajuCoin.sol"].CajuCoin;
fs.mkdirSync(path.join(raiz, "build"), { recursive: true });
fs.writeFileSync(
  path.join(raiz, "build", "CajuCoin.json"),
  JSON.stringify({ abi: c.abi, bytecode: "0x" + c.evm.bytecode.object }, null, 2)
);
console.log(`Compilado com solc ${solc.version()} -> build/CajuCoin.json`);
console.log(`Tamanho do código implantado: ${c.evm.deployedBytecode.object.length / 2} bytes`);
