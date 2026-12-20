// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ForkBase, IQuoteCurve, IGraduate} from "./ForkBase.sol";
import {RH} from "../../script/RH.sol";
import {TokenSetup} from "../../script/Token.s.sol";
import {HelmBurnPot} from "../../src/token/HelmBurnPot.sol";
import {HelmSplitter} from "../../src/token/HelmSplitter.sol";
import {ILaunchFactory, IBurnable} from "../../src/token/ILaunch.sol";

/// @notice $HELM's setup on the real Pons launchpad, the way the launch really goes: the setter deploys the pot and the
///         splitter, a DIFFERENT wallet launches the token with its fees paid to the splitter, the setter binds the pot,
///         trades pay the fee, the splitter divides it, the pot burns and the total supply falls, on the curve and
///         again in the pool after graduation. The shares are read from config/local.json when present.
contract TokenForkTest is ForkBase {
    function test_launchFromAnyWalletThenSplitAndBurn() public {
        if (!_fork()) return;
        (uint16 ownerBps, uint16 burnBps) = _shares();
        address setter = _fresh("setter");
        address payable payee = payable(_fresh("payee"));
        address launcher = _fresh("launcher");
        ILaunchFactory f = ILaunchFactory(RH.PONS_FACTORY);

        vm.startPrank(setter);
        (HelmBurnPot pot, HelmSplitter splitter) = TokenSetup.deploy(setter, payee, f, ownerBps, burnBps, setter, vm.getNonce(setter));
        vm.stopPrank();

        // the launch, from a wallet that is neither the setter nor the payee
        ILaunchFactory.TokenParams memory p;
        p.name = "Helm";
        p.symbol = "HELM";
        p.logo = "https://example.invalid/helm.png";
        p.description = "fork rehearsal";
        p.creatorFeeRecipient = address(splitter);
        p.creatorTaxBps = 300;
        p.salt = keccak256("helm-fork");
        vm.deal(launcher, 1 ether);
        vm.prank(launcher);
        (address token, address curve) = f.launchToken{value: f.launchFee()}(p, 0, address(0), new address[](0));
        vm.prank(setter);
        pot.setToken(token);
        assertEq(address(pot.token()), token);

        // trading on the curve pays the fee
        vm.warp(vm.getBlockTimestamp() + 120);
        address trader = _fresh("trader");
        vm.deal(trader, 5 ether);
        vm.prank(trader);
        IQuoteCurve(curve).buy{value: 3 ether}(3 ether, 0, trader);

        splitter.sweep();
        uint256 divided = splitter.totalDivided();
        assertGt(divided, 0);
        assertEq(payee.balance + address(pot).balance, divided);

        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        uint256 supply = IBurnable(token).totalSupply();
        (uint256 spent, uint256 burned) = pot.burn(0);
        assertGt(spent, 0);
        assertGt(burned, 0);
        assertEq(IBurnable(token).totalSupply(), supply - burned);

        // graduation, then a burn in the v4 pool
        _graduate(token, curve);
        vm.deal(address(pot), address(pot).balance + 0.01 ether);
        vm.warp(vm.getBlockTimestamp() + 31 minutes);
        uint256 supply2 = IBurnable(token).totalSupply();
        (uint256 spent2, uint256 burned2) = pot.burn(0);
        assertGt(spent2, 0);
        assertGt(burned2, 0);
        assertEq(IBurnable(token).totalSupply(), supply2 - burned2);
    }

    function _shares() internal view returns (uint16 o, uint16 b) {
        string memory path = "../config/local.json";
        if (!vm.exists(path)) return (5000, 5000);
        string memory j = vm.readFile(path);
        o = uint16(vm.parseJsonUint(j, ".shares.owner"));
        b = uint16(vm.parseJsonUint(j, ".shares.burn"));
    }
}
