// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {Rules} from "./HelmTypes.sol";
import {HelmPresets} from "./HelmPresets.sol";
import {HelmAccount} from "./HelmAccount.sol";
import {SafeTransfer} from "./libraries/SafeTransfer.sol";

/// @title HelmFactory
/// @notice One transaction makes an account: at an address worked out from the owner and a salt (so nobody else can
///         take it), with a preset or custom rules, and an optional first deposit (ETH as value, or a token the owner
///         approved to this factory). No owner, no fees, nothing to change.
contract HelmFactory {
    using SafeTransfer for address;

    address public immutable implementation;

    mapping(address => bool) public isAccount;
    mapping(address => address[]) internal _accountsOf;
    uint256 public accountCount;

    event AccountCreated(address indexed account, address indexed owner, uint8 preset, bytes32 salt);

    /// @dev preset 255 = custom rules
    uint8 public constant CUSTOM = 255;

    constructor(address implementation_) {
        implementation = implementation_;
    }

    function preset(uint8 p) external pure returns (Rules memory) {
        return HelmPresets.get(p);
    }

    function predict(address owner, bytes32 salt) public view returns (address) {
        return Clones.predictDeterministicAddress(implementation, _salt(owner, salt), address(this));
    }

    function accountsOf(address owner) external view returns (address[] memory) {
        return _accountsOf[owner];
    }

    function createAccount(bytes32 salt, Rules calldata rules, address guardian, address depositToken, uint256 depositAmount)
        external
        payable
        returns (address account)
    {
        account = _create(salt, rules, CUSTOM, guardian);
        _firstDeposit(account, depositToken, depositAmount);
    }

    function createWithPreset(uint8 p, bytes32 salt, address guardian, address depositToken, uint256 depositAmount)
        external
        payable
        returns (address account)
    {
        Rules memory r = HelmPresets.get(p);
        account = _create(salt, r, p, guardian);
        _firstDeposit(account, depositToken, depositAmount);
    }

    function _salt(address owner, bytes32 salt) internal pure returns (bytes32) {
        return keccak256(abi.encode(owner, salt));
    }

    function _create(bytes32 salt, Rules memory rules, uint8 p, address guardian) internal returns (address account) {
        account = Clones.cloneDeterministic(implementation, _salt(msg.sender, salt));
        HelmAccount(payable(account)).initialize(msg.sender, guardian, rules);
        isAccount[account] = true;
        _accountsOf[msg.sender].push(account);
        accountCount += 1;
        emit AccountCreated(account, msg.sender, p, salt);
    }

    function _firstDeposit(address account, address token, uint256 amount) internal {
        if (msg.value > 0) HelmAccount(payable(account)).factoryDeposit{value: msg.value}(msg.sender, address(0), msg.value);
        if (token != address(0) && amount > 0) {
            uint256 before = token.balanceOf(account);
            token.safeTransferFrom(msg.sender, account, amount);
            HelmAccount(payable(account)).factoryDeposit(msg.sender, token, token.balanceOf(account) - before);
        }
    }
}
