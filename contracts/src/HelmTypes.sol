// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice The rule set of one Helm account (docs/specs/rules.md). Dollar amounts have 6 decimals, like USDG.
struct Rules {
    uint64 perTradeUsd;
    uint64 perDayUsd;
    uint64 perWeekUsd;
    uint16 maxSlippageBps;
    uint16 startMinute;
    uint16 endMinute;
    uint8 weekdays;
    uint32 minGapSeconds;
    uint16 lossFreezeBps;
    uint32 lossWindowSeconds;
    uint16 fastTrades;
    uint32 fastWindowSeconds;
    uint32 approvalTtlSeconds;
    uint16 maxSellLossBps;
    bool allowStocks;
    bool allowPons;
}

/// @notice What the owner gives an agent key: its own limits on top of the account's, an expiry and a label.
struct AgentConfig {
    uint64 perTradeUsd;
    uint64 perDayUsd;
    uint64 perWeekUsd;
    uint64 expiresAt;
    bool allTokens;
    bytes32 label;
}

/// @notice Where a swap runs. venue: 0 Uniswap v2 pair, 1 Uniswap v3 pool, 2 Uniswap v4 pool (data = abi.encode of the
///         PoolKey), 3 Pons launch curve, 4 aggregator (pool = the aggregator, data = its calldata).
struct Route {
    uint8 venue;
    address pool;
    bytes data;
}

/// @notice A trade an agent asks for. ETH is address(0). reason is the keccak256 of the agent's written reason.
struct TradeParams {
    address tokenIn;
    address tokenOut;
    uint256 amountIn;
    uint256 minOut;
    Route route;
    bytes32 reason;
    uint256 deadline;
}

library Venue {
    uint8 internal constant V2 = 0;
    uint8 internal constant V3 = 1;
    uint8 internal constant V4 = 2;
    uint8 internal constant CURVE = 3;
    uint8 internal constant AGGREGATOR = 4;
}
