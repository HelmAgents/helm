// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Rules} from "./HelmTypes.sol";

/// @notice The rule presets Careful (0), Normal (1) and Degen (2), as in docs/specs/rules.md. The SDK holds the same
///         numbers and a test keeps the two equal.
library HelmPresets {
    error UnknownPreset(uint8 preset);

    uint64 internal constant USD = 1e6;
    uint8 internal constant WEEKDAYS = 0x1f; // Monday to Friday
    uint8 internal constant EVERY_DAY = 0x7f;

    function get(uint8 preset) internal pure returns (Rules memory r) {
        if (preset == 0) {
            r = Rules({
                perTradeUsd: 100 * USD,
                perDayUsd: 300 * USD,
                perWeekUsd: 1_000 * USD,
                maxSlippageBps: 50,
                startMinute: 13 * 60,
                endMinute: 21 * 60,
                weekdays: WEEKDAYS,
                minGapSeconds: 300,
                lossFreezeBps: 500,
                lossWindowSeconds: 1 days,
                fastTrades: 4,
                fastWindowSeconds: 600,
                approvalTtlSeconds: 6 hours,
                maxSellLossBps: 1000,
                allowStocks: true,
                allowPons: false
            });
        } else if (preset == 1) {
            r = Rules({
                perTradeUsd: 250 * USD,
                perDayUsd: 1_000 * USD,
                perWeekUsd: 4_000 * USD,
                maxSlippageBps: 100,
                startMinute: 8 * 60,
                endMinute: 22 * 60,
                weekdays: EVERY_DAY,
                minGapSeconds: 60,
                lossFreezeBps: 800,
                lossWindowSeconds: 1 days,
                fastTrades: 6,
                fastWindowSeconds: 600,
                approvalTtlSeconds: 1 hours,
                maxSellLossBps: 1500,
                allowStocks: true,
                allowPons: false
            });
        } else if (preset == 2) {
            r = Rules({
                perTradeUsd: 2_500 * USD,
                perDayUsd: 10_000 * USD,
                perWeekUsd: 40_000 * USD,
                maxSlippageBps: 300,
                startMinute: 0,
                endMinute: 0,
                weekdays: EVERY_DAY,
                minGapSeconds: 0,
                lossFreezeBps: 2500,
                lossWindowSeconds: 1 days,
                fastTrades: 30,
                fastWindowSeconds: 600,
                approvalTtlSeconds: 1 hours,
                maxSellLossBps: 3000,
                allowStocks: true,
                allowPons: true
            });
        } else {
            revert UnknownPreset(preset);
        }
    }
}
