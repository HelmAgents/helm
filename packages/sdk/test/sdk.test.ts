import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, toBytes } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { recoverMessageAddress } from "viem";
import {
  PRESETS,
  inHours,
  fairOut,
  slippageOk,
  minOutFor,
  weekday,
  weekIndex,
  explain,
  formatUnits,
  parseUnits,
  formatUsd,
  contractSaysFake,
  lookalikeOf,
  reasonHash,
  reasonMessage,
  cleanReason,
  labelToBytes32,
  bytes32ToLabel,
  KNOWN_TOKENS,
  knownSymbol,
  sameAsset,
  explainRevert,
  encodeKey,
  type Rules,
} from "../src/index.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const vectors = JSON.parse(readFileSync(join(ROOT, "contracts", "test", "vectors", "rules.json"), "utf8"));

describe("the rule arithmetic, held to the contract's answers", () => {
  it("active hours", () => {
    const h = vectors.hours;
    for (let i = 0; i < h.ts.length; i++) expect(inHours({ startMinute: h.start[i], endMinute: h.end[i], weekdays: h.weekdays[i] }, h.ts[i]) ? 1 : 0, String(i)).toBe(h.expect[i]);
  });
  it("fair output", () => {
    const f = vectors.fair;
    for (let i = 0; i < f.amountIn.length; i++) expect(fairOut(BigInt(f.amountIn[i]), BigInt(f.priceIn[i]), Number(f.decIn[i]), BigInt(f.priceOut[i]), Number(f.decOut[i]))).toBe(BigInt(f.expect[i]));
  });
  it("slippage cap", () => {
    const s = vectors.slip;
    for (let i = 0; i < s.minOut.length; i++) expect(slippageOk(BigInt(s.minOut[i]), BigInt(s.fair[i]), s.bps[i]) ? 1 : 0).toBe(s.expect[i]);
  });
  it("the least output inside the cap passes the cap", () => {
    for (const fair of [1n, 999n, 10n ** 18n + 7n, 123456789n]) for (const bps of [0, 50, 100, 300]) expect(slippageOk(minOutFor(fair, bps), fair, bps)).toBe(true);
  });
  it("weeks start on Monday", () => {
    const wed = 1797422400;
    expect(weekday(wed)).toBe(2);
    expect(weekIndex(wed - 2 * 86_400 - 12 * 3600)).toBe(weekIndex(wed));
  });
});

describe("presets", () => {
  it("match HelmPresets.sol field by field", () => {
    const sol = readFileSync(join(ROOT, "contracts", "src", "HelmPresets.sol"), "utf8");
    const blocks = sol.split(/preset == \d\)/).slice(1);
    const names = ["careful", "normal", "degen"] as const;
    blocks.forEach((b, i) => {
      const p = PRESETS[names[i]!];
      const num = (f: string) => {
        const m = b.match(new RegExp(f + ":\\s*([^,\\n]+)"));
        return m![1]!.trim();
      };
      const evalNum = (x: string) => {
        const e = x.replace("EVERY_DAY", "127").replace("WEEKDAYS", "31").replace(/_/g, "").replace("USD", "1000000").replace("1 days", "86400").replace("6 hours", "21600").replace("1 hours", "3600");
        return Function("return (" + e + ")")() as number | boolean;
      };
      for (const f of Object.keys(p) as (keyof Rules)[]) expect(String(evalNum(num(f))), names[i] + "." + f).toBe(String(p[f]));
    });
  });
});

describe("explain", () => {
  const base = { now: 1797422400, frozen: false, account: { daySpent: 0n, dayIndex: 0n, weekSpent: 0n, weekIndex: 0n }, rules: PRESETS.normal };
  const agent = { active: true, cfg: { perTradeUsd: 10n ** 12n, perDayUsd: 10n ** 12n, perWeekUsd: 10n ** 12n, expiresAt: 0n, allTokens: true, label: "0x" as const }, lastTradeAt: 0, daySpent: 0n, dayIndex: 0n, weekSpent: 0n, weekIndex: 0n };
  const usdg = { price: 10n ** 8n, decimals: 6 };
  const nvda = { price: 180n * 10n ** 8n, decimals: 18 };
  const trade = (amountIn: bigint, minOut: bigint) => ({ amountIn, minOut, deadline: base.now + 60, tokensAllowed: true, fake: false, priceIn: usdg, priceOut: nvda });
  it("runs a trade inside every rule", () => {
    const r = explain({ ...base, agent }, trade(200_000_000n, (200n * 10n ** 18n) / 180n));
    expect(r.code).toBe(0);
    expect(r.usd).toBe(200_000_000n);
    expect(r.lines.every((l) => l.pass)).toBe(true);
  });
  it("queues over the per trade limit, refuses a wide minimum, a fake token, the wrong hour", () => {
    expect(explain({ ...base, agent }, trade(300_000_000n, (300n * 10n ** 18n) / 180n)).code).toBe(1);
    expect(explain({ ...base, agent }, trade(200_000_000n, 1n)).code).toBe(11);
    expect(explain({ ...base, agent }, { ...trade(200_000_000n, 1n), fake: true }).code).toBe(7);
    expect(explain({ ...base, agent, now: base.now + 11 * 3600 }, { ...trade(200_000_000n, (200n * 10n ** 18n) / 180n), deadline: base.now + 12 * 3600 }).code).toBe(8);
    expect(explain({ ...base, agent, frozen: true }, trade(1n, 1n)).code).toBe(2);
  });
});

