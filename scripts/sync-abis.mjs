// Copies the contracts' ABIs from the Foundry build into the SDK (packages/sdk/src/abis.ts). Run after `forge build`.
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "contracts", "out");
const list = [
  ["HelmAccountAbi", "HelmAccount.sol/HelmAccount.json"],
  ["HelmFactoryAbi", "HelmFactory.sol/HelmFactory.json"],
  ["HelmRegistryAbi", "HelmRegistry.sol/HelmRegistry.json"],
  ["HelmRouterAbi", "HelmRouter.sol/HelmRouter.json"],
  ["HelmSplitterAbi", "HelmSplitter.sol/HelmSplitter.json"],
  ["HelmBurnPotAbi", "HelmBurnPot.sol/HelmBurnPot.json"],
];
let ts = "// The contracts' ABIs, copied from the Foundry build by scripts/sync-abis.mjs. Do not edit by hand.\n\n";
for (const [name, file] of list) {
  const abi = JSON.parse(readFileSync(join(OUT, file), "utf8")).abi;
  ts += `export const ${name} = ${JSON.stringify(abi)} as const;\n\n`;
}
writeFileSync(join(ROOT, "packages", "sdk", "src", "abis.ts"), ts);
console.log(`wrote ${list.length} ABIs`);
