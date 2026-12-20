// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Env} from "./utils/Env.sol";
import {HelmAccount} from "../src/HelmAccount.sol";
import {AgentConfig, TradeParams} from "../src/HelmTypes.sol";

contract AgentsTest is Env {
    HelmAccount acct;
    address second = makeAddr("second");

    function setUp() public override {
        super.setUp();
        acct = _account(1);
    }

    function test_addPassesGasMoneyOnlyFromTheCall() public {
        uint256 before = address(acct).balance;
        vm.prank(owner);
        acct.addAgent{value: 0.01 ether}(second, _agentCfg(), new address[](0));
        assertEq(second.balance, 0.01 ether);
        assertEq(address(acct).balance, before);
        assertEq(acct.agentList().length, 2);
        assertTrue(acct.agent(second).active);
    }

    function test_onlyOwnerManagesAgents() public {
        vm.startPrank(agentKey);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.addAgent(second, _agentCfg(), new address[](0));
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.removeAgent(agentKey);
        AgentConfig memory c = _agentCfg();
        c.perTradeUsd = type(uint64).max;
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.changeAgent(agentKey, c);
        vm.stopPrank();
    }

    function test_badAgents() public {
        vm.startPrank(owner);
        vm.expectRevert(HelmAccount.BadAgent.selector);
        acct.addAgent(owner, _agentCfg(), new address[](0));
        vm.expectRevert(HelmAccount.BadAgent.selector);
        acct.addAgent(address(acct), _agentCfg(), new address[](0));
        vm.expectRevert(HelmAccount.AgentExists.selector);
        acct.addAgent(agentKey, _agentCfg(), new address[](0));
        AgentConfig memory c = _agentCfg();
        c.label = bytes32(0);
        vm.expectRevert(HelmAccount.BadAgent.selector);
        acct.addAgent(second, c, new address[](0));
        c = _agentCfg();
        c.perDayUsd = c.perTradeUsd - 1;
        vm.expectRevert(HelmAccount.BadAgent.selector);
        acct.addAgent(second, c, new address[](0));
        vm.stopPrank();
    }

    function test_removeIsInstant() public {
        vm.prank(owner);
        acct.removeAgent(agentKey);
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), nvdaUsdg);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.NotAgent.selector);
        acct.trade(p);
        // added again keeps one entry in the list
        vm.prank(owner);
        acct.addAgent(agentKey, _agentCfg(), new address[](0));
        assertEq(acct.agentList().length, 1);
    }

    function test_expiry() public {
        AgentConfig memory c = _agentCfg();
        c.expiresAt = uint64(block.timestamp + 1 hours);
        vm.prank(owner);
        acct.changeAgent(agentKey, c);
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), nvdaUsdg);
        p.deadline = vm.getBlockTimestamp() + 60;
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.AgentExpired.selector);
        acct.trade(p);
    }

    function test_tokenSubset() public {
        AgentConfig memory c = _agentCfg();
        c.allTokens = false;
        vm.prank(owner);
        acct.changeAgent(agentKey, c);
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), nvdaUsdg);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.TokenNotAllowed.selector);
        acct.trade(p);
        address[] memory t = new address[](1);
        t[0] = address(nvda);
        vm.prank(owner);
        acct.setAgentTokens(agentKey, t, true);
        vm.prank(agentKey);
        (uint256 out,) = acct.trade(p);
        assertGt(out, 0.5 ether);
    }

    function test_agentBudgetsSeparate() public {
        AgentConfig memory c = _agentCfg();
        c.perTradeUsd = 50e6;
        c.perDayUsd = 60e6;
        c.perWeekUsd = 60e6;
        vm.prank(owner);
        acct.addAgent(second, c, new address[](0));
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), nvdaUsdg);
        (uint8 code,) = acct.check(second, p);
        assertEq(code, acct.QUEUE());
        (code,) = acct.check(agentKey, p);
        assertEq(code, acct.OK());
    }
}
