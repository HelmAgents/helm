import json
import unittest

from eth_abi import encode
from eth_account import Account
from eth_account.messages import encode_defunct

from helm_agent import Helm, parse_units, reason_hash, reason_message, resolve
from helm_agent.client import QUEUED, TRADED, selector

ACCOUNT = "0x00000000000000000000000000000000000000a1"
KEY = Account.create().key.hex()
NORMAL = [250_000_000, 1_000_000_000, 4_000_000_000, 100, 480, 1320, 127, 60, 800, 86400, 6, 600, 3600, 1500, True, False]
RULES_TYPES = ["uint64", "uint64", "uint64", "uint16", "uint16", "uint16", "uint8", "uint32", "uint16", "uint32", "uint16", "uint32", "uint32", "uint16", "bool", "bool"]


class Fake:
    """A Robinhood Chain node and a Helm engine in one, answering what the client asks."""

    def __init__(self, code=0, revert=None, event="traded"):
        self.code, self.revert, self.event, self.posts = code, revert, event, []

    def __call__(self, url, body):
        if url.startswith("http://engine"):
            if body is not None:
                self.posts.append((url, body))
                return {"ok": True}
            if "/api/quote" in url:
                return {"routes": [{"label": "Uniswap v3 0.05%", "venue": 1, "pool": "0x00000000000000000000000000000000000000b1", "data": "0x", "out": str(10 ** 18)}], "priceIn": str(10 ** 8), "priceOut": str(180 * 10 ** 8)}
            return {"trades": []}
        m, p = body["method"], body["params"]
        if m == "eth_call":
            data = bytes.fromhex(p[0]["data"][2:])
            if data[:4] == selector("rules()"):
                return {"result": "0x" + encode(RULES_TYPES, NORMAL).hex()}
            return {"result": "0x" + encode(["uint8", "uint256"], [self.code, 180_000_000]).hex()}
        if m == "eth_estimateGas":
            if self.revert:
                return {"error": {"message": "execution reverted", "data": "0x" + selector(self.revert + "()").hex()}}
            return {"result": hex(500_000)}
        if m == "eth_getBlockByNumber":
            return {"result": {"timestamp": hex(1797422400)}}
        if m == "eth_gasPrice":
            return {"result": hex(20_000_000)}
        if m == "eth_getTransactionCount":
            return {"result": "0x0"}
        if m == "eth_sendRawTransaction":
            return {"result": "0x" + "ab" * 32}
        if m == "eth_getTransactionReceipt":
            if self.event == "traded":
                data = encode(["uint256", "uint256", "uint256", "uint8", "address", "bytes32"], [180_000_000, 10 ** 18, 180_000_000, 1, "0x00000000000000000000000000000000000000b1", b"\x00" * 32])
                return {"result": {"status": "0x1", "logs": [{"address": ACCOUNT, "topics": [TRADED], "data": "0x" + data.hex()}]}}
            return {"result": {"status": "0x1", "logs": [{"address": ACCOUNT, "topics": [QUEUED, hex(7)], "data": "0x"}]}}
        raise AssertionError(m)


class ClientTest(unittest.TestCase):
    def helm(self, fake):
        return Helm(ACCOUNT, KEY, engine_url="http://engine.test/api/engine", rpc_url="http://node.test", transport=fake)

    def test_units_on_the_digits(self):
        self.assertEqual(parse_units("0.05", 18), 50_000_000_000_000_000)
        self.assertEqual(parse_units("1,234.5", 6), 1_234_500_000)
        with self.assertRaises(ValueError):
            parse_units("1.1234567", 6)

    def test_tokens(self):
        self.assertEqual(resolve("eth").address, "0x0000000000000000000000000000000000000000")
        self.assertEqual(resolve("usdg").decimals, 6)
        self.assertEqual(resolve("NVDA").address, "0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec")
        with self.assertRaises(ValueError):
            resolve("NVDAX")

    def test_reason_matches_the_sdk(self):
        self.assertEqual(reason_message("0xA1", "0xB2", " why  so "), "Helm trade reason\naccount 0xa1\ntx 0xb2\nwhy so")
        self.assertEqual(reason_hash("  Pullback   now ").hex(), reason_hash("Pullback now").hex())

    def test_rules(self):
        r = self.helm(Fake()).rules()
        self.assertEqual(r["perTradeUsd"], 250_000_000)
        self.assertFalse(r["allowPons"])

    def test_trade_done_and_reason_signed(self):
        f = Fake()
        r = self.helm(f).trade("USDG", "NVDA", "180", "Pullback to the 20 day average.")
        self.assertEqual(r["status"], "done")
        self.assertEqual(r["amountOut"], 10 ** 18)
        url, body = f.posts[-1]
        self.assertTrue(url.endswith("/api/reasons"))
        signer = Account.recover_message(encode_defunct(text=reason_message(ACCOUNT, body["tx"], body["reason"])), signature=body["signature"])
        self.assertEqual(signer, Account.from_key(KEY).address)

    def test_trade_queued(self):
        r = self.helm(Fake(code=1, event="queued")).trade("USDG", "NVDA", "1800", "Big conviction.")
        self.assertEqual(r["status"], "queued")
        self.assertEqual(r["queueId"], 7)

    def test_refused_before_gas(self):
        self.assertEqual(self.helm(Fake(code=8)).trade("USDG", "NVDA", "180", "late")["code"], 8)
        r = self.helm(Fake(revert="SellCheckFailed")).trade("USDG", "NVDA", "180", "honeypot")
        self.assertEqual(r["code"], "SellCheckFailed")
        self.assertEqual(self.helm(Fake()).trade("USDG", "NVDA", "180", "   ")["code"], "NoReason")


if __name__ == "__main__":
    unittest.main()
