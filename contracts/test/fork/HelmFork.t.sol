// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ForkBase} from "./ForkBase.sol";
import {RH} from "../../script/RH.sol";
import {HelmAccount} from "../../src/HelmAccount.sol";
import {Rules, TradeParams, Venue} from "../../src/HelmTypes.sol";
import {ILaunchFactory} from "../../src/token/ILaunch.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {MockToken} from "../mocks/Mocks.sol";

interface IERC20 {
    function balanceOf(address) external view returns (uint256);
    function totalSupply() external view returns (uint256);
}

/// @notice The account system on real Robinhood Chain pools, prices and launchpad, nothing seeded by Helm.
contract HelmForkTest is ForkBase {
    address owner;
    address key;

    function setUp() public {
        if (!_fork()) return;
        owner = _fresh("owner");
        key = _fresh("agent");
    }

    function test_realPrices() public view {
        (uint256 eth,, bool ok) = sys.registry.priceOf(address(0));
        assertTrue(ok);
        assertGt(eth, 100e8);
        (uint256 usd,, bool ok2) = sys.registry.priceOf(RH.USDG);
        assertTrue(ok2);
        assertApproxEqRel(usd, 1e8, 0.02e18);
        (uint256 nvda,, bool ok3) = sys.registry.priceOf(RH.NVDA);
        assertTrue(ok3);
        assertGt(nvda, 10e8);
        assertTrue(sys.registry.kindOf(RH.TSLA) == 2);
    }

    function test_ethToUsdgOnRealV3Pool() public {
        HelmAccount a = _account(owner, 1, 1 ether);
        _agent(a, owner, key);
        TradeParams memory p = _p(address(0), RH.USDG, 0.05 ether, Venue.V3, RH.WETH_USDG_V3_100, "");
        uint256 q = _dry(a, key, p);
        p.minOut = (q * 998) / 1000;
        vm.prank(key);
        (uint256 out,) = a.trade(p);
        assertEq(out, q);
        assertEq(IERC20(RH.USDG).balanceOf(address(a)), q);
        assertEq(address(a).balance, 0.95 ether);
        assertEq(IERC20(RH.USDG).balanceOf(address(sys.router)), 0);
        assertEq(IERC20(RH.WETH).balanceOf(address(sys.router)), 0);
    }

    function test_usdgToStockAndBackOnRealPools() public {
        HelmAccount a = _account(owner, 2, 1 ether);
        _agent(a, owner, key);
        TradeParams memory p = _p(address(0), RH.USDG, 0.2 ether, Venue.V3, RH.WETH_USDG_V3_100, "");
        p.minOut = (_dry(a, key, p) * 998) / 1000;
        vm.prank(key);
        (uint256 usdg,) = a.trade(p);
        p = _p(RH.USDG, RH.NVDA, usdg, Venue.V3, RH.NVDA_USDG_V3_500, "");
        p.minOut = (_dry(a, key, p) * 998) / 1000;
        vm.prank(key);
        (uint256 nvda,) = a.trade(p);
        assertGt(nvda, 0);
        assertEq(IERC20(RH.NVDA).balanceOf(address(a)), nvda);
        assertGt(a.value(), 0);
    }

    function test_ethToUsdgOnRealV2Pair() public {
        HelmAccount a = _account(owner, 1, 1 ether);
        _agent(a, owner, key);
        TradeParams memory p = _p(address(0), RH.USDG, 0.01 ether, Venue.V2, RH.WETH_USDG_V2, "");
        uint256 q = _dry(a, key, p);
        p.minOut = (q * 998) / 1000;
        vm.prank(key);
        (uint256 out,) = a.trade(p);
        assertEq(out, q);
    }

    function test_ponsTokenOnCurveThenInItsPool() public {
        address launcher = _fresh("launcher");
        (address token, address curve) = _launch("HELMTEST", launcher);
        HelmAccount a = _account(owner, 2, 2 ether);
        _agent(a, owner, key);
        assertTrue(sys.registry.isPons(token));
        TradeParams memory p = _p(address(0), token, 0.05 ether, Venue.CURVE, curve, "");
        p.minOut = 1;
        vm.prank(key);
        (uint256 got,) = a.trade(p);
        assertGt(got, 0);
        assertEq(IERC20(token).balanceOf(address(a)), got);
        assertGt(a.costUsd(token), 0);

        _graduate(token, curve);
        ILaunchFactory.Launch memory l = ILaunchFactory(RH.PONS_FACTORY).getLaunchedToken(token);
        assertEq(uint8(l.phase), uint8(ILaunchFactory.Phase.PoolCreated));
        PoolKey memory k = PoolKey(Currency.wrap(address(0)), Currency.wrap(token), l.poolFee, l.tickSpacing, IHooks(ILaunchFactory(RH.PONS_FACTORY).memeHook()));
        vm.warp(vm.getBlockTimestamp() + 10);
        p = _p(address(0), token, 0.05 ether, Venue.V4, address(0), abi.encode(k));
        p.minOut = 1;
        vm.prank(key);
        (uint256 got2,) = a.trade(p);
        assertGt(got2, 0);
        // and sells back into ETH through the pool
        vm.warp(vm.getBlockTimestamp() + 10);
        uint256 bal = IERC20(token).balanceOf(address(a));
        p = _p(token, address(0), bal, Venue.V4, address(0), abi.encode(k));
        p.minOut = 1;
        uint256 ethBefore = address(a).balance;
        vm.prank(key);
        (uint256 eth,) = a.trade(p);
        assertGt(eth, 0);
        assertEq(address(a).balance, ethBefore + eth);
        assertEq(IERC20(token).balanceOf(address(a)), 0);
    }

    function test_overLimitQueuedThenApproved() public {
        HelmAccount a = _account(owner, 1, 1 ether); // Normal: 250 per trade
        _agent(a, owner, key);
        TradeParams memory p = _p(address(0), RH.USDG, 0.5 ether, Venue.V3, RH.WETH_USDG_V3_100, "");
        uint256 q = _dry(a, key, p);
        p.minOut = (q * 998) / 1000;
        vm.prank(key);
        (uint256 out, uint256 id) = a.trade(p);
        assertEq(out, 0);
        assertEq(id, 1);
        vm.prank(owner);
        uint256 got = a.approveQueued(1, (q * 998) / 1000);
        assertEq(got, q);
    }

    function test_fakeStocksRefused() public {
        HelmAccount a = _account(owner, 2, 1 ether);
        _agent(a, owner, key);
        MockToken fake = new MockToken("Tesla", "TSLA", 18);
        vm.prank(owner);
        vm.expectRevert(HelmAccount.FakeToken.selector);
        a.setToken(address(fake), true);
        // a Pons launch copying a stock's symbol is refused even though Pons tokens are allowed
        (address token, address curve) = _launch("NVDA", _fresh("copier"));
        TradeParams memory p = _p(address(0), token, 0.01 ether, Venue.CURVE, curve, "");
        p.minOut = 1;
        vm.prank(key);
        vm.expectRevert(HelmAccount.FakeToken.selector);
        a.trade(p);
    }

    function test_autoFreezeAndEmergencyWithdraw() public {
        Rules memory r = sys.factory.preset(1);
        r.fastTrades = 1;
        r.minGapSeconds = 0;
        vm.deal(owner, 2 ether);
        vm.prank(owner);
        HelmAccount a = HelmAccount(payable(sys.factory.createAccount{value: 1 ether}(bytes32("f"), r, address(0), address(0), 0)));
        _agent(a, owner, key);
        TradeParams memory p = _p(address(0), RH.USDG, 0.01 ether, Venue.V3, RH.WETH_USDG_V3_100, "");
        p.minOut = (_dry(a, key, p) * 998) / 1000;
        vm.prank(key);
        a.trade(p);
        assertFalse(a.frozen());
        vm.prank(key);
        a.trade(p);
        assertTrue(a.frozen());
        assertEq(a.frozenReason(), 4);
        vm.prank(key);
        vm.expectRevert(HelmAccount.IsFrozen.selector);
        a.trade(p);
        uint256 ethBefore = owner.balance;
        address[] memory list = new address[](2);
        list[0] = RH.USDG;
        list[1] = RH.WETH;
        vm.prank(owner);
        a.emergencyWithdraw(list);
        assertEq(address(a).balance, 0);
        assertEq(IERC20(RH.USDG).balanceOf(address(a)), 0);
        assertGt(owner.balance, ethBefore);
        assertGt(IERC20(RH.USDG).balanceOf(owner), 0);
    }
}
