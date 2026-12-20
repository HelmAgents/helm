"""Helm for Python: trade through a Helm account on Robinhood Chain, inside the rules its contract enforces.

The agent key can only ask the account for a swap. Every trade carries a reason: its hash goes on chain with the
trade, and the text goes to the Helm engine signed by the same key. Amounts are exact integers in the token's
smallest unit; decimal text is parsed on the digits, never through a float.
"""
from __future__ import annotations

import json
import time
import urllib.request
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Any, Callable, Optional

from eth_abi import decode, encode
from eth_account import Account
from eth_account.messages import encode_defunct
from eth_utils import keccak, to_checksum_address

from .tokens import TOKENS

CHAIN_ID = 4663
PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com"
DEFAULT_ENGINE = "https://helmprotocol.fun/api/engine"
NATIVE = "0x0000000000000000000000000000000000000000"

TRADE_TUPLE = "(address,address,uint256,uint256,(uint8,address,bytes),bytes32,uint256)"
RULES_TYPES = ["uint64", "uint64", "uint64", "uint16", "uint16", "uint16", "uint8", "uint32", "uint16", "uint32", "uint16", "uint32", "uint32", "uint16", "bool", "bool"]
RULE_NAMES = ["perTradeUsd", "perDayUsd", "perWeekUsd", "maxSlippageBps", "startMinute", "endMinute", "weekdays", "minGapSeconds", "lossFreezeBps", "lossWindowSeconds", "fastTrades", "fastWindowSeconds", "approvalTtlSeconds", "maxSellLossBps", "allowStocks", "allowPons"]

CODES = {
    0: "Every rule passes. The trade runs.",
    1: "Over a limit: the trade waits for the owner to approve it.",
    2: "The account is frozen.",
    3: "This key is not an active agent of the account.",
    4: "This agent key has expired.",
    5: "The trade's deadline passed.",
    6: "A token in this trade is not on the list.",
    7: "A token in this trade copies a real stock token's symbol.",
    8: "Outside the account's active hours.",
    9: "Too soon after this agent's last trade.",
    10: "Neither side of the trade has a dollar price.",
    11: "The minimum output is below the slippage cap of the fair price.",
    12: "Over a limit, and the account has no approval queue.",
    13: "Not a trade: the same asset on both sides, or a zero amount.",
}

ERRORS = [
    "IsFrozen()", "NotAgent()", "AgentExpired()", "Expired()", "TokenNotAllowed()", "FakeToken()", "OutsideHours()", "TooSoon()",
    "Unpriced()", "SlippageTooWide()", "OverLimit()", "BadTrade()", "TooLittleOut()", "Overspent()", "SellCheckFailed()",
    "QueueFull()", "TooManyTokens()", "TooLittleOut(uint256,uint256)", "NotAPool()", "HookNotAllowed()", "BadCalldata()",
]
ERROR_NAMES = {"0x" + keccak(text=e)[:4].hex(): e.split("(")[0] for e in ERRORS}

TRADED = "0x" + keccak(text="Traded(address,address,address,uint256,uint256,uint256,uint8,address,bytes32)").hex()
QUEUED = "0x" + keccak(text="Queued(uint256,address,address,address,uint256,uint256,uint256,uint64,bytes32)").hex()


def selector(sig: str) -> bytes:
    return keccak(text=sig)[:4]


def parse_units(text: str, decimals: int) -> int:
    """Decimal text to the smallest unit, exactly. Refuses more decimals than the token has."""
    t = str(text).strip().replace(",", "")
    try:
        d = Decimal(t)
    except InvalidOperation as e:
        raise ValueError(f"not an amount: {text}") from e
    if d < 0:
        raise ValueError("amount below zero")
    scaled = d.scaleb(decimals)
    if scaled != scaled.to_integral_value():
        raise ValueError(f"more than {decimals} decimals: {text}")
    return int(scaled)


def format_units(v: int, decimals: int) -> str:
    s = str(Decimal(v).scaleb(-decimals).normalize())
    return s if "E" not in s else format(Decimal(v).scaleb(-decimals), "f")


def reason_hash(reason: str) -> bytes:
    return keccak(text=clean_reason(reason))


def clean_reason(reason: str) -> str:
    return " ".join(reason.split())[:500]


def reason_message(account: str, tx: str, reason: str) -> str:
    return f"Helm trade reason\naccount {account.lower()}\ntx {tx.lower()}\n{clean_reason(reason)}"


@dataclass
class Token:
    address: str
    symbol: str
    decimals: int


