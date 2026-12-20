// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Env} from "./utils/Env.sol";
import {HelmAccount} from "../src/HelmAccount.sol";
import {Rules, TradeParams} from "../src/HelmTypes.sol";

contract FreezeTest is Env {
    HelmAccount acct;

    function setUp() public override {
        super.setUp();
        acct = _account(1);
    }

    function _buy(uint256 usdIn) internal {
        uint256 q = _quote(nvdaUsdg, address(usdg), usdIn);
        TradeParams memory p = _trade(address(usdg), address(nvda), usdIn, (q * 995) / 1000, nvdaUsdg);
        vm.prank(agentKey);
        acct.trade(p);
    }

    function test_frozenRefusesTradesButWithdrawWorks() public {
        vm.prank(owner);
        acct.freeze();
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), nvdaUsdg);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.IsFrozen.selector);
        acct.trade(p);
        vm.prank(owner);
        acct.withdraw(address(usdg), 1_000e6);
        assertEq(usdg.balanceOf(owner), 1_000e6);
    }

    function test_tooFastFreezes() public {
        Rules memory r = acct.rules();
        r.minGapSeconds = 0;
        vm.prank(owner);
        acct.setRules(r);
        for (uint256 i; i < 6; ++i) _buy(20e6);
        assertFalse(acct.frozen());
        _buy(20e6);
        assertTrue(acct.frozen());
        assertEq(acct.frozenReason(), 4);
        // a new window after unfreezing
        vm.prank(owner);
        acct.unfreeze();
        _buy(20e6);
        assertFalse(acct.frozen());
    }

    function test_lossFreezes() public {
        _buy(240e6); // about 1.33 NVDA
        vm.warp(vm.getBlockTimestamp() + 61);
        _buy(240e6);
        assertFalse(acct.frozen());
        // the account is worth about 30,000 + 5,000; NVDA is about 480 of it. Crash ETH by 10%: over 8%.
        ethFeed.set(2700e8);
        vm.warp(vm.getBlockTimestamp() + 61);
        _buy(10e6);
        assertTrue(acct.frozen());
        assertEq(acct.frozenReason(), 3);
    }

    function test_smallLossDoesNotFreeze() public {
        _buy(240e6);
        ethFeed.set(2900e8);
        vm.warp(vm.getBlockTimestamp() + 61);
        _buy(10e6);
        assertFalse(acct.frozen());
    }

    function test_withdrawStartsNewLossWindow() public {
        _buy(100e6);
        vm.prank(owner);
        acct.withdraw(address(0), 9 ether);
        assertEq(acct.lossWindowStart(), 0);
        vm.warp(vm.getBlockTimestamp() + 61);
        _buy(100e6);
        assertFalse(acct.frozen());
        assertEq(acct.lossWindowStart(), block.timestamp);
    }

    function test_valueCountsEverything() public {
        // 10 ETH at 3,000 + 5,000 USDG
        assertEq(acct.value(), 35_000e6 - 0);
    }
}
