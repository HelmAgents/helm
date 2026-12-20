// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Env} from "./utils/Env.sol";
import {HelmAccount} from "../src/HelmAccount.sol";
import {HelmFactory} from "../src/HelmFactory.sol";
import {Rules} from "../src/HelmTypes.sol";
import {MockToken} from "./mocks/Mocks.sol";

contract AccountTest is Env {
    HelmAccount acct;

    function setUp() public override {
        super.setUp();
        acct = _account(1);
    }

    function test_factoryMakesAccountAtPredictedAddress() public {
        address predicted = factory.predict(stranger, bytes32("x"));
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        address a = factory.createWithPreset{value: 1 ether}(0, bytes32("x"), address(0), address(0), 0);
        assertEq(a, predicted);
        assertEq(HelmAccount(payable(a)).owner(), stranger);
        assertEq(a.balance, 1 ether);
        assertTrue(factory.isAccount(a));
        assertEq(factory.accountsOf(stranger)[0], a);
        assertEq(HelmAccount(payable(a)).rules().perTradeUsd, 100e6);
    }

    function test_sameSaltDifferentOwnerDifferentAddress() public view {
        assertTrue(factory.predict(owner, bytes32(0)) != factory.predict(stranger, bytes32(0)));
    }

    function test_firstDepositInToken() public {
        usdg.mint(stranger, 1_000e6);
        vm.startPrank(stranger);
        usdg.approve(address(factory), 1_000e6);
        address a = factory.createWithPreset(1, bytes32("t"), address(0), address(usdg), 1_000e6);
        vm.stopPrank();
        assertEq(usdg.balanceOf(a), 1_000e6);
        assertTrue(HelmAccount(payable(a)).isHeld(address(usdg)));
    }

    function test_customRulesAndBadRules() public {
        Rules memory r = _rules(1);
        r.perTradeUsd = 7e6;
        vm.prank(stranger);
        address a = factory.createAccount(bytes32("c"), r, address(0), address(0), 0);
        assertEq(HelmAccount(payable(a)).rules().perTradeUsd, 7e6);
        r.perTradeUsd = r.perDayUsd + 1;
        vm.prank(stranger);
        vm.expectRevert(HelmAccount.BadRules.selector);
        factory.createAccount(bytes32("d"), r, address(0), address(0), 0);
    }

    function test_presetsUnknown() public {
        vm.expectRevert();
        factory.preset(3);
    }

    function test_implementationCannotBeUsed() public {
        vm.expectRevert(HelmAccount.AlreadySetUp.selector);
        impl.initialize(stranger, address(0), _rules(1));
    }

    function test_cannotInitialiseTwice() public {
        vm.expectRevert(HelmAccount.AlreadySetUp.selector);
        acct.initialize(stranger, address(0), _rules(1));
    }

    function test_depositAndWithdrawGoToOwnerOnly() public {
        usdg.mint(stranger, 100e6);
        vm.startPrank(stranger);
        usdg.approve(address(acct), 100e6);
        acct.deposit(address(usdg), 100e6);
        vm.stopPrank();
        assertEq(usdg.balanceOf(address(acct)), 5_100e6);

        vm.prank(stranger);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.withdraw(address(usdg), 1);

        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.withdraw(address(usdg), 1);

        vm.prank(owner);
        acct.withdraw(address(usdg), 100e6);
        assertEq(usdg.balanceOf(owner), 100e6);

        uint256 b = owner.balance;
        vm.prank(owner);
        acct.withdraw(address(0), 1 ether);
        assertEq(owner.balance, b + 1 ether);
    }

    function test_withdrawEthUnwrapsWeth() public {
        _mint(address(weth), address(acct), 5 ether);
        assertEq(acct.ethBalance(), 15 ether);
        uint256 b = owner.balance;
        vm.prank(owner);
        acct.withdrawEth(14 ether);
        assertEq(owner.balance, b + 14 ether);
        assertEq(acct.ethBalance(), 1 ether);
    }

    function test_plainEthTransferIsADeposit() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(acct).call{value: 1 ether}("");
        assertTrue(ok);
        assertEq(address(acct).balance, 11 ether);
    }

    function test_freezeUnfreezeByOwner() public {
        vm.prank(owner);
        acct.freeze();
        assertTrue(acct.frozen());
        assertEq(acct.frozenReason(), 1);
        vm.prank(stranger);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.unfreeze();
        vm.prank(owner);
        acct.unfreeze();
        assertFalse(acct.frozen());
    }

    function test_guardianCanFreezeOnly() public {
        vm.prank(owner);
        acct.setGuardian(guardianKey);
        vm.startPrank(guardianKey);
        acct.freeze();
        assertEq(acct.frozenReason(), 2);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.unfreeze();
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.withdraw(address(0), 1);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.emergencyWithdraw(new address[](0));
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.setRules(_rules(2));
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.setGuardian(stranger);
        vm.stopPrank();
    }

    function test_guardianSetAtCreation() public {
        vm.prank(stranger);
        address a = factory.createWithPreset(1, bytes32("g"), guardianKey, address(0), 0);
        assertEq(HelmAccount(payable(a)).guardian(), guardianKey);
        vm.prank(guardianKey);
        HelmAccount(payable(a)).freeze();
        assertTrue(HelmAccount(payable(a)).frozen());
    }

    function test_strangerCannotFreeze() public {
        vm.prank(stranger);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.freeze();
    }

    function test_emergencyWithdrawWhileFrozenWithBrokenFeeds() public {
        _mint(address(weth), address(acct), 2 ether);
        nvda.mint(address(acct), 3 ether);
        vm.prank(owner);
        acct.freeze();
        ethFeed.breakIt(true);
        usdgFeed.breakIt(true);
        nvdaFeed.breakIt(true);
        address[] memory list = new address[](3);
        list[0] = address(weth);
        list[1] = address(usdg);
        list[2] = address(nvda);
        uint256 b = owner.balance;
        vm.prank(owner);
        acct.emergencyWithdraw(list);
        assertEq(owner.balance, b + 10 ether);
        assertEq(weth.balanceOf(owner), 2 ether);
        assertEq(usdg.balanceOf(owner), 5_000e6);
        assertEq(nvda.balanceOf(owner), 3 ether);
        assertEq(address(acct).balance, 0);
    }

    function test_emergencyWithdrawSkipsATokenThatFails() public {
        BadToken bad = new BadToken();
        address[] memory list = new address[](2);
        list[0] = address(bad);
        list[1] = address(usdg);
        vm.prank(owner);
        acct.emergencyWithdraw(list);
        assertEq(usdg.balanceOf(owner), 5_000e6);
    }
}

contract BadToken {
    function balanceOf(address) external pure returns (uint256) {
        return 1e18;
    }

    function transfer(address, uint256) external pure returns (bool) {
        revert("no");
    }
}
