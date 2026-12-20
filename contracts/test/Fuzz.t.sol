// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Env} from "./utils/Env.sol";
import {HelmAccount} from "../src/HelmAccount.sol";
import {Rules, TradeParams} from "../src/HelmTypes.sol";

contract FuzzTest is Env {
    HelmAccount acct;

    function setUp() public override {
        super.setUp();
        acct = _account(1);
    }

    /// @notice A trade is queued exactly when it is over the per trade limit (250 in Normal) and runs otherwise.
    function testFuzz_queueExactlyOverLimit(uint256 usd) public {
        usd = bound(usd, 1e6, 4_000e6);
        TradeParams memory p = _trade(address(usdg), address(nvda), usd, _nvdaFor(usd), nvdaUsdg);
        (uint8 code, uint256 v) = acct.check(agentKey, p);
        assertEq(v, usd);
        assertEq(code, usd > 250e6 ? 1 : 0);
    }

    /// @notice Any minimum below the slippage cap is refused, any at or above it passes the price check.
    function testFuzz_slippageBoundary(uint256 minOut) public view {
        uint256 fair = (uint256(100e6) * 1e12) / 180;
        minOut = bound(minOut, 0, fair * 2);
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, minOut, nvdaUsdg);
        (uint8 code,) = acct.check(agentKey, p);
        bool ok = minOut * 10_000 >= fair * 9_900;
        assertEq(code, ok ? 0 : acct.R_SLIPPAGE());
    }

    /// @notice The output always lands in the account and never less than asked.
    function testFuzz_outputLandsInAccount(uint256 amount) public {
        amount = bound(amount, 1e6, 240e6);
        uint256 q = _quote(nvdaUsdg, address(usdg), amount);
        uint256 before = nvda.balanceOf(address(acct));
        vm.prank(agentKey);
        (uint256 out,) = acct.trade(_trade(address(usdg), address(nvda), amount, (q * 995) / 1000, nvdaUsdg));
        assertEq(nvda.balanceOf(address(acct)), before + out);
        assertEq(out, q);
    }

    /// @notice Withdrawals of any amount up to the balance go to the owner and nowhere else.
    function testFuzz_withdraw(uint256 amount) public {
        amount = bound(amount, 1, 5_000e6);
        vm.prank(owner);
        acct.withdraw(address(usdg), amount);
        assertEq(usdg.balanceOf(owner), amount);
    }
}
