// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {ILaunchFactory, ILaunchFeeEscrow} from "../src/token/ILaunch.sol";
import {HelmBurnPot} from "../src/token/HelmBurnPot.sol";
import {HelmSplitter} from "../src/token/HelmSplitter.sol";

/// @notice $HELM's setup in the launch order: the burn pot (pointing at the splitter's predicted address) and the
///         splitter, both before the launch; then the launch, from ANY wallet, with the fees paid to the splitter; then
///         the setter tells the pot which token it is. The launch factory and the two shares come from
///         config/local.json, which only the owner's machine has. Nothing here is run until the owner says so.
library TokenSetup {
    struct Local {
        address launchFactory;
        uint16 owner;
        uint16 burn;
    }

    function deploy(address setter, address payable payee, ILaunchFactory f, uint16 ownerBps, uint16 burnBps, address deployer, uint64 nonce)
        internal
        returns (HelmBurnPot pot, HelmSplitter splitter)
    {
        address predicted = computeCreate(deployer, nonce + 1);
        pot = new HelmBurnPot(setter, f, predicted);
        splitter = new HelmSplitter(payee, payable(address(pot)), ILaunchFeeEscrow(f.feeEscrow()), ownerBps, burnBps);
        require(pot.splitter() == address(splitter), "the pot points at the splitter");
    }

    function computeCreate(address deployer, uint64 nonce) internal pure returns (address) {
        bytes memory data;
        if (nonce == 0x00) data = abi.encodePacked(bytes1(0xd6), bytes1(0x94), deployer, bytes1(0x80));
        else if (nonce <= 0x7f) data = abi.encodePacked(bytes1(0xd6), bytes1(0x94), deployer, uint8(nonce));
        else if (nonce <= 0xff) data = abi.encodePacked(bytes1(0xd7), bytes1(0x94), deployer, bytes1(0x81), uint8(nonce));
        else if (nonce <= 0xffff) data = abi.encodePacked(bytes1(0xd8), bytes1(0x94), deployer, bytes1(0x82), uint16(nonce));
        else if (nonce <= 0xffffff) data = abi.encodePacked(bytes1(0xd9), bytes1(0x94), deployer, bytes1(0x83), uint24(nonce));
        else data = abi.encodePacked(bytes1(0xda), bytes1(0x94), deployer, bytes1(0x84), uint32(nonce));
        return address(uint160(uint256(keccak256(data))));
    }
}

contract Token is Script {
    function _local() internal view returns (TokenSetup.Local memory l) {
        string memory j = vm.readFile("../config/local.json");
        l.launchFactory = vm.parseJsonAddress(j, ".launchFactory");
        l.owner = uint16(vm.parseJsonUint(j, ".shares.owner"));
        l.burn = uint16(vm.parseJsonUint(j, ".shares.burn"));
        require(uint256(l.owner) + l.burn == 10_000, "shares must add up to 10,000");
    }

    /// @notice PAYEE: where the owner's part goes (the sender by default). The sender is the setter. OUT: the address
    ///         file to add to.
    function deploy() external {
        TokenSetup.Local memory c = _local();
        require(block.chainid == 4663, "Robinhood Chain only");
        string memory out = vm.envOr("OUT", string("local"));
        vm.startBroadcast();
        address setter = msg.sender;
        address payable payee = payable(vm.envOr("PAYEE", setter));
        (HelmBurnPot pot, HelmSplitter splitter) =
            TokenSetup.deploy(setter, payee, ILaunchFactory(c.launchFactory), c.owner, c.burn, setter, vm.getNonce(setter));
        vm.stopBroadcast();
        string memory path = string.concat("broadcast/", out, ".env");
        string memory prev = vm.exists(path) ? vm.readFile(path) : "";
        vm.writeFile(path, string.concat(prev, "HELM_BURN_POT=", vm.toString(address(pot)), "\nHELM_SPLITTER=", vm.toString(address(splitter)), "\n"));
        console2.log("burn pot", address(pot));
        console2.log("splitter", address(splitter));
    }

    /// @notice After the launch (from whichever wallet launches it): the setter binds the pot to the token. TOKEN and
    ///         BURN_POT from the launch and deploy.
    function bind() external {
        HelmBurnPot pot = HelmBurnPot(payable(vm.envAddress("BURN_POT")));
        address token = vm.envAddress("TOKEN");
        vm.startBroadcast();
        pot.setToken(token);
        vm.stopBroadcast();
        string memory path = string.concat("broadcast/", vm.envOr("OUT", string("local")), ".env");
        string memory prev = vm.exists(path) ? vm.readFile(path) : "";
        vm.writeFile(path, string.concat(prev, "HELM_TOKEN=", vm.toString(token), "\n"));
    }
}
