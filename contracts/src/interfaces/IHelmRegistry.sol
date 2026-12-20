// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice What an account and the router ask the registry: which tokens are real, what they are worth, and which
///         venues exist (docs/specs/safety.md).
interface IHelmRegistry {
    /// @return kind 0 unknown, 1 quote (WETH, USDG), 2 real stock token
    function kindOf(address token) external view returns (uint8 kind);
    /// @notice USD price with 8 decimals and the token's decimals; ok is false when there is no fresh price.
    function priceOf(address token) external view returns (uint256 price, uint8 decimals, bool ok);
    /// @notice USD value with 6 decimals; priced is false when there is no fresh price.
    function valueOf(address token, uint256 amount) external view returns (uint256 usd, bool priced);
    function isPons(address token) external view returns (bool);
    function isFake(address token) external view returns (bool);
    function weth() external view returns (address);
    function usdg() external view returns (address);
}
