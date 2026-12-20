// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {RH} from "../../script/RH.sol";
import {HelmDeploy} from "../../script/Deploy.s.sol";
import {HelmAccount} from "../../src/HelmAccount.sol";
import {Rules, AgentConfig, TradeParams, Route} from "../../src/HelmTypes.sol";
import {ILaunchFactory} from "../../src/token/ILaunch.sol";

interface IQuoteCurve {
    function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) external payable returns (uint256);
    function readyToGraduate() external view returns (bool);
}

interface IGraduate {
    function createGraduatedPool(address token) external returns (uint256);
}

/// @notice Fork tests run on a copy of Robinhood Chain read through RPC_URL, meant to be the read-only proxy
///         (node scripts/readonly-proxy.mjs 8602, then RPC_URL=http://127.0.0.1:8602), which refuses anything but reads.
///         Without RPC_URL they skip. Every wallet here is a fresh address made up for the run; anvil's well-known
///         accounts are never used.
abstract contract ForkBase is Test {
    HelmDeploy.System sys;

    function _fork() internal returns (bool) {
        string memory rpc = vm.envOr("RPC_URL", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return false;
        }
        uint256 blk = vm.envOr("FORK_BLOCK", uint256(0));
        if (blk == 0) vm.createSelectFork(rpc);
        else vm.createSelectFork(rpc, blk);
        sys = HelmDeploy.deploy();
        return true;
    }

    function _fresh(string memory name) internal returns (address a) {
        a = makeAddr(string.concat(name, vm.toString(block.number)));
        vm.etch(a, "");
    }

    function _account(address owner, uint8 preset, uint256 eth) internal returns (HelmAccount a) {
        vm.deal(owner, eth + 1 ether);
        vm.prank(owner);
        a = HelmAccount(payable(sys.factory.createWithPreset{value: eth}(preset, bytes32(0), address(0), address(0), 0)));
    }

    function _agent(HelmAccount a, address owner, address key) internal {
        AgentConfig memory c = AgentConfig({perTradeUsd: 5_000e6, perDayUsd: 20_000e6, perWeekUsd: 50_000e6, expiresAt: 0, allTokens: true, label: "Claude"});
        vm.prank(owner);
        a.addAgent{value: 0.001 ether}(key, c, new address[](0));
    }

    /// @dev What the swap would return right now: the router run by a throwaway wallet on a throwaway copy of the state.
    function _dry(HelmAccount, address, TradeParams memory p) internal returns (uint256 out) {
        uint256 snap = vm.snapshotState();
        address w = makeAddr("dry-run");
        vm.etch(w, "");
        uint256 value;
        if (p.tokenIn == address(0)) {
            vm.deal(w, p.amountIn);
            value = p.amountIn;
        } else {
            deal(p.tokenIn, w, p.amountIn);
            vm.prank(w);
            (bool ok,) = p.tokenIn.call(abi.encodeWithSignature("approve(address,uint256)", address(sys.router), p.amountIn));
            require(ok, "approve");
        }
        vm.prank(w);
        out = sys.router.swap{value: value}(p.tokenIn, p.tokenOut, p.amountIn, 0, abi.encode(p.route));
        vm.revertToState(snap);
    }

    function _p(address tin, address tout, uint256 amount, uint8 venue, address pool, bytes memory data)
        internal
        view
        returns (TradeParams memory)
    {
        return TradeParams(tin, tout, amount, 0, Route(venue, pool, data), keccak256("fork"), block.timestamp + 300);
    }

    /// @dev A token launched on the real Pons factory by a fresh launcher wallet, with no fee recipient of ours.
    function _launch(string memory symbol, address launcher) internal returns (address token, address curve) {
        ILaunchFactory f = ILaunchFactory(RH.PONS_FACTORY);
        ILaunchFactory.TokenParams memory p;
        p.name = symbol;
        p.symbol = symbol;
        p.logo = "https://example.invalid/logo.png";
        p.description = "fork test token";
        p.creatorFeeRecipient = launcher;
        p.creatorTaxBps = 300;
        p.salt = keccak256(abi.encode(symbol, launcher));
        uint256 fee = f.launchFee();
        vm.deal(launcher, launcher.balance + fee + 1 ether);
        vm.prank(launcher);
        (token, curve) = f.launchToken{value: fee}(p, 0, address(0), new address[](0));
        vm.warp(vm.getBlockTimestamp() + 120); // past the launch snipe tax
    }

    function _graduate(address token, address curve) internal {
        address whale = _fresh("whale");
        vm.deal(whale, 30 ether);
        vm.prank(whale);
        IQuoteCurve(curve).buy{value: 20 ether}(20 ether, 0, whale);
        IGraduate(RH.PONS_FACTORY).createGraduatedPool(token);
    }
}
