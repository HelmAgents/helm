import { encodeAbiParameters, encodeEventTopics, type Abi } from "viem";
import { HelmAccountAbi, HelmFactoryAbi } from "@helmprotocol/sdk";
import type { RawLog } from "../src/chain/client.js";

let li = 0;
/** A raw log of one of the account's (or the factory's) events, as eth_getLogs returns it. */
export function log(abi: Abi, address: string, eventName: string, args: Record<string, unknown>, block: bigint, tx = "0x" + "ab".repeat(32)): RawLog {
  const ev = (abi as any[]).find((x) => x.type === "event" && x.name === eventName);
  const topics = encodeEventTopics({ abi, eventName, args } as never) as `0x${string}`[];
  const data = encodeAbiParameters(ev.inputs.filter((i: any) => !i.indexed), ev.inputs.filter((i: any) => !i.indexed).map((i: any) => args[i.name]));
  return { address: address as `0x${string}`, topics, data, blockNumber: block, logIndex: li++, transactionHash: tx as `0x${string}` } as unknown as RawLog;
}

export const accountLog = (address: string, name: string, args: Record<string, unknown>, block: bigint, tx?: string) => log(HelmAccountAbi as unknown as Abi, address, name, args, block, tx);
export const factoryLog = (address: string, args: Record<string, unknown>, block: bigint) => log(HelmFactoryAbi as unknown as Abi, address, "AccountCreated", args, block);
