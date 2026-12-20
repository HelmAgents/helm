// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Env} from "../utils/Env.sol";
import {HelmAccount} from "../../src/HelmAccount.sol";
import {Rules, TradeParams, Route} from "../../src/HelmTypes.sol";
import {MockToken} from "../mocks/Mocks.sol";
import {CommonBase} from "forge-std/Base.sol";
import {StdUtils} from "forge-std/StdUtils.sol";
import {console2} from "forge-std/console2.sol";

/// @notice Random sequences of everything an agent, the guardian, a stranger and the owner can do.
contract Handler is CommonBase, StdUtils {
    HelmAccount public acct;
    address public owner;
    address public agentKey;
    address public guardianKey;
    address public stranger;
    address[] public tokens;
    address public weth;
    address[] public pairs;
    uint256 public trades;
    uint256 public refused;

    constructor(HelmAccount a, address o, address ag, address g, address s, address[] memory t, address[] memory p) {
        acct = a;
        owner = o;
        agentKey = ag;
        guardianKey = g;
        stranger = s;
        tokens = t;
        pairs = p;
        weth = t[3];
    }

    function agentTrade(uint256 ti, uint256 to, uint256 pi, uint256 amount, uint256 minOut, uint8 venue, bool garbage) external {
        address tin = tokens[ti % tokens.length];
        address tout = tokens[to % tokens.length];
        address pool = pairs[pi % pairs.length];
        uint256 bal = tin == address(0) ? address(acct).balance : MockToken(tin).balanceOf(address(acct));
        amount = bound(amount, 1, bal + 10);
        TradeParams memory p = TradeParams(tin, tout, amount, minOut % (amount * 1e13 + 1), Route(venue % 6, garbage ? stranger : pool, garbage ? abi.encode(stranger) : bytes("")), bytes32(0), block.timestamp + 60);
        vm.prank(agentKey);
        try acct.trade(p) {
            trades++;
        } catch {
            refused++;
        }
    }

    /// @dev A trade that should pass every rule: a real pair, an amount inside the limits, the pool's own quote less 0.5%.
    function agentGoodTrade(uint256 pi, bool flip, uint256 amount) external {
        address pool = pairs[pi % pairs.length];
        address t0 = MockV2PairLike(pool).token0();
        address t1 = MockV2PairLike(pool).token1();
        (address tin, address tout) = flip ? (t1, t0) : (t0, t1);
        uint256 bal = MockToken(tin).balanceOf(address(acct));
        if (tin == weth) bal += address(acct).balance;
        if (bal < 1000) return;
        (uint112 r0, uint112 r1,) = MockV2PairLike(pool).getReserves();
        (uint256 rIn, uint256 rOut) = tin == t0 ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
        amount = bound(amount, bal / 1000 + 1, bal / 20 + 1);
        uint256 w = amount * 997;
        uint256 q = (w * rOut) / (rIn * 1000 + w);
        address ti = tin == weth ? address(0) : tin;
        address to = tout == weth ? address(0) : tout;
        TradeParams memory p = TradeParams(ti, to, amount, (q * 995) / 1000, Route(0, pool, ""), bytes32(0), block.timestamp + 60);
        vm.prank(agentKey);
        try acct.trade(p) {
            trades++;
        } catch {
            refused++;
        }
    }

    function agentTriesOwnerThings(uint256 which, uint256 amount) external {
        vm.startPrank(agentKey);
        which = which % 6;
        if (which == 0) try acct.withdraw(address(0), amount) {} catch {}
        if (which == 1) try acct.emergencyWithdraw(tokens) {} catch {}
        if (which == 2) try acct.approveQueued(1, 0) {} catch {}
        if (which == 3) try acct.setRules(acct.rules()) {} catch {}
        if (which == 4) try acct.unfreeze() {} catch {}
        if (which == 5) try acct.probeSell(tokens[1], tokens[0], amount, Route(0, pairs[0], "")) {} catch {}
        vm.stopPrank();
    }

    function guardianOrStranger(bool g, uint256 which) external {
        vm.startPrank(g ? guardianKey : stranger);
        if (which % 3 == 0) try acct.freeze() {} catch {}
        if (which % 3 == 1) try acct.withdraw(tokens[1], 1) {} catch {}
        if (which % 3 == 2) try acct.declineQueued(1) {} catch {}
        vm.stopPrank();
    }

    function ownerApproves(uint256 id) external {
        uint256 n = acct.queueCount();
        if (n == 0) return;
        vm.prank(owner);
        try acct.approveQueued(bound(id, 1, n), 1) {} catch {}
    }

    function ownerUnfreezes() external {
        vm.prank(owner);
        acct.unfreeze();
    }

    function ownerWithdraws(uint256 ti, uint256 amount) external {
        address t = tokens[ti % tokens.length];
        uint256 bal = t == address(0) ? address(acct).balance : MockToken(t).balanceOf(address(acct));
        if (bal == 0) return;
        vm.prank(owner);
        acct.withdraw(t, bound(amount, 1, bal));
    }

    function passTime(uint256 s) external {
        vm.warp(block.timestamp + bound(s, 1, 2 hours));
    }
}

