// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Folds a token symbol to the letters and digits that make it look the way it does, so a copy of a real
///         stock token's symbol is recognised (docs/specs/safety.md). The SDK has a wider check for letters from other
///         alphabets; this one is what the contract can afford.
library SymbolFold {
    /// @notice Lowercase a-z and 0-9 only; 0 reads as o and 1 as i.
    function fold(bytes memory s) internal pure returns (bytes memory out) {
        out = new bytes(s.length);
        uint256 n;
        for (uint256 i; i < s.length; ++i) {
            uint8 c = uint8(s[i]);
            if (c >= 65 && c <= 90) c += 32;
            if (c == 48) c = 111;
            else if (c == 49) c = 105;
            if ((c >= 97 && c <= 122) || (c >= 50 && c <= 57)) out[n++] = bytes1(c);
        }
        assembly ("memory-safe") {
            mstore(out, n)
        }
    }

    /// @notice The folded symbol and its variants without an "rh" prefix and without one of the usual suffixes.
    function variants(bytes memory f) internal pure returns (bytes32[4] memory v) {
        v[0] = keccak256(f);
        bytes memory p = _startsWith(f, "rh") && f.length >= 4 ? _slice(f, 2, f.length) : f;
        v[1] = keccak256(p);
        v[2] = keccak256(_stripSuffix(f));
        v[3] = keccak256(_stripSuffix(p));
    }

    function _stripSuffix(bytes memory f) private pure returns (bytes memory) {
        string[5] memory suf = ["token", "stock", "rh", "on", "x"];
        for (uint256 i; i < suf.length; ++i) {
            bytes memory x = bytes(suf[i]);
            if (f.length >= x.length + 2 && _endsWith(f, x)) return _slice(f, 0, f.length - x.length);
        }
        return f;
    }

    function _startsWith(bytes memory f, bytes memory x) private pure returns (bool) {
        if (f.length < x.length) return false;
        for (uint256 i; i < x.length; ++i) if (f[i] != x[i]) return false;
        return true;
    }

    function _endsWith(bytes memory f, bytes memory x) private pure returns (bool) {
        if (f.length < x.length) return false;
        uint256 o = f.length - x.length;
        for (uint256 i; i < x.length; ++i) if (f[o + i] != x[i]) return false;
        return true;
    }

    function _slice(bytes memory f, uint256 a, uint256 b) private pure returns (bytes memory r) {
        r = new bytes(b - a);
        for (uint256 i; i < r.length; ++i) r[i] = f[a + i];
    }
}
