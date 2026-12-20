// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHelmRegistry} from "./interfaces/IHelmRegistry.sol";
import {IPonsFactory} from "./interfaces/IVenues.sol";
import {HelmRules} from "./libraries/HelmRules.sol";
import {SymbolFold} from "./libraries/SymbolFold.sol";

interface IFeed {
    function decimals() external view returns (uint8);
    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80);
}

/// @title HelmRegistry
/// @notice The tokens Helm knows to be real on Robinhood Chain: WETH and USDG (quotes) and every Robinhood stock
///         token, each with its Chainlink USD feed. Set once at deployment; no owner, nothing changes afterwards.
///         Also answers whether a token was launched on the Pons launchpad.
contract HelmRegistry is IHelmRegistry {
    struct Known {
        address token;
        uint8 kind; // 1 quote, 2 stock
        uint8 decimals;
        address feed; // USD, 8 decimals
        address altFeed; // a 24/7 feed for a stock, or zero
        uint32 maxAge; // seconds a feed answer stays usable
        string symbol;
    }

    address public immutable weth;
    address public immutable usdg;
    IPonsFactory public immutable pons;

    mapping(address => Known) internal _known;
    /// @notice The real token behind each folded symbol of a known token ("eth" names WETH too).
    mapping(bytes32 => address) public realOf;
    address[] internal _list;

    error BadToken();

    constructor(address weth_, address usdg_, IPonsFactory pons_, Known[] memory list) {
        weth = weth_;
        usdg = usdg_;
        pons = pons_;
        for (uint256 i; i < list.length; ++i) {
            Known memory k = list[i];
            if (k.token == address(0) || k.kind == 0 || k.kind > 2 || _known[k.token].kind != 0) revert BadToken();
            _known[k.token] = k;
            _list.push(k.token);
            realOf[keccak256(SymbolFold.fold(bytes(k.symbol)))] = k.token;
        }
        if (_known[weth_].kind != 1 || _known[usdg_].kind != 1) revert BadToken();
        realOf[keccak256("eth")] = weth_;
        for (uint256 i; i < list.length; ++i) {
            Known memory k = list[i];
            if (k.feed != address(0) && IFeed(k.feed).decimals() != 8) revert BadToken();
            if (k.altFeed != address(0) && IFeed(k.altFeed).decimals() != 8) revert BadToken();
        }
    }

    function kindOf(address token) external view returns (uint8) {
        return _known[token].kind;
    }

    function known(address token) external view returns (Known memory) {
        return _known[token];
    }

    function tokens() external view returns (address[] memory) {
        return _list;
    }

    /// @notice True for a token launched on the Pons launchpad (read from the launchpad itself).
    function isPons(address token) public view returns (bool) {
        if (address(pons) == address(0) || token.code.length == 0) return false;
        try pons.getLaunchedToken(token) returns (IPonsFactory.Launch memory l) {
            return l.exists && l.token == token;
        } catch {
            return false;
        }
    }

    /// @notice The token's USD price (8 decimals) from its Chainlink feed, or from its 24/7 feed when that one updated
    ///         later. ok is false when neither has a positive answer within the token's allowed age. ETH (address(0))
    ///         is priced as WETH.
    function priceOf(address token) public view returns (uint256 price, uint8 decimals, bool ok) {
        Known storage k = _known[token == address(0) ? weth : token];
        if (k.kind == 0) return (0, 0, false);
        uint256 maxAge = k.maxAge == 0 ? 1 days : k.maxAge;
        (uint256 p1, uint256 t1) = _read(k.feed, maxAge);
        (uint256 p2, uint256 t2) = _read(k.altFeed, maxAge);
        if (p1 == 0 && p2 == 0) return (0, k.decimals, false);
        return (t2 > t1 ? p2 : p1, k.decimals, true);
    }

    /// @notice USD value with 6 decimals.
    function valueOf(address token, uint256 amount) external view returns (uint256 usd, bool priced) {
        (uint256 p, uint8 d, bool ok) = priceOf(token);
        if (!ok) return (0, false);
        return (HelmRules.mulDiv(amount, p, 10 ** (uint256(d) + 2)), true);
    }

    /// @dev A feed's answer and when it updated, or zeros when it is missing, failing, not positive or too old.
    function _read(address feed, uint256 maxAge) internal view returns (uint256 price, uint256 at) {
        if (feed == address(0)) return (0, 0);
        try IFeed(feed).latestRoundData() returns (uint80, int256 answer, uint256, uint256 updatedAt, uint80) {
            if (answer <= 0 || updatedAt == 0 || updatedAt > block.timestamp || block.timestamp - updatedAt > maxAge) {
                return (0, 0);
            }
            return (uint256(answer), updatedAt);
        } catch {
            return (0, 0);
        }
    }

    /// @notice True when the token is not a known one but its symbol, folded, is a known token's symbol (or that
    ///         symbol with an "rh" prefix or an x, rh, on, token or stock suffix).
    function isFake(address token) public view returns (bool) {
        if (_known[token].kind != 0 || token == address(0)) return false;
        bytes memory sym = _symbol(token);
        if (sym.length == 0) return false;
        bytes32[4] memory v = SymbolFold.variants(SymbolFold.fold(sym));
        for (uint256 i; i < 4; ++i) {
            address real = realOf[v[i]];
            if (real != address(0) && real != token) return true;
        }
        return false;
    }

    /// @dev symbol() as a string, or as bytes32 for old tokens; empty when there is none.
    function _symbol(address token) internal view returns (bytes memory) {
        (bool ok, bytes memory r) = token.staticcall{gas: 100_000}(abi.encodeWithSelector(0x95d89b41));
        if (!ok || r.length < 32) return "";
        if (r.length == 32) {
            bytes32 b = abi.decode(r, (bytes32));
            uint256 n;
            while (n < 32 && b[n] != 0) ++n;
            bytes memory out = new bytes(n);
            for (uint256 i; i < n; ++i) out[i] = b[i];
            return out;
        }
        uint256 off = abi.decode(r, (uint256));
        if (off + 32 > r.length) return "";
        uint256 len;
        assembly ("memory-safe") {
            len := mload(add(add(r, 32), off))
        }
        if (len > 64 || off + 32 + len > r.length) return "";
        bytes memory s = new bytes(len);
        for (uint256 i; i < len; ++i) s[i] = r[off + 32 + i];
        return s;
    }
}
