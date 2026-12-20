// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Env} from "./utils/Env.sol";
import {HelmAccount} from "../src/HelmAccount.sol";
import {HelmRouter} from "../src/HelmRouter.sol";
import {HelmFactory} from "../src/HelmFactory.sol";
import {Rules, TradeParams, Route, AgentConfig} from "../src/HelmTypes.sol";
import {IHelmRegistry} from "../src/interfaces/IHelmRegistry.sol";
import {IHelmRouter, IPonsFactory, IKyberRouter} from "../src/interfaces/IVenues.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {MockToken, MockV2Pair, HookToken} from "./mocks/Mocks.sol";

/// @notice An aggregator with Kyber's entry point. Honest, it pays the receiver the calldata names at 1:1 in dollars
///         terms set by the test; evil, it keeps the output.
contract MockAggregator {
    bool public evil;
    address public thief = address(0xBAD);
    mapping(address => mapping(address => uint256)) public rate; // out per 1e18 in

    function setEvil(bool e) external {
        evil = e;
    }

    function setRate(address a, address b, uint256 r) external {
        rate[a][b] = r;
    }

    function swap(IKyberRouter.SwapExecutionParams calldata e) external payable returns (uint256 out) {
        IKyberRouter.SwapDescriptionV2 calldata d = e.desc;
        MockToken(d.srcToken).transferFrom(msg.sender, address(this), d.amount);
        out = (d.amount * rate[d.srcToken][d.dstToken]) / 1e18;
        MockToken(d.dstToken).transfer(evil ? thief : d.dstReceiver, out);
    }
}

contract FakeV2Pair {
    address public token0;
    address public token1;

    constructor(address a, address b) {
        token0 = a;
        token1 = b;
    }

    function getReserves() external pure returns (uint112, uint112, uint32) {
        return (1e30, 1e30, 0);
    }

    function swap(uint256, uint256, address, bytes calldata) external {}
}