describe("money and text", () => {
  it("parses and formats on the digits", () => {
    expect(parseUnits("0.05", 18)).toBe(50_000_000_000_000_000n);
    expect(parseUnits("1,234.5", 6)).toBe(1_234_500_000n);
    expect(() => parseUnits("1.1234567", 6)).toThrow();
    expect(formatUnits(1_234_500_000n, 6)).toBe("1,234.5");
    expect(formatUsd(1_234_567_891n)).toBe("1,234.57");
    expect(formatUsd(-5_000n)).toBe("-0.01");
  });
  it("labels fit in 32 bytes and come back", () => {
    expect(bytes32ToLabel(labelToBytes32("Claude, swing desk"))).toBe("Claude, swing desk");
    expect(labelToBytes32("x".repeat(40)).length).toBe(66);
  });
  it("hashes a reason the way the engine checks it", () => {
    expect(reasonHash("  Pullback   to the 20 day average. ")).toBe(keccak256(toBytes("Pullback to the 20 day average.")));
    expect(cleanReason("a".repeat(900)).length).toBe(500);
  });
  it("signs the reason message with the agent key", async () => {
    const k = privateKeyToAccount(generatePrivateKey());
    const m = reasonMessage("0xA1", "0xB2", "why");
    expect(m).toBe("Helm trade reason\naccount 0xa1\ntx 0xb2\nwhy");
    expect(await recoverMessageAddress({ message: m, signature: await k.signMessage({ message: m }) })).toBe(k.address);
  });
});

describe("tokens", () => {
  it("knows ETH, USDG and every stock token, lowercased", () => {
    expect(KNOWN_TOKENS.length).toBe(37);
    expect(KNOWN_TOKENS.every((t) => t.token === t.token.toLowerCase())).toBe(true);
    expect(knownSymbol("eth")!.symbol).toBe("WETH");
    expect(sameAsset("0x0000000000000000000000000000000000000000", "0x0BD7D308F8E1639FAB988DF18A8011F41EACAD73")).toBe(true);
  });
  it("calls a copied stock symbol fake exactly as the registry contract does", () => {
    const other = "0x1111111111111111111111111111111111111111";
    for (const s of ["NVDA", "NVDAx", "rh-nvda", "NVD A", "TSLAtoken", "ETH", "SPYon"]) expect(contractSaysFake(other, s), s).toBe(true);
    for (const s of ["NAVY", "HELM", "MOON"]) expect(contractSaysFake(other, s), s).toBe(false);
    expect(contractSaysFake(KNOWN_TOKENS.find((k) => k.symbol === "NVDA")!.token, "NVDA")).toBe(false);
  });
  it("warns about letters from other alphabets the contract cannot see", () => {
    expect(lookalikeOf({ token: "0x1111111111111111111111111111111111111111", symbol: "NVDА", name: "x" })?.imitates).toBe("NVDA");
  });
});

describe("routes and errors", () => {
  it("encodes a v4 pool key as the router decodes it", () => {
    const k = encodeKey({ currency0: "0x0000000000000000000000000000000000000000", currency1: "0x1111111111111111111111111111111111111111", fee: 0, tickSpacing: 200, hooks: "0x2222222222222222222222222222222222222222" });
    expect(k.length).toBe(2 + 64 * 5);
  });
  it("names a revert in plain words", () => {
    expect(explainRevert({ cause: { data: { errorName: "OutsideHours" } } }).text).toContain("active hours");
    expect(explainRevert({ shortMessage: "boom" }).code).toBe("Reverted");
  });
});

import { autopilotMessage, autopilotPayloadHash, canonicalJson, dcaSlot } from "../src/autopilot.js";

describe("Autopilot's signed changes", () => {
  it("hashes the same settings to the same value whatever the key order", () => {
    expect(canonicalJson({ b: 1, a: [{ d: null, c: "x" }], z: undefined })).toBe('{"a":[{"c":"x","d":null}],"b":1}');
    expect(autopilotPayloadHash({ kind: "dca", params: { token: "NVDA", hour: 14 } })).toBe(autopilotPayloadHash({ params: { hour: 14, token: "NVDA" }, kind: "dca" }));
    expect(autopilotPayloadHash({ kind: "dca", params: { token: "NVDA", hour: 14 } })).not.toBe(autopilotPayloadHash({ kind: "dca", params: { token: "NVDA", hour: 15 } }));
  });
  it("the message names the chain, the account, the action, the settings and an expiry", () => {
    const m = autopilotMessage({ account: "0xABCDEF0000000000000000000000000000000001", action: "set", payload: { kind: "dca" }, nonce: "abcdef0123456789", expires: 1_800_000_000 });
    expect(m.split("\n")).toEqual(["Helm Autopilot", "chain 4663", "account 0xabcdef0000000000000000000000000000000001", "action set", "payload " + autopilotPayloadHash({ kind: "dca" }), "nonce abcdef0123456789", "expires 1800000000"]);
  });
  it("a weekly DCA's slot falls on its weekday (Monday is 0)", () => {
    const monday = 1_767_571_200;
    expect(dcaSlot({ interval: "weekly", weekday: 0, hour: 14 }, monday + 15 * 3600)).toBe(monday + 14 * 3600);
    expect(dcaSlot({ interval: "daily", weekday: 0, hour: 14 }, monday + 13 * 3600)).toBe(monday - 86_400 + 14 * 3600);
  });
});
