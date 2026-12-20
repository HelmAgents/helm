// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {HelmAccount} from "../../src/HelmAccount.sol";
import {HelmFactory} from "../../src/HelmFactory.sol";
import {HelmRegistry} from "../../src/HelmRegistry.sol";
import {HelmRouter} from "../../src/HelmRouter.sol";
import {HelmPresets} from "../../src/HelmPresets.sol";
import {Rules, AgentConfig, TradeParams, Route, Venue} from "../../src/HelmTypes.sol";
import {IHelmRegistry} from "../../src/interfaces/IHelmRegistry.sol";
import {IHelmRouter, IPonsFactory} from "../../src/interfaces/IVenues.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {MockToken, MockWETH, MockFeed, MockV2Factory, MockV2Pair, MockPons, HoneyToken} from "../mocks/Mocks.sol";

/// @notice Everything a unit test needs, on mocks: WETH, USDG (6 decimals), NVDA (a stock), their feeds, Uniswap v2
///         style pairs with liquidity, the registry, the router, the account implementation and the factory.
abstract contract Env is Test {
    uint256 constant T0 = 1797422400; // Wednesday 16 December 2026, 12:00 UTC

    MockWETH weth;
    MockToken usdg;
    MockToken nvda;
    MockToken meme;
    MockFeed ethFeed;
    MockFeed usdgFeed;
    MockFeed nvdaFeed;
    MockV2Factory v2;
    MockPons pons;
    HelmRegistry registry;
    HelmRouter router;
    HelmAccount impl;
    HelmFactory factory;

    address ethUsdg;
    address nvdaUsdg;
    address memeEth;

    address owner = makeAddr("owner");
    address agentKey = makeAddr("agent");
    address stranger = makeAddr("stranger");
    address guardianKey = makeAddr("guardian");

    function setUp() public virtual {
        vm.warp(T0);
        weth = new MockWETH();
        usdg = new MockToken("Global Dollar", "USDG", 6);
        nvda = new MockToken("NVIDIA", "NVDA", 18);
        meme = new MockToken("Meme", "MEME", 18);
        ethFeed = new MockFeed(3000e8);
        usdgFeed = new MockFeed(1e8);
        nvdaFeed = new MockFeed(180e8);
        v2 = new MockV2Factory();
        pons = new MockPons();

        HelmRegistry.Known[] memory k = new HelmRegistry.Known[](3);
        k[0] = HelmRegistry.Known(address(weth), 1, 18, address(ethFeed), address(0), 1 days, "WETH");
        k[1] = HelmRegistry.Known(address(usdg), 1, 6, address(usdgFeed), address(0), 1 days, "USDG");
        k[2] = HelmRegistry.Known(address(nvda), 2, 18, address(nvdaFeed), address(0), 4 days, "NVDA");
        registry = new HelmRegistry(address(weth), address(usdg), IPonsFactory(address(pons)), k);
        router = new HelmRouter(
            address(weth), address(v2), address(0xbeef), IPoolManager(address(0xbeef)), IPonsFactory(address(pons)),
            new address[](0), new address[](0), new uint8[](0)
        );
        impl = new HelmAccount(IHelmRegistry(address(registry)), IHelmRouter(address(router)));
        factory = new HelmFactory(address(impl));

        // pools at the feed prices: 1 ETH = 3,000 USDG, 1 NVDA = 180 USDG, 1 MEME = 0.001 ETH
        ethUsdg = _pair(address(weth), 1_000 ether, address(usdg), 3_000_000e6);
        nvdaUsdg = _pair(address(nvda), 10_000 ether, address(usdg), 1_800_000e6);
        memeEth = _pair(address(meme), 1_000_000 ether, address(weth), 1_000 ether);
        pons.launched(address(meme), address(0));
    }

    function _pair(address a, uint256 amtA, address b, uint256 amtB) internal returns (address p) {
        p = v2.createPair(a, b);
        _mint(a, p, amtA);
        _mint(b, p, amtB);
        MockV2Pair(p).sync();
    }

    function _mint(address token, address to, uint256 amount) internal {
        if (token == address(weth)) {
            vm.deal(address(this), amount);
            weth.deposit{value: amount}();
            weth.transfer(to, amount);
        } else {
            MockToken(token).mint(to, amount);
        }
    }

    function _rules(uint8 preset) internal pure returns (Rules memory) {
        return HelmPresets.get(preset);
    }

    /// @dev An account for `owner` with a preset, holding 10 ETH and 5,000 USDG, and the test agent on it.
    function _account(uint8 preset) internal returns (HelmAccount a) {
        vm.deal(owner, 100 ether);
        vm.prank(owner);
        a = HelmAccount(payable(factory.createWithPreset{value: 10 ether}(preset, bytes32(0), address(0), address(0), 0)));
        _mint(address(usdg), address(a), 5_000e6);
        vm.prank(owner);
        a.addAgent(agentKey, _agentCfg(), new address[](0));
    }

    function _agentCfg() internal pure returns (AgentConfig memory) {
        return AgentConfig({perTradeUsd: 10_000e6, perDayUsd: 50_000e6, perWeekUsd: 100_000e6, expiresAt: 0, allTokens: true, label: "Claude"});
    }

    function _v2(address pair) internal pure returns (Route memory) {
        return Route({venue: Venue.V2, pool: pair, data: ""});
    }

    function _trade(address tin, address tout, uint256 amountIn, uint256 minOut, address pair)
        internal
        view
        returns (TradeParams memory)
    {
        return TradeParams({tokenIn: tin, tokenOut: tout, amountIn: amountIn, minOut: minOut, route: _v2(pair), reason: keccak256("test"), deadline: vm.getBlockTimestamp() + 60});
    }

    /// @dev NVDA for `usd` USDG at the feed price, less half a percent: inside every preset's slippage cap.
    function _nvdaFor(uint256 usd) internal pure returns (uint256) {
        return (usd * 1e12 * 995) / (180 * 1000);
    }

    /// @dev What a v2 pair pays for `amountIn` right now.
    function _quote(address pair, address tin, uint256 amountIn) internal view returns (uint256) {
        (uint112 r0, uint112 r1,) = MockV2Pair(pair).getReserves();
        (uint256 rIn, uint256 rOut) = MockV2Pair(pair).token0() == tin ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
        uint256 w = amountIn * 997;
        return (w * rOut) / (rIn * 1000 + w);
    }
}