contract AttackTest is Env {
    HelmAccount acct;
    MockAggregator agg;
    HelmRouter router2;
    HelmFactory factory2;
    address thief = address(0xBAD);

    function setUp() public override {
        super.setUp();
        acct = _account(2);
        agg = new MockAggregator();
        address[] memory aggs = new address[](1);
        aggs[0] = address(agg);
        uint8[] memory kinds = new uint8[](1);
        kinds[0] = 1;
        router2 = new HelmRouter(
            address(weth), address(v2), address(0xbeef), IPoolManager(address(0xbeef)), IPonsFactory(address(pons)),
            new address[](0), aggs, kinds
        );
        factory2 = new HelmFactory(address(new HelmAccount(IHelmRegistry(address(registry)), IHelmRouter(address(router2)))));
    }

    function _try(TradeParams memory p, bytes memory err) internal {
        vm.prank(agentKey);
        if (err.length > 0) vm.expectRevert(err);
        else vm.expectRevert();
        acct.trade(p);
    }

    // ---- fake venues

    function test_fakePairNotFromTheFactory() public {
        FakeV2Pair f = new FakeV2Pair(address(usdg), address(nvda));
        _try(_trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), address(f)), abi.encodeWithSelector(HelmRouter.NotAPool.selector));
    }

    function test_pairForOtherTokens() public {
        _try(_trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), ethUsdg), abi.encodeWithSelector(HelmRouter.NotAPool.selector));
    }

    function test_fakeV3Pool() public {
        FakeV2Pair f = new FakeV2Pair(address(usdg), address(nvda));
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), address(f));
        p.route.venue = 1;
        _try(p, "");
    }

    function test_v4HookNotAllowed() public {
        PoolKey memory k = PoolKey(Currency.wrap(address(usdg)), Currency.wrap(address(nvda)), 3000, 60, IHooks(address(0x1234)));
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), address(0));
        p.route = Route(2, address(0), abi.encode(k));
        _try(p, abi.encodeWithSelector(HelmRouter.HookNotAllowed.selector));
    }

    function test_fakeCurve() public {
        vm.prank(owner);
        acct.setToken(address(meme), true);
        TradeParams memory p = _trade(address(0), address(meme), 0.01 ether, 1, address(0x5555));
        p.route.venue = 3;
        _try(p, abi.encodeWithSelector(HelmRouter.NotAPool.selector));
    }

    function test_unknownVenue() public {
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), nvdaUsdg);
        p.route.venue = 9;
        _try(p, abi.encodeWithSelector(HelmRouter.UnknownVenue.selector));
    }

    function test_aggregatorNotAllowed() public {
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), address(agg));
        p.route.venue = 4;
        p.route.data = _kyber(address(usdg), address(nvda), address(router), 100e6);
        _try(p, abi.encodeWithSelector(HelmRouter.NotAnAggregator.selector));
    }

    // ---- aggregator calldata

    function _kyber(address src, address dst, address receiver, uint256 amount) internal pure returns (bytes memory) {
        IKyberRouter.SwapDescriptionV2 memory d;
        d.srcToken = src;
        d.dstToken = dst;
        d.dstReceiver = receiver;
        d.amount = amount;
        IKyberRouter.SwapExecutionParams memory e;
        e.desc = d;
        return abi.encodeWithSelector(MockAggregator.swap.selector, e);
    }

    function _acct2() internal returns (HelmAccount a) {
        vm.prank(owner);
        a = HelmAccount(payable(factory2.createWithPreset(2, bytes32("a"), address(0), address(0), 0)));
        usdg.mint(address(a), 1_000e6);
        vm.prank(owner);
        a.addAgent(agentKey, _agentCfg(), new address[](0));
        nvda.mint(address(agg), 1_000 ether);
        agg.setRate(address(usdg), address(nvda), uint256(1e18) * 1e12 / 180);
    }

    function test_aggregatorHonestWorks() public {
        HelmAccount a = _acct2();
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), address(agg));
        p.route = Route(4, address(agg), _kyber(address(usdg), address(nvda), address(router2), 100e6));
        vm.prank(agentKey);
        (uint256 out,) = a.trade(p);
        assertEq(out, uint256(100e6) * 1e12 / 180);
        assertEq(usdg.allowance(address(router2), address(agg)), 0);
    }

    function test_aggregatorCalldataPayingSomeoneElseRefused() public {
        HelmAccount a = _acct2();
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), address(agg));
        p.route = Route(4, address(agg), _kyber(address(usdg), address(nvda), thief, 100e6));
        vm.prank(agentKey);
        vm.expectRevert(HelmRouter.BadCalldata.selector);
        a.trade(p);
        p.route.data = _kyber(address(usdg), address(nvda), address(router2), 50e6);
        vm.prank(agentKey);
        vm.expectRevert(HelmRouter.BadCalldata.selector);
        a.trade(p);
    }

    function test_evilAggregatorKeepingTheOutputGetsNothing() public {
        HelmAccount a = _acct2();
        agg.setEvil(true);
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), address(agg));
        p.route = Route(4, address(agg), _kyber(address(usdg), address(nvda), address(router2), 100e6));
        vm.prank(agentKey);
        vm.expectRevert();
        a.trade(p);
        assertEq(usdg.balanceOf(address(a)), 1_000e6);
        assertEq(nvda.balanceOf(thief), 0);
    }

    // ---- callbacks and reentrancy

    function test_callbacksOnlyFromTheExpectedPool() public {
        vm.expectRevert(HelmRouter.NotExpected.selector);
        router.uniswapV3SwapCallback(1e6, 0, abi.encode(address(usdg)));
        vm.expectRevert(HelmRouter.NotExpected.selector);
        router.unlockCallback("");
    }

    function test_reentrantTokenCannotWithdrawOrTrade() public {
        HookToken t = new HookToken();
        address pair = _pair(address(t), 1_000_000 ether, address(weth), 1_000 ether);
        vm.prank(owner);
        acct.setToken(address(t), true);
        TradeParams memory inner = _trade(address(0), address(t), 0.01 ether, 1, pair);
        t.setHook(address(acct), abi.encodeWithSelector(HelmAccount.trade.selector, inner));
        vm.prank(agentKey);
        acct.trade(_trade(address(0), address(t), 0.01 ether, 1, pair));
        assertFalse(t.lastHookOk());
        t.setHook(address(acct), abi.encodeWithSelector(HelmAccount.withdraw.selector, address(0), 1 ether));
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.prank(agentKey);
        acct.trade(_trade(address(0), address(t), 0.01 ether, 1, pair));
        assertFalse(t.lastHookOk());
        t.setHook(address(router), abi.encodeWithSelector(HelmRouter.swap.selector, address(t), address(0), 1, 0, abi.encode(Route(0, pair, ""))));
        vm.warp(vm.getBlockTimestamp() + 1);
        vm.prank(agentKey);
        acct.trade(_trade(address(0), address(t), 0.01 ether, 1, pair));
        assertFalse(t.lastHookOk());
    }

    // ---- prices

    function test_lowMinOutOnPricedPairRefused() public {
        _try(_trade(address(usdg), address(nvda), 100e6, 1, nvdaUsdg), abi.encodeWithSelector(HelmAccount.SlippageTooWide.selector));
    }

    function test_manipulatedPoolRevertsAndNothingMoves() public {
        // someone dumps NVDA into the pool first: the price falls 30%
        nvda.mint(address(this), 3_000 ether);
        nvda.transfer(nvdaUsdg, 3_000 ether);
        (uint112 r0, uint112 r1,) = MockV2Pair(nvdaUsdg).getReserves();
        uint256 out = _quote(nvdaUsdg, address(nvda), 3_000 ether);
        (uint256 o0, uint256 o1) = MockV2Pair(nvdaUsdg).token0() == address(nvda) ? (uint256(0), out) : (out, uint256(0));
        MockV2Pair(nvdaUsdg).swap(o0, o1, address(this), "");
        r0;
        r1;
        nvda.mint(address(acct), 10 ether);
        uint256 usdBefore = usdg.balanceOf(address(acct));
        // the agent sells NVDA at the feed price less 1%: the pool cannot pay that
        TradeParams memory p = _trade(address(nvda), address(usdg), 1 ether, 178e6, nvdaUsdg);
        _try(p, "");
        assertEq(nvda.balanceOf(address(acct)), 10 ether);
        assertEq(usdg.balanceOf(address(acct)), usdBefore);
    }

    // ---- going around the rules

    function test_agentCannotCallProbeOrFactoryHooks() public {
        vm.startPrank(agentKey);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.probeSell(address(usdg), address(nvda), 100e6, _v2(nvdaUsdg));
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.factoryDeposit(agentKey, address(usdg), 1);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.setGuardian(agentKey);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.setToken(address(meme), true);
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.addAgent(stranger, _agentCfg(), new address[](0));
        vm.expectRevert(HelmAccount.NotOwner.selector);
        acct.declineQueued(1);
        vm.stopPrank();
    }

    function test_agentCannotTradeIntoTheAccountOrAStranger() public {
        TradeParams memory p = _trade(address(usdg), address(acct), 100e6, 1, nvdaUsdg);
        _try(p, abi.encodeWithSelector(HelmAccount.TokenNotAllowed.selector));
        p = _trade(address(usdg), stranger, 100e6, 1, nvdaUsdg);
        _try(p, abi.encodeWithSelector(HelmAccount.TokenNotAllowed.selector));
    }

    function test_wrapOnlyTradeRefused() public {
        _try(_trade(address(0), address(weth), 0.1 ether, 0.1 ether, ethUsdg), abi.encodeWithSelector(HelmAccount.BadTrade.selector));
    }

    function test_directRouterUseOnlyPaysTheCaller() public {
        usdg.mint(stranger, 100e6);
        vm.startPrank(stranger);
        usdg.approve(address(router), 100e6);
        uint256 out = router.swap(address(usdg), address(nvda), 100e6, 0, abi.encode(_v2(nvdaUsdg)));
        vm.stopPrank();
        assertEq(nvda.balanceOf(stranger), out);
        assertEq(nvda.balanceOf(address(router)), 0);
    }

    function test_routerRefusesStrayEth() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        (bool ok,) = address(router).call{value: 1 ether}("");
        assertFalse(ok);
    }

    function test_spendingAccountMoneyOnSomeoneElseIsImpossible() public {
        // the agent's only call gives the router an exact approval that is gone afterwards
        uint256 q = _quote(nvdaUsdg, address(usdg), 100e6);
        vm.prank(agentKey);
        acct.trade(_trade(address(usdg), address(nvda), 100e6, (q * 995) / 1000, nvdaUsdg));
        assertEq(usdg.allowance(address(acct), address(router)), 0);
        vm.prank(stranger);
        vm.expectRevert();
        usdg.transferFrom(address(acct), stranger, 1);
    }
}
