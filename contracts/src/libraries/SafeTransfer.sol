// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice ERC-20 calls that work with tokens returning nothing, and approvals that work with tokens refusing a change
///         from one non-zero allowance to another.
library SafeTransfer {
    error TransferFailed(address token);
    error ApproveFailed(address token);
    error EthFailed();

    function _ok(bool success, bytes memory ret) private pure returns (bool) {
        return success && (ret.length == 0 || (ret.length >= 32 && abi.decode(ret, (bool))));
    }

    function safeTransfer(address token, address to, uint256 amount) internal {
        if (token.code.length == 0) revert TransferFailed(token);
        (bool s, bytes memory r) = token.call(abi.encodeWithSelector(0xa9059cbb, to, amount));
        if (!_ok(s, r)) revert TransferFailed(token);
    }

    /// @dev Never reverts: true when the transfer went through.
    function tryTransfer(address token, address to, uint256 amount) internal returns (bool) {
        if (token.code.length == 0) return false;
        (bool s, bytes memory r) = token.call{gas: gasleft() > 200_000 ? 200_000 : gasleft()}(abi.encodeWithSelector(0xa9059cbb, to, amount));
        return _ok(s, r);
    }

    function safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        if (token.code.length == 0) revert TransferFailed(token);
        (bool s, bytes memory r) = token.call(abi.encodeWithSelector(0x23b872dd, from, to, amount));
        if (!_ok(s, r)) revert TransferFailed(token);
    }

    function forceApprove(address token, address spender, uint256 amount) internal {
        (bool s, bytes memory r) = token.call(abi.encodeWithSelector(0x095ea7b3, spender, amount));
        if (!_ok(s, r)) {
            (s, r) = token.call(abi.encodeWithSelector(0x095ea7b3, spender, 0));
            if (!_ok(s, r)) revert ApproveFailed(token);
            if (amount == 0) return;
            (s, r) = token.call(abi.encodeWithSelector(0x095ea7b3, spender, amount));
            if (!_ok(s, r)) revert ApproveFailed(token);
        }
    }

    /// @dev Never reverts: 0 when the token cannot answer.
    function balanceOf(address token, address who) internal view returns (uint256 b) {
        if (token.code.length == 0) return 0;
        (bool s, bytes memory r) = token.staticcall{gas: 100_000}(abi.encodeWithSelector(0x70a08231, who));
        if (s && r.length >= 32) b = abi.decode(r, (uint256));
    }

    function sendEth(address to, uint256 amount) internal {
        (bool s,) = to.call{value: amount}("");
        if (!s) revert EthFailed();
    }
}
