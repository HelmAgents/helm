// Every transaction the app asks a wallet to sign, built here and nowhere else. The account's own contract enforces
// who may call what; these only encode the call.
import { encodeFunctionData, keccak256, toBytes } from "viem";
import { HelmAccountAbi, HelmFactoryAbi, ERC20_ABI, labelToBytes32, type Rules } from "@helmprotocol/sdk";
import type { Tx } from "./chain";

const NATIVE = "0x0000000000000000000000000000000000000000" as const;
type A = `0x${string}`;

export function saltFor(owner: string, n = Date.now()): A {
  return keccak256(toBytes("helm:" + owner.toLowerCase() + ":" + n));
}

export function createTx(factory: A, preset: number | null, rules: Rules, guardian: string | null, salt: A, depositEth: bigint): Tx {
  const g = (guardian || NATIVE) as A;
  const data =
    preset === null
      ? encodeFunctionData({ abi: HelmFactoryAbi, functionName: "createAccount", args: [salt, rules as never, g, NATIVE, 0n] })
      : encodeFunctionData({ abi: HelmFactoryAbi, functionName: "createWithPreset", args: [preset, salt, g, NATIVE, 0n] });
  return { to: factory, data, value: depositEth, description: "Create your Helm account" + (depositEth > 0n ? " with your first deposit" : "") };
}

export function addAgentTx(account: A, key: A, cfg: { perTradeUsd: bigint; perDayUsd: bigint; perWeekUsd: bigint; expiresAt: bigint; allTokens: boolean; label: string }, tokens: A[], gasWei: bigint): Tx {
  const data = encodeFunctionData({ abi: HelmAccountAbi, functionName: "addAgent", args: [key, { ...cfg, label: labelToBytes32(cfg.label) }, tokens] });
  return { to: account, data, value: gasWei, description: "Add " + cfg.label + " as an agent" };
}

const call = (account: A, functionName: string, args: unknown[], description: string, value = 0n): Tx => ({
  to: account,
  data: encodeFunctionData({ abi: HelmAccountAbi, functionName: functionName as never, args: args as never }),
  value,
  description,
});

export const removeAgentTx = (a: A, key: A) => call(a, "removeAgent", [key], "Revoke the agent key");
export const setRulesTx = (a: A, r: Rules) => call(a, "setRules", [r], "Save the new rules");
export const freezeTx = (a: A) => call(a, "freeze", [], "Freeze the account");
export const unfreezeTx = (a: A) => call(a, "unfreeze", [], "Unfreeze the account");
export const setGuardianTx = (a: A, g: string) => call(a, "setGuardian", [g || NATIVE], g ? "Set the guardian" : "Remove the guardian");
export const setTokenTx = (a: A, t: A, allowed: boolean) => call(a, "setToken", [t, allowed], allowed ? "List the token" : "Remove the token");
export const withdrawTx = (a: A, token: A, amount: bigint) => (token === NATIVE ? call(a, "withdrawEth", [amount], "Withdraw ETH to your wallet") : call(a, "withdraw", [token, amount], "Withdraw to your wallet"));
export const emergencyTx = (a: A, tokens: A[]) => call(a, "emergencyWithdraw", [tokens], "Withdraw everything to your wallet");
export const approveTx = (a: A, id: bigint, minOut: bigint) => call(a, "approveQueued", [id, minOut], "Approve the trade");
export const declineTx = (a: A, id: bigint) => call(a, "declineQueued", [id], "Decline the trade");
export const depositEthTx = (a: A, value: bigint) => call(a, "deposit", [NATIVE, 0n], "Deposit ETH", value);

export function depositTokenTxs(a: A, token: A, amount: bigint, symbol: string): Tx[] {
  return [
    { to: token, data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [a, amount] }), value: 0n, description: "Allow the account to take " + symbol },
    call(a, "deposit", [token, amount], "Deposit " + symbol),
  ];
}