def resolve(t: str) -> Token:
    s = t.strip()
    if s.upper() == "ETH" or s.lower() == NATIVE:
        return Token(NATIVE, "ETH", 18)
    if s.upper() in TOKENS:
        a, d = TOKENS[s.upper()]
        return Token(a, s.upper(), d)
    for sym, (a, d) in TOKENS.items():
        if a == s.lower():
            return Token(a, sym, d)
    raise ValueError(f'unknown token "{t}": use ETH, USDG or a stock symbol')


Transport = Callable[[str, Optional[dict]], Any]


def _http(url: str, body: Optional[dict]) -> Any:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, headers={"content-type": "application/json", "user-agent": "helm-agent"}, method="POST" if data else "GET")
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode())


class Helm:
    """A Helm account, seen by one agent key."""

    def __init__(self, account: str, agent_key: Optional[str] = None, engine_url: str = DEFAULT_ENGINE, rpc_url: str = PUBLIC_RPC, transport: Transport = _http):
        self.account = account.lower()
        self.key = Account.from_key(agent_key) if agent_key else None
        self.engine = engine_url.rstrip("/")
        self.rpc_url = rpc_url
        self._t = transport
        self._id = 0

    # ---------------------------------------------------------------- plumbing

    def rpc(self, method: str, params: list) -> Any:
        self._id += 1
        r = self._t(self.rpc_url, {"jsonrpc": "2.0", "id": self._id, "method": method, "params": params})
        if "error" in r:
            err = r["error"]
            raise RpcError(err.get("message", "rpc error"), err.get("data"))
        return r["result"]

    def call(self, data: bytes, frm: Optional[str] = None) -> bytes:
        q: dict = {"to": self.account, "data": "0x" + data.hex()}
        if frm:
            q["from"] = frm
        return bytes.fromhex(self.rpc("eth_call", [q, "latest"])[2:])

    def get(self, path: str) -> Any:
        return self._t(self.engine + path, None)

    def post(self, path: str, body: dict) -> Any:
        return self._t(self.engine + path, body)

    # ---------------------------------------------------------------- reads

    def rules(self) -> dict:
        out = decode(RULES_TYPES, self.call(selector("rules()")))
        return dict(zip(RULE_NAMES, out))

    def budget(self) -> dict:
        if not self.key:
            raise ValueError("budget needs the agent key")
        a = decode(["((uint64,uint64,uint64,uint64,bool,bytes32),bool,uint64,uint64,uint64,uint64,uint64)"], self.call(selector("agent(address)") + encode(["address"], [self.key.address])))[0]
        cfg, active, last, d_idx, d_spent, w_idx, w_spent = a
        r = self.rules()
        now = int(time.time())
        day, week = now // 86400, (now // 86400 + 3) // 7
        return {
            "active": active,
            "perTradeUsd": min(cfg[0], r["perTradeUsd"]),
            "dayLeftUsd": cfg[1] - (d_spent if d_idx == day else 0),
            "weekLeftUsd": cfg[2] - (w_spent if w_idx == week else 0),
            "expiresAt": cfg[3],
            "nextTradeIn": max(0, last + r["minGapSeconds"] - now),
        }

    def status(self) -> dict:
        frozen = decode(["bool"], self.call(selector("frozen()")))[0]
        value = decode(["uint256"], self.call(selector("value()")))[0]
        return {"frozen": frozen, "valueUsd": value}

    def history(self, limit: int = 20) -> list:
        return self.get(f"/api/accounts/{self.account}/trades?limit={limit}")["trades"]

    def practice(self, token_in: str, token_out: str, amount: str, preset: str = "normal") -> dict:
        return self.post("/api/practice/check", {"tokenIn": token_in, "tokenOut": token_out, "amount": amount, "preset": preset})

    def quote(self, token_in: str, token_out: str, amount: str) -> dict:
        tin, tout = resolve(token_in), resolve(token_out)
        q = self.get(f"/api/quote?tokenIn={tin.symbol}&tokenOut={tout.symbol}&amount={amount}")
        routes = [r for r in q["routes"] if r.get("out")]
        routes.sort(key=lambda r: int(r["out"]), reverse=True)
        return {"tokenIn": tin, "tokenOut": tout, "amountIn": parse_units(amount, tin.decimals), "routes": routes, "priceIn": q.get("priceIn"), "priceOut": q.get("priceOut")}

    # ---------------------------------------------------------------- the trade

    def chain_now(self) -> int:
        """The chain's clock: a deadline is checked against block time, not this machine's."""
        try:
            return int(self.rpc("eth_getBlockByNumber", ["latest", False])["timestamp"], 16)
        except Exception:
            return int(time.time())

    def _params(self, tin: Token, tout: Token, amount_in: int, min_out: int, route: dict, reason: str) -> tuple:
        data = bytes.fromhex((route.get("data") or "0x")[2:])
        return (to_checksum_address(tin.address), to_checksum_address(tout.address), amount_in, min_out, (int(route["venue"]), to_checksum_address(route["pool"]), data), reason_hash(reason), self.chain_now() + 600)

    def check(self, params: tuple) -> int:
        out = self.call(selector(f"check(address,{TRADE_TUPLE})") + encode(["address", TRADE_TUPLE], [self.key.address, params]))
        return decode(["uint8", "uint256"], out)[0]

    def trade(self, token_in: str, token_out: str, amount: str, reason: str) -> dict:
        """Asks the account for a swap. Returns status done, queued or refused, with the reason in words."""
        if not self.key:
            raise ValueError("trading needs the agent key")
        if not clean_reason(reason):
            return {"status": "refused", "code": "NoReason", "text": "Every Helm trade needs a reason."}
        q = self.quote(token_in, token_out, amount)
        if not q["routes"]:
            return {"status": "refused", "code": "NoRoute", "text": "No pool trades this pair."}
        best = q["routes"][0]
        r = self.rules()
        out = int(best["out"])
        min_out = out * (10000 - min(50, r["maxSlippageBps"])) // 10000
        tin, tout = q["tokenIn"], q["tokenOut"]
        if q["priceIn"] and q["priceOut"]:
            fair = q["amountIn"] * int(q["priceIn"]) * 10 ** tout.decimals // (int(q["priceOut"]) * 10 ** tin.decimals)
            floor = -(-fair * (10000 - r["maxSlippageBps"]) // 10000)
            if min_out < floor <= out:
                min_out = floor
        params = self._params(tin, tout, q["amountIn"], min_out, best, reason)
        code = self.check(params)
        if code not in (0, 1):
            return {"status": "refused", "code": code, "text": CODES.get(code, "refused")}
        data = selector(f"trade({TRADE_TUPLE})") + encode([TRADE_TUPLE], [params])
        tx = {"from": self.key.address, "to": to_checksum_address(self.account), "data": "0x" + data.hex(), "value": "0x0"}
        try:
            gas = int(self.rpc("eth_estimateGas", [tx]), 16)
        except RpcError as e:
            name = ERROR_NAMES.get((e.data or "")[:10], "Reverted")
            return {"status": "refused", "code": name, "text": f"The trade would revert: {name}."}
        price = int(self.rpc("eth_gasPrice", []), 16)
        nonce = int(self.rpc("eth_getTransactionCount", [self.key.address, "pending"]), 16)
        signed = self.key.sign_transaction({"chainId": CHAIN_ID, "type": 2, "to": tx["to"], "data": tx["data"], "value": 0, "gas": gas * 13 // 10 + 30000, "maxFeePerGas": price * 2 + 1, "maxPriorityFeePerGas": 0, "nonce": nonce})
        raw = signed.raw_transaction if hasattr(signed, "raw_transaction") else signed.rawTransaction
        h = self.rpc("eth_sendRawTransaction", ["0x" + raw.hex().removeprefix("0x")])
        receipt = None
        for _ in range(180):
            receipt = self.rpc("eth_getTransactionReceipt", [h])
            if receipt:
                break
            time.sleep(1)
        if not receipt or receipt.get("status") != "0x1":
            return {"status": "refused", "code": "Reverted", "text": f"The trade did not go through ({h})."}
        saved = self.save_reason(h, reason)
        for log in receipt["logs"]:
            if log["address"].lower() != self.account:
                continue
            if log["topics"][0] == TRADED:
                vals = decode(["uint256", "uint256", "uint256", "uint8", "address", "bytes32"], bytes.fromhex(log["data"][2:]))
                return {"status": "done", "tx": h, "amountOut": vals[1], "route": best["label"], "reasonSaved": saved}
            if log["topics"][0] == QUEUED:
                return {"status": "queued", "tx": h, "queueId": int(log["topics"][1], 16), "text": "Over a limit: waiting for the owner's approval.", "reasonSaved": saved}
        return {"status": "refused", "code": "NoEvent", "text": f"No trade event in {h}."}

    def save_reason(self, tx: str, reason: str) -> bool:
        sig = self.key.sign_message(encode_defunct(text=reason_message(self.account, tx, reason))).signature.hex()
        try:
            self.post("/api/reasons", {"account": self.account, "tx": tx, "reason": clean_reason(reason), "signature": "0x" + sig.removeprefix("0x")})
            return True
        except Exception:
            return False


class RpcError(Exception):
    def __init__(self, message: str, data: Any = None):
        super().__init__(message)
        self.data = data if isinstance(data, str) else None
