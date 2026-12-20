// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {HelmBurnPot} from "../src/token/HelmBurnPot.sol";
import {HelmSplitter} from "../src/token/HelmSplitter.sol";
import {ILaunchFactory, ILaunchFeeEscrow} from "../src/token/ILaunch.sol";
import {TokenSetup} from "../script/Token.s.sol";
import {MockEscrow, MockCurve, MockLaunchFactory} from "./mocks/LaunchMocks.sol";
import {MockToken} from "./mocks/Mocks.sol";

/// @notice The splitter and the burn pot against a stand-in launch factory. The shares here are test numbers.
contract TokenTest is Test {
    MockEscrow escrow;
    MockLaunchFactory launch;
    HelmBurnPot pot;
    HelmSplitter splitter;
    MockToken token;
    MockCurve curve;
    address setter = makeAddr("setter");
    address launcher = makeAddr("some-launch-wallet");
    address payable payee = payable(makeAddr("payee"));
    uint16 constant P = 6500;
    uint16 constant B = 3500;

    function setUp() public {
        vm.warp(1_800_000_000);
        escrow = new MockEscrow();
        launch = new MockLaunchFactory(escrow);
        (pot, splitter) = TokenSetup.deploy(setter, payee, ILaunchFactory(address(launch)), P, B, address(this), vm.getNonce(address(this)));
        token = new MockToken("Helm", "HELM", 18);
        curve = new MockCurve(token, escrow, address(splitter));
        token.mint(address(curve), 500_000_000e18);
        _set(address(splitter), 300, false, address(0), launcher);
        vm.prank(setter);
        pot.setToken(address(token));
    }

    function _set(address recipient, uint16 tax, bool buyback, address pair, address deployer) internal {
        ILaunchFactory.Launch memory l;
        l.exists = true;
        l.token = address(token);
        l.curve = address(curve);
        l.deployer = deployer;
        l.creatorFeeRecipient = recipient;
        l.creatorTaxBps = tax;
        l.buybackEnabled = buyback;
        l.pairToken = pair;
        l.phase = ILaunchFactory.Phase.Curve;
        launch.set(address(token), l);
    }

    function test_splitterDividesAndAddsUp() public {
        vm.deal(address(splitter), 1 ether);
        splitter.distribute();
        assertEq(payee.balance, 0.65 ether);
        assertEq(address(pot).balance, 0.35 ether);
        assertEq(splitter.totalDivided(), 1 ether);
    }

    function testFuzz_partsAlwaysAddUp(uint96 amount) public {
        vm.deal(address(splitter), amount);
        splitter.distribute();
        assertEq(payee.balance + address(pot).balance, amount);
    }

    function test_sharesChecked() public {
        vm.expectRevert(HelmSplitter.BadShares.selector);
        new HelmSplitter(payee, payable(address(pot)), ILaunchFeeEscrow(address(escrow)), 6000, 3000);
    }

    function test_potMustPointAtTheSplitter() public {
        HelmBurnPot other = new HelmBurnPot(setter, ILaunchFactory(address(launch)), address(0x1234));
        vm.expectRevert(HelmSplitter.PotNotWired.selector);
        new HelmSplitter(payee, payable(address(other)), ILaunchFeeEscrow(address(escrow)), P, B);
    }

    function test_payeeHandsOverInTwoSteps() public {
        address next = makeAddr("next");
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(HelmSplitter.NotPayee.selector);
        splitter.proposePayee(payable(next));
        vm.prank(payee);
        splitter.proposePayee(payable(next));
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(HelmSplitter.NotProposed.selector);
        splitter.acceptPayee();
        vm.prank(next);
        splitter.acceptPayee();
        assertEq(splitter.payee(), next);
    }

    function test_sweepFromCurveThroughEscrow() public {
        vm.deal(address(this), 10 ether);
        curve.buy{value: 10 ether}(10 ether, 0, address(this));
        uint256 tax = 0.3 ether;
        splitter.sweep();
        assertEq(payee.balance + address(pot).balance, tax);
    }

    function test_anyLaunchWalletWorks() public view {
        assertEq(address(pot.token()), address(token));
    }

    function test_setTokenChecksTheLaunch() public {
        HelmBurnPot p2;
        HelmSplitter s2;
        (p2, s2) = TokenSetup.deploy(setter, payee, ILaunchFactory(address(launch)), P, B, address(this), vm.getNonce(address(this)));
        _set(address(splitter), 300, false, address(0), launcher); // fees to another splitter
        vm.prank(setter);
        vm.expectRevert(abi.encodeWithSelector(HelmBurnPot.WrongRecipient.selector, address(splitter)));
        p2.setToken(address(token));
        _set(address(s2), 200, false, address(0), launcher);
        vm.prank(setter);
        vm.expectRevert(abi.encodeWithSelector(HelmBurnPot.WrongTax.selector, uint16(200)));
        p2.setToken(address(token));
        _set(address(s2), 300, true, address(0), launcher);
        vm.prank(setter);
        vm.expectRevert(HelmBurnPot.BuybackOn.selector);
        p2.setToken(address(token));
        _set(address(s2), 300, false, address(0xdead), launcher);
        vm.prank(setter);
        vm.expectRevert(HelmBurnPot.NotEthPaired.selector);
        p2.setToken(address(token));
        _set(address(s2), 300, false, address(0), launcher);
        vm.prank(launcher);
        vm.expectRevert(HelmBurnPot.NotSetter.selector);
        p2.setToken(address(token));
        vm.prank(setter);
        p2.setToken(address(token));
        vm.prank(setter);
        vm.expectRevert(HelmBurnPot.AlreadySet.selector);
        p2.setToken(address(token));
    }

    function test_burnLowersTotalSupply() public {
        vm.deal(address(pot), 0.05 ether);
        vm.warp(block.timestamp + 31 minutes);
        uint256 supply = token.totalSupply();
        (uint256 spent, uint256 burned) = pot.burn(0);
        assertEq(spent, 0.05 ether);
        assertGt(burned, 0);
        assertEq(token.totalSupply(), supply - burned);
        assertEq(token.balanceOf(address(0xdead)), 0);
        vm.expectRevert();
        pot.burn(0);
    }

    function test_burnCappedAtOnePercentOfDepth() public {
        vm.deal(address(pot), 5 ether);
        vm.warp(block.timestamp + 31 minutes);
        (uint256 spent,) = pot.burn(0);
        assertEq(spent, 0.1 ether); // 1% of the curve's 10 ETH
        assertEq(address(pot).balance, 4.9 ether);
    }

    function test_smallAmountWaitsUntilTheDayIsOut() public {
        vm.deal(address(pot), 0.0005 ether);
        vm.warp(block.timestamp + 31 minutes);
        vm.expectRevert();
        pot.burn(0);
        vm.warp(block.timestamp + 24 hours);
        (uint256 spent,) = pot.burn(0);
        assertEq(spent, 0.0005 ether);
    }
}
