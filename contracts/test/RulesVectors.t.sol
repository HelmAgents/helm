// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {HelmRules} from "../src/libraries/HelmRules.sol";
import {Rules} from "../src/HelmTypes.sol";

/// @notice The rule arithmetic against cases worked out independently (scripts/rule-vectors.py). The SDK runs the same
///         file, so the contract and the SDK answer the same.
contract RulesVectorsTest is Test {
    string json;

    function setUp() public {
        json = vm.readFile("test/vectors/rules.json");
    }

    function test_hours() public view {
        uint256[] memory ts = vm.parseJsonUintArray(json, ".hours.ts");
        uint256[] memory st = vm.parseJsonUintArray(json, ".hours.start");
        uint256[] memory en = vm.parseJsonUintArray(json, ".hours.end");
        uint256[] memory wd = vm.parseJsonUintArray(json, ".hours.weekdays");
        uint256[] memory ex = vm.parseJsonUintArray(json, ".hours.expect");
        Rules memory r;
        for (uint256 i; i < ts.length; ++i) {
            r.startMinute = uint16(st[i]);
            r.endMinute = uint16(en[i]);
            r.weekdays = uint8(wd[i]);
            assertEq(HelmRules.inHours(r, ts[i]) ? 1 : 0, ex[i], vm.toString(i));
        }
    }

    function test_fairOut() public view {
        string[] memory a = vm.parseJsonStringArray(json, ".fair.amountIn");
        string[] memory pi = vm.parseJsonStringArray(json, ".fair.priceIn");
        string[] memory di = vm.parseJsonStringArray(json, ".fair.decIn");
        string[] memory po = vm.parseJsonStringArray(json, ".fair.priceOut");
        string[] memory dout = vm.parseJsonStringArray(json, ".fair.decOut");
        string[] memory ex = vm.parseJsonStringArray(json, ".fair.expect");
        for (uint256 i; i < a.length; ++i) {
            uint256 got = HelmRules.fairOut(vm.parseUint(a[i]), vm.parseUint(pi[i]), uint8(vm.parseUint(di[i])), vm.parseUint(po[i]), uint8(vm.parseUint(dout[i])));
            assertEq(got, vm.parseUint(ex[i]), vm.toString(i));
        }
    }

    function test_slippage() public view {
        string[] memory m = vm.parseJsonStringArray(json, ".slip.minOut");
        string[] memory f = vm.parseJsonStringArray(json, ".slip.fair");
        uint256[] memory b = vm.parseJsonUintArray(json, ".slip.bps");
        uint256[] memory ex = vm.parseJsonUintArray(json, ".slip.expect");
        for (uint256 i; i < m.length; ++i) {
            assertEq(HelmRules.slippageOk(vm.parseUint(m[i]), vm.parseUint(f[i]), uint16(b[i])) ? 1 : 0, ex[i], vm.toString(i));
        }
    }

    function test_weekIndexStartsMonday() public pure {
        uint256 wed = 1797422400;
        uint256 mon = wed - 2 days - 12 hours;
        assertEq(HelmRules.weekday(mon), 0);
        assertEq(HelmRules.weekIndex(mon), HelmRules.weekIndex(wed));
        assertEq(HelmRules.weekIndex(mon - 1), HelmRules.weekIndex(wed) - 1);
    }

    function testFuzz_mulDiv(uint128 a, uint128 b, uint128 d) public pure {
        vm.assume(d > 0);
        assertEq(HelmRules.mulDiv(a, b, d), (uint256(a) * b) / d);
    }
}
