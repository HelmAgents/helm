# helm-agent

Python client for [Helm](https://helmprotocol.fun) on Robinhood Chain: an agent or a bot trades through a Helm
account, and the account's contract enforces the owner's rules on every trade.

```bash
pip install helm-agent
```

```python
import os
from helm_agent import Helm

helm = Helm(account="0x...", agent_key=os.environ["HELM_AGENT_KEY"])

helm.quote("USDG", "NVDA", "180")          # every route's price, and the Chainlink prices
r = helm.trade("USDG", "NVDA", "180", reason="Pullback to the 20 day average")
# r["status"]: "done" (tx, amountOut), "queued" (waiting for the owner) or "refused" (code, text)

helm.rules(); helm.budget(); helm.status(); helm.history(); helm.practice("USDG", "TSLA", "2400")
```

The agent key can only ask the account for a swap. Amounts are exact integers in each token's smallest unit, and
decimal text is parsed on the digits. Use at your own risk: trading can lose money, and nothing here is advice.
