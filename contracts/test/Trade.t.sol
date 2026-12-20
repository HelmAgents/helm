// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Env} from "./utils/Env.sol";
import {HelmAccount} from "../src/HelmAccount.sol";
import {HelmRouter} from "../src/HelmRouter.sol";
import {Rules, TradeParams} from "../src/HelmTypes.sol";
import {MockToken, HoneyToken, TaxToken, StrictApproveToken, MockFeed} from "./mocks/Mocks.sol";

contract TradeTest is Env {
    HelmAccount acct;

    function setUp() public override {
        super.setUp();
        acct = _account(1);
    }

    function _do(TradeParams memory p) internal returns (uint256 out, uint256 id) {
        vm.prank(agentKey);
        (out, id) = acct.trade(p);
    }

    function test_usdgToStock() public {
        uint256 q = _quote(nvdaUsdg, address(usdg), 200e6);
        (uint256 out,) = _do(_trade(address(usdg), address(nvda), 200e6, (q * 995) / 1000, nvdaUsdg));
        assertEq(out, q);
        assertEq(nvda.balanceOf(address(acct)), q);
        assertEq(usdg.balanceOf(address(acct)), 4_800e6);
        assertEq(usdg.allowance(address(acct), address(router)), 0);
        assertEq(usdg.balanceOf(address(router)), 0);
        assertEq(nvda.balanceOf(address(router)), 0);
        assertEq(acct.daySpent(), 200e6);
        assertEq(acct.agent(agentKey).daySpent, 200e6);
        assertTrue(acct.isHeld(address(nvda)));
    }

    function test_nativeEthInAndOut() public {
        uint256 q = _quote(ethUsdg, address(weth), 0.05 ether);
        (uint256 out,) = _do(_trade(address(0), address(usdg), 0.05 ether, (q * 995) / 1000, ethUsdg));
        assertEq(out, q);
        assertEq(address(acct).balance, 9.95 ether);
        vm.warp(vm.getBlockTimestamp() + 61);
        uint256 q2 = _quote(ethUsdg, address(usdg), 100e6);
        uint256 b = address(acct).balance;
        (uint256 out2,) = _do(_trade(address(usdg), address(0), 100e6, (q2 * 995) / 1000, ethUsdg));
        assertEq(out2, q2);
        assertEq(address(acct).balance, b + q2);
        assertEq(address(router).balance, 0);
        assertEq(weth.balanceOf(address(router)), 0);
    }

    function test_ethInUnwrapsWethWhenNativeIsShort() public {
        vm.prank(owner);
        acct.withdraw(address(0), 10 ether);
        _mint(address(weth), address(acct), 1 ether);
        uint256 q = _quote(ethUsdg, address(weth), 0.05 ether);
        (uint256 out,) = _do(_trade(address(0), address(usdg), 0.05 ether, (q * 995) / 1000, ethUsdg));
        assertEq(out, q);
        assertEq(acct.ethBalance(), 0.95 ether);
    }

    function test_minOutEnforced() public {
        uint256 q = _quote(nvdaUsdg, address(usdg), 200e6);
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(HelmRouter.TooLittleOut.selector, q, q + 1));
        acct.trade(_trade(address(usdg), address(nvda), 200e6, q + 1, nvdaUsdg));
    }

    function test_refusals() public {
        TradeParams memory p = _trade(address(usdg), address(nvda), 200e6, _nvdaFor(200e6), nvdaUsdg);
        vm.prank(stranger);
        vm.expectRevert(HelmAccount.NotAgent.selector);
        acct.trade(p);

        p.deadline = vm.getBlockTimestamp() - 1;
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.Expired.selector);
        acct.trade(p);

        p = _trade(address(usdg), address(usdg), 200e6, 1, nvdaUsdg);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.BadTrade.selector);
        acct.trade(p);

        p = _trade(address(usdg), address(meme), 10e6, 1, memeEth);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.TokenNotAllowed.selector);
        acct.trade(p);
    }

    function test_slippageCapAgainstFairPrice() public {
        // fair: 200 USDG = 1.1111 NVDA; Normal allows 1%
        TradeParams memory p = _trade(address(usdg), address(nvda), 200e6, 1.09 ether, nvdaUsdg);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.SlippageTooWide.selector);
        acct.trade(p);
        p.minOut = 1.1 ether;
        (uint8 code,) = acct.check(agentKey, p);
        assertEq(code, 0);
    }

    function test_minGap() public {
        uint256 q = _quote(nvdaUsdg, address(usdg), 100e6);
        _do(_trade(address(usdg), address(nvda), 100e6, (q * 995) / 1000, nvdaUsdg));
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), nvdaUsdg);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.TooSoon.selector);
        acct.trade(p);
        vm.warp(vm.getBlockTimestamp() + 60);
        p.deadline = vm.getBlockTimestamp() + 60;
        _do(p);
    }

    function test_outsideHours() public {
        vm.warp(T0 + 11 hours); // 23:00
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, _nvdaFor(100e6), nvdaUsdg);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.OutsideHours.selector);
        acct.trade(p);
    }

    function test_unpricedBothSidesRefused() public {
        MockToken a = new MockToken("A", "AAA", 18);
        MockToken b = new MockToken("B", "BBB", 18);
        address pair = _pair(address(a), 1000 ether, address(b), 1000 ether);
        vm.startPrank(owner);
        acct.setToken(address(a), true);
        acct.setToken(address(b), true);
        vm.stopPrank();
        a.mint(address(acct), 10 ether);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.Unpriced.selector);
        acct.trade(_trade(address(a), address(b), 1 ether, 0.9 ether, pair));
    }

    function test_customTokenAndUnpricedNeedsMinOut() public {
        vm.prank(owner);
        acct.setToken(address(meme), true);
        TradeParams memory p = _trade(address(0), address(meme), 0.01 ether, 0, memeEth);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.SlippageTooWide.selector);
        acct.trade(p);
        p.minOut = 1;
        (uint256 out,) = _do(p);
        assertGt(out, 9 ether);
        assertEq(acct.costUsd(address(meme)), 30e6);
    }

    function test_ponsTokensFollowTheRule() public {
        TradeParams memory p = _trade(address(0), address(meme), 0.01 ether, 1, memeEth);
        (uint8 code,) = acct.check(agentKey, p);
        assertEq(code, acct.R_TOKEN());
        Rules memory r = acct.rules();
        r.allowPons = true;
        vm.prank(owner);
        acct.setRules(r);
        (code,) = acct.check(agentKey, p);
        assertEq(code, 0);
        _do(p);
    }

    function test_sellCheckRefusesHoneypot() public {
        vm.prank(address(this));
        HoneyToken h = new HoneyToken();
        address pair = v2.createPair(address(h), address(weth));
        h.setPool(pair);
        h.mint(pair, 1_000_000 ether);
        _mint(address(weth), pair, 1_000 ether);
        (bool ok,) = pair.call(abi.encodeWithSignature("sync()"));
        assertTrue(ok);
        vm.prank(owner);
        acct.setToken(address(h), true);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.SellCheckFailed.selector);
        acct.trade(_trade(address(0), address(h), 0.01 ether, 1, pair));
    }

    function test_sellCheckRefusesHeavySellTax() public {
        TaxToken t = new TaxToken();
        address pair = v2.createPair(address(t), address(weth));
        t.setPool(pair);
        t.mint(pair, 1_000_000 ether);
        _mint(address(weth), pair, 1_000 ether);
        (bool ok,) = pair.call(abi.encodeWithSignature("sync()"));
        assertTrue(ok);
        vm.prank(owner);
        acct.setToken(address(t), true);
        vm.prank(agentKey);
        vm.expectRevert(HelmAccount.SellCheckFailed.selector);
        acct.trade(_trade(address(0), address(t), 0.01 ether, 1, pair));
    }

    function test_strictApproveTokenWorks() public {
        StrictApproveToken s = new StrictApproveToken();
        address pair = _pair(address(s), 1_000_000e6, address(weth), 1_000 ether);
        vm.prank(owner);
        acct.setToken(address(s), true);
        s.mint(address(acct), 100e6);
        _do(_trade(address(s), address(0), 10e6, 1, pair));
        vm.warp(vm.getBlockTimestamp() + 61);
        TradeParams memory p = _trade(address(s), address(0), 10e6, 1, pair);
        p.deadline = vm.getBlockTimestamp() + 60;
        _do(p);
        assertEq(s.allowance(address(acct), address(router)), 0);
    }

    function test_fakeStockRefused() public {
        MockToken fake = new MockToken("NVIDIA", "NVDAx", 18);
        vm.prank(owner);
        vm.expectRevert(HelmAccount.FakeToken.selector);
        acct.setToken(address(fake), true);
        MockToken fake2 = new MockToken("x", "rh-nvda", 18);
        assertTrue(registry.isFake(address(fake2)));
        MockToken fake3 = new MockToken("x", "NVD A", 18);
        assertTrue(registry.isFake(address(fake3)));
        MockToken fakeEth = new MockToken("x", "ETH", 18);
        assertTrue(registry.isFake(address(fakeEth)));
        MockToken fine = new MockToken("x", "NAVY", 18);
        assertFalse(registry.isFake(address(fine)));
        assertFalse(registry.isFake(address(nvda)));
    }

    function test_listedTokenThatTurnsFakeIsRefusedAtTrade() public {
        Renamable r = new Renamable();
        vm.prank(owner);
        acct.setToken(address(r), true);
        r.rename("NVDA");
        TradeParams memory p = _trade(address(0), address(r), 0.01 ether, 1, memeEth);
        (uint8 code,) = acct.check(agentKey, p);
        assertEq(code, acct.R_FAKE());
    }

    function test_aggregatorCannotBuyUnknownToken() public {
        vm.prank(owner);
        acct.setToken(address(meme), true);
        TradeParams memory p = _trade(address(0), address(meme), 0.01 ether, 1, memeEth);
        p.route.venue = 4;
        (uint8 code,) = acct.check(agentKey, p);
        assertEq(code, acct.R_BAD_TRADE());
    }

    function test_staleFeedMakesTokenUnpriced() public {
        nvdaFeed.setAt(180e8, block.timestamp - 5 days);
        (,, bool ok) = registry.priceOf(address(nvda));
        assertFalse(ok);
        // the stock side unpriced, USDG priced: value from USDG, min out only needs to be above zero
        TradeParams memory p = _trade(address(usdg), address(nvda), 100e6, 1, nvdaUsdg);
        (uint8 code, uint256 usd) = acct.check(agentKey, p);
        assertEq(code, 0);
        assertEq(usd, 100e6);
    }

    function test_altFeedFresherWins() public {
        MockFeed main = new MockFeed(100e8);
        MockFeed alt = new MockFeed(101e8);
        vm.warp(vm.getBlockTimestamp() + 10);
        alt.set(102e8);
        MockToken s = new MockToken("S", "SSS", 18);
        HelmRegistryHarness h = new HelmRegistryHarness(address(weth), address(usdg), address(s), address(main), address(alt), ethFeed, usdgFeed);
        (uint256 p,, bool ok) = h.reg().priceOf(address(s));
        assertTrue(ok);
        assertEq(p, 102e8);
    }
}

contract Renamable {
    string public symbol = "OKAY";
    string public name = "Okay";
    uint8 public decimals = 18;

    function rename(string calldata s) external {
        symbol = s;
    }

    function balanceOf(address) external pure returns (uint256) {
        return 0;
    }
}

import {HelmRegistry} from "../src/HelmRegistry.sol";
import {IPonsFactory} from "../src/interfaces/IVenues.sol";

contract HelmRegistryHarness {
    HelmRegistry public reg;

    constructor(address weth, address usdg, address s, address main, address alt, MockFeed ef, MockFeed uf) {
        HelmRegistry.Known[] memory k = new HelmRegistry.Known[](3);
        k[0] = HelmRegistry.Known(weth, 1, 18, address(ef), address(0), 1 days, "WETH");
        k[1] = HelmRegistry.Known(usdg, 1, 6, address(uf), address(0), 1 days, "USDG");
        k[2] = HelmRegistry.Known(s, 2, 18, main, alt, 4 days, "SSS");
        reg = new HelmRegistry(weth, usdg, IPonsFactory(address(0)), k);
    }
}
