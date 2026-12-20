// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script} from "forge-std/Script.sol";
import {RH} from "./RH.sol";
import {HelmRegistry} from "../src/HelmRegistry.sol";
import {HelmRouter} from "../src/HelmRouter.sol";
import {HelmAccount} from "../src/HelmAccount.sol";
import {HelmFactory} from "../src/HelmFactory.sol";
import {IHelmRegistry} from "../src/interfaces/IHelmRegistry.sol";
import {IHelmRouter, IPonsFactory} from "../src/interfaces/IVenues.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";

/// @notice The four contracts of the account system on Robinhood Chain, in the one order that works.
library HelmDeploy {
    struct System {
        HelmRegistry registry;
        HelmRouter router;
        HelmAccount implementation;
        HelmFactory factory;
    }

    function deploy() internal returns (System memory s) {
        s.registry = new HelmRegistry(RH.WETH, RH.USDG, IPonsFactory(RH.PONS_FACTORY), RH.known());
        address[] memory aggs = new address[](2);
        uint8[] memory kinds = new uint8[](2);
        aggs[0] = RH.KYBER;
        kinds[0] = 1;
        aggs[1] = RH.OPENOCEAN;
        kinds[1] = 2;
        s.router = new HelmRouter(
            RH.WETH, RH.V2_FACTORY, RH.V3_FACTORY, IPoolManager(RH.POOL_MANAGER), IPonsFactory(RH.PONS_FACTORY),
            new address[](0), aggs, kinds
        );
        s.implementation = new HelmAccount(IHelmRegistry(address(s.registry)), IHelmRouter(address(s.router)));
        s.factory = new HelmFactory(address(s.implementation));
    }
}

/// @notice forge script script/Deploy.s.sol:Deploy --rpc-url <node> ... writes broadcast/<OUT>.env with the addresses.
///         Nothing here holds a key: the sender comes from forge's own flags.
contract Deploy is Script {
    function run() external {
        require(block.chainid == RH.CHAIN_ID, "not Robinhood Chain");
        vm.startBroadcast();
        HelmDeploy.System memory s = HelmDeploy.deploy();
        vm.stopBroadcast();
        string memory out = vm.envOr("OUT", string("local"));
        string memory body = string.concat(
            "HELM_FACTORY=", vm.toString(address(s.factory)), "\n",
            "HELM_REGISTRY=", vm.toString(address(s.registry)), "\n",
            "HELM_ROUTER=", vm.toString(address(s.router)), "\n",
            "HELM_IMPLEMENTATION=", vm.toString(address(s.implementation)), "\n"
        );
        vm.writeFile(string.concat("broadcast/", out, ".env"), body);
    }

    /// @notice Reads a deployed system back and checks it is wired the way deploy() wires it.
    function check(address factory) external view {
        HelmFactory f = HelmFactory(factory);
        HelmAccount impl = HelmAccount(payable(f.implementation()));
        HelmRouter router = HelmRouter(payable(address(impl.router())));
        HelmRegistry registry = HelmRegistry(address(impl.registry()));
        require(impl.owner() == address(0xdead), "implementation usable");
        require(router.weth() == RH.WETH && router.v3Factory() == RH.V3_FACTORY, "router");
        require(address(router.poolManager()) == RH.POOL_MANAGER && router.v2Factory() == RH.V2_FACTORY, "router venues");
        require(registry.weth() == RH.WETH && registry.usdg() == RH.USDG, "registry");
        require(registry.tokens().length == RH.known().length, "registry tokens");
        (, , bool ok) = registry.priceOf(address(0));
        require(ok, "no ETH price");
    }
}
