# Other trading MCPs

Robinhood Chain has other MCP servers that trade. Most of them either hold the real wallet key themselves or hand
every trade back to the person to sign. Helm can run one of them for you and route its trades through your account.

```bash
npx -y @helmprotocol/mcp --wrap -- npx -y <another-trading-mcp>
```

What happens:

1. @helmprotocol/mcp starts the other server as a child process and lists its tools.
2. Tools that only read (prices, balances, news) are passed through unchanged.
3. Every tool whose name says it trades (`swap`, `trade`, `buy`, `sell`, `order`, `exchange`, `execute`) is taken over.
   The call's two tokens and the amount are read from its arguments by the names such tools use (`fromToken` and
   `toToken`, `sellToken` and `buyToken`, `tokenIn` and `tokenOut`, or `symbol` with `side`), a `reason` is required,
   and the trade runs as a Helm swap: the account's rules apply and the other server never signs anything.
4. A call Helm cannot read is refused with a message pointing at `helm_swap`.
5. The seven Helm tools are there as well.

Set the same variables as for the [MCP server](/docs/mcp): `HELM_ACCOUNT`, `HELM_AGENT_KEY` and, if you like,
`HELM_ENGINE_URL` and `HELM_RPC_URL`.