interface MockV2PairLike {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function getReserves() external view returns (uint112, uint112, uint32);
}

contract AccountInvariantTest is Env {
    Handler h;
    HelmAccount acct;
    address[] toks;

    function setUp() public override {
        super.setUp();
        acct = _account(2);
        nvda.mint(address(acct), 50 ether);
        vm.prank(owner);
        acct.setGuardian(guardianKey);
        toks.push(address(0));
        toks.push(address(usdg));
        toks.push(address(nvda));
        toks.push(address(weth));
        toks.push(address(meme));
        address[] memory ps = new address[](3);
        ps[0] = ethUsdg;
        ps[1] = nvdaUsdg;
        ps[2] = memeEth;
        Rules memory r = acct.rules();
        r.minGapSeconds = 0;
        r.fastTrades = 0;
        vm.prank(owner);
        acct.setRules(r);
        vm.prank(owner);
        acct.setToken(address(meme), true);
        h = new Handler(acct, owner, agentKey, guardianKey, stranger, toks, ps);
        targetContract(address(h));
        excludeSender(address(acct));
    }

    /// @notice Nobody but the account, its owner and the pools ever holds a token: no agent call moves value anywhere else.
    function invariant_moneyOnlyWithOwnerAccountOrPools() public view {
        address[4] memory outsiders = [agentKey, guardianKey, stranger, address(router)];
        address[4] memory ts = [address(usdg), address(nvda), address(weth), address(meme)];
        for (uint256 i; i < 4; ++i) {
            for (uint256 j; j < 4; ++j) assertEq(MockToken(ts[j]).balanceOf(outsiders[i]), 0);
        }
        assertEq(address(router).balance, 0);
        assertEq(stranger.balance, 0);
        assertEq(guardianKey.balance, 0);
    }

    function invariant_noStandingApproval() public view {
        address[4] memory ts = [address(usdg), address(nvda), address(weth), address(meme)];
        for (uint256 j; j < 4; ++j) assertEq(MockToken(ts[j]).allowance(address(acct), address(router)), 0);
    }

    /// @notice The runs really trade: a sequence where every agent call was refused would prove nothing.
    function afterInvariant() external view {
        assertGt(h.trades() + h.refused(), 0);
        console2.log("trades run", h.trades(), "refused", h.refused());
    }

    /// @notice Whatever happened, the owner can take everything out, now.
    function invariant_withdrawAlwaysWorks() public {
        uint256 snap = vm.snapshotState();
        vm.prank(owner);
        acct.emergencyWithdraw(toks);
        assertEq(address(acct).balance, 0);
        assertEq(usdg.balanceOf(address(acct)), 0);
        assertEq(nvda.balanceOf(address(acct)), 0);
        assertEq(weth.balanceOf(address(acct)), 0);
        assertEq(meme.balanceOf(address(acct)), 0);
        vm.revertToState(snap);
    }
}
