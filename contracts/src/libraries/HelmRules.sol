// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Rules} from "../HelmTypes.sol";

/// @notice The arithmetic of the rules (docs/specs/rules.md), kept pure so the SDK can mirror it and a shared vector
///         test holds both to the same answers.
library HelmRules {
    uint256 internal constant BPS = 10_000;

    /// @notice Monday is 0. 1 January 1970 was a Thursday.
    function weekday(uint256 ts) internal pure returns (uint256) {
        return (ts / 1 days + 3) % 7;
    }

    function dayIndex(uint256 ts) internal pure returns (uint64) {
        return uint64(ts / 1 days);
    }

    /// @notice Weeks start Monday 00:00 UTC.
    function weekIndex(uint256 ts) internal pure returns (uint64) {
        return uint64((ts / 1 days + 3) / 7);
    }

    /// @notice True when `ts` is inside the active window on an allowed weekday. A window may wrap midnight; then the
    ///         weekday is the one the window started on.
    function inHours(Rules memory r, uint256 ts) internal pure returns (bool) {
        uint256 minute = (ts % 1 days) / 60;
        uint256 day = weekday(ts);
        if (r.startMinute == r.endMinute) return (r.weekdays >> day) & 1 == 1;
        if (r.startMinute < r.endMinute) {
            return minute >= r.startMinute && minute < r.endMinute && (r.weekdays >> day) & 1 == 1;
        }
        // wraps midnight: the late part belongs to today, the early part to yesterday's window
        if (minute >= r.startMinute) return (r.weekdays >> day) & 1 == 1;
        if (minute < r.endMinute) return (r.weekdays >> ((day + 6) % 7)) & 1 == 1;
        return false;
    }

    /// @notice What `amountIn` is worth in the output token at the two USD prices (8 decimals each).
    function fairOut(uint256 amountIn, uint256 priceIn, uint8 decIn, uint256 priceOut, uint8 decOut)
        internal
        pure
        returns (uint256)
    {
        if (priceOut == 0) return 0;
        return mulDiv(amountIn, priceIn * 10 ** decOut, priceOut * 10 ** decIn);
    }

    function slippageOk(uint256 minOut, uint256 fair, uint16 maxSlippageBps) internal pure returns (bool) {
        return minOut * BPS >= fair * (BPS - maxSlippageBps);
    }

    /// @notice Spent so far in the current period: zero when the stored period is an older one.
    function used(uint64 storedIndex, uint64 storedSpent, uint64 nowIndex) internal pure returns (uint64) {
        return storedIndex == nowIndex ? storedSpent : 0;
    }

    /// @notice floor(a * b / d) without overflowing on the product (512 bit, as in Uniswap's FullMath).
    function mulDiv(uint256 a, uint256 b, uint256 d) internal pure returns (uint256 result) {
        unchecked {
            uint256 prod0;
            uint256 prod1;
            assembly ("memory-safe") {
                let mm := mulmod(a, b, not(0))
                prod0 := mul(a, b)
                prod1 := sub(sub(mm, prod0), lt(mm, prod0))
            }
            require(d > prod1);
            if (prod1 == 0) {
                assembly ("memory-safe") {
                    result := div(prod0, d)
                }
                return result;
            }
            uint256 remainder;
            assembly ("memory-safe") {
                remainder := mulmod(a, b, d)
                prod1 := sub(prod1, gt(remainder, prod0))
                prod0 := sub(prod0, remainder)
            }
            uint256 twos = d & (~d + 1);
            assembly ("memory-safe") {
                d := div(d, twos)
                prod0 := div(prod0, twos)
                twos := add(div(sub(0, twos), twos), 1)
            }
            prod0 |= prod1 * twos;
            uint256 inv = (3 * d) ^ 2;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            inv *= 2 - d * inv;
            result = prod0 * inv;
        }
    }
}
