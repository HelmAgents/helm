// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Env} from "./utils/Env.sol";
import {HelmAccount} from "../src/HelmAccount.sol";
import {Rules, TradeParams} from "../src/HelmTypes.sol";

contract QueueTest is Env {
    HelmAccount acct;

    function setUp() public override {
        super.setUp();
        acct = _account(1); // Normal: 250 per trade, 1,000 a day, 4,000 a week, one hour to approve
    }

    function _big() internal view returns (TradeParams memory) {
        return _trade(address(usdg), address(nvda), 1_900e6, _nvdaFor(1_900e6), nvdaUsdg);
    }

    function test_overLimitIsQueuedNotRun() public {
        vm.prank(agentKey);
        (uint256 out, uint256 id) = acct.trade(_big());
        assertEq(out, 0);
        assertEq(id, 1);
        assertEq(usdg.balanceOf(address(acct)), 5_000e6);
        HelmAccount.QueuedTrade memory q = acct.queued(1);
        assertEq(q.status, 1);
        assertEq(q.usdValue, 1_900e6);
        assertEq(q.agent, agentKey);
        assertEq(q.expiresAt, block.timestamp + 1 hours);
        assertEq(acct.openIds().length, 1);
    }

    function test_ownerApprovesAndItRuns() public {
        vm.prank(agentKey);
        acct.trade(_big());
        uint256 q = _quote(nvdaUsdg, address(usdg), 1_900e6);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.approveQueued(1, q);
        vm.prank(owner);
        uint256 out = acct.approveQueued(1, (q * 995) / 1000);
        assertEq(out, q);
        assertEq(acct.queued(1).status, 2);
        assertEq(acct.daySpent(), 1_900e6);
        vm.prank(owner);
        vm.expectRevert(HelmAccount.NotWaiting.selector);
        acct.approveQueued(1, 0);
    }

    function test_approvalStillChecksSlippage() public {
        vm.prank(agentKey);
        acct.trade(_big());
        vm.prank(owner);
        vm.expectRevert(HelmAccount.SlippageTooWide.selector);
        acct.approveQueued(1, 1);
    }

    function test_decline() public {
        vm.prank(agentKey);
        acct.trade(_big());
        vm.prank(owner);
        acct.declineQueued(1);
        assertEq(acct.queued(1).status, 3);
        assertEq(usdg.balanceOf(address(acct)), 5_000e6);
    }

    function test_expires() public {
        vm.prank(agentKey);
        acct.trade(_big());
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        vm.prank(owner);
        vm.expectRevert(HelmAccount.NotWaiting.selector);
        acct.approveQueued(1, _nvdaFor(1_900e6));
    }

    function test_frozenBlocksApproval() public {
        vm.prank(agentKey);
        acct.trade(_big());
        vm.startPrank(owner);
        acct.freeze();
        vm.expectRevert(HelmAccount.IsFrozen.selector);
        acct.approveQueued(1, _nvdaFor(1_900e6));
        vm.stopPrank();
    }

    function test_noQueueMeansRefused() public {
        Rules memory r = acct.rules();
        r.approvalTtlSeconds = 0;
        vm.prank(owner);
        acct.setRules(r);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.OverLimit.selector);
        acct.trade(_big());
    }

    function test_dayBudgetQueues() public {
        for (uint256 i; i < 4; ++i) {
            uint256 q = _quote(nvdaUsdg, address(usdg), 240e6);
            TradeParams memory p = _trade(address(usdg), address(nvda), 240e6, (q * 995) / 1000, nvdaUsdg);
            vm.prank(agentKey);
            (uint256 out,) = acct.trade(p);
            assertGt(out, 0);
            vm.warp(vm.getBlockTimestamp() + 61);
        }
        assertEq(acct.daySpent(), 960e6);
        TradeParams memory p2 = _trade(address(usdg), address(nvda), 50e6, _nvdaFor(50e6), nvdaUsdg);
        vm.prank(agentKey);
        (, uint256 id) = acct.trade(p2);
        assertEq(id, 1);
        // next day it fits again
        vm.warp(T0 + 1 days);
        p2.deadline = vm.getBlockTimestamp() + 60;
        (uint8 code,) = acct.check(agentKey, p2);
        assertEq(code, 0);
    }

    function test_queueIsCapped() public {
        Rules memory r = acct.rules();
        r.minGapSeconds = 0;
        vm.prank(owner);
        acct.setRules(r);
        for (uint256 i; i < 32; ++i) {
            vm.prank(agentKey);
            acct.trade(_big());
        }
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.QueueFull.selector);
        acct.trade(_big());
        // expired entries make room again
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        TradeParams memory p = _big();
        p.deadline = vm.getBlockTimestamp() + 60;
        vm.prank(agentKey);
        (, uint256 id) = acct.trade(p);
        assertEq(id, 33);
    }
}
