// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Route, Venue} from "./HelmTypes.sol";
import {SafeTransfer} from "./libraries/SafeTransfer.sol";
import {
    IWETH,
    IUniswapV2Factory,
    IUniswapV2Pair,
    IUniswapV3Factory,
    IUniswapV3Pool,
    IPonsFactory,
    IPonsCurve,
    IKyberRouter,
    IOpenOceanRouter
} from "./interfaces/IVenues.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/interfaces/callback/IUnlockCallback.sol";
import {PoolKey} from "v4-core/types/PoolKey.sol";
import {Currency} from "v4-core/types/Currency.sol";
import {BalanceDelta} from "v4-core/types/BalanceDelta.sol";
import {SwapParams} from "v4-core/types/PoolOperation.sol";
import {TickMath} from "v4-core/libraries/TickMath.sol";

/// @title HelmRouter
/// @notice Runs one swap for its caller and pays the output to the caller, never anywhere else. Holds nothing between
///         calls, has no owner and no setting that can change. It talks only to pools it can prove are real
///         (docs/specs/safety.md): a pool's own factory must return it for its tokens.
contract HelmRouter is IUnlockCallback {
    using SafeTransfer for address;

    uint160 internal constant MIN_SQRT = 4295128739;
    uint160 internal constant MAX_SQRT = 1461446703485210103287273052203988822378723970342;
    /// @dev transient slot holding the one pool allowed to call back during a swap
    bytes32 internal constant EXPECTED = keccak256("helm.router.expected");

    address public immutable weth;
    address public immutable v2Factory;
    address public immutable v3Factory;
    IPoolManager public immutable poolManager;
    IPonsFactory public immutable pons;

    /// @notice v4 hooks a pool may have besides none (the Pons launchpad's hook), and the aggregators with the kind of
    ///         calldata each takes (1 KyberSwap, 2 OpenOcean). Fixed at deployment.
    mapping(address => bool) public hookAllowed;
    mapping(address => uint8) public aggregatorKind;

    uint8 internal constant KYBER = 1;
    uint8 internal constant OPENOCEAN = 2;
    address internal constant KYBER_NATIVE = 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE;
    bytes4 internal constant KYBER_SWAP = 0xe21fd0e9;
    bytes4 internal constant KYBER_SIMPLE = 0x8af033fb;
    bytes4 internal constant OPENOCEAN_SWAP = 0x90411a32;

    uint256 private _lock = 1;

    error Locked();
    error BadInput();
    error NotAPool();
    error WrongTokens();
    error UnknownVenue();
    error TooLittleOut(uint256 out, uint256 minOut);
    error NotExpected();
    error HookNotAllowed();
    error NotAnAggregator();
    error BadCalldata();
    error AggregatorFailed();

    modifier lock() {
        if (_lock == 2) revert Locked();
        _lock = 2;
        _;
        _lock = 1;
    }

    constructor(
        address weth_,
        address v2Factory_,
        address v3Factory_,
        IPoolManager poolManager_,
        IPonsFactory pons_,
        address[] memory hooks,
        address[] memory aggregators,
        uint8[] memory kinds
    ) {
        weth = weth_;
        v2Factory = v2Factory_;
        v3Factory = v3Factory_;
        poolManager = poolManager_;
        pons = pons_;
        if (address(pons_) != address(0)) hookAllowed[pons_.memeHook()] = true;
        for (uint256 i; i < hooks.length; ++i) hookAllowed[hooks[i]] = true;
        if (aggregators.length != kinds.length) revert BadInput();
        for (uint256 i; i < aggregators.length; ++i) aggregatorKind[aggregators[i]] = kinds[i];
    }

    /// @dev ETH arrives here only in the middle of a swap (unwrapping, a curve sale, a pool paying out).
    receive() external payable {
        if (_lock != 2) revert BadInput();
    }

    /// @notice Swaps `amountIn` of `tokenIn` (pulled from the caller, or sent as value when tokenIn is ETH, address(0))
    ///         for at least `minOut` of `tokenOut` along `route` (an abi-encoded Route), and pays the output and any
    ///         unused input back to the caller. ETH and WETH are wrapped or unwrapped to whatever the venue trades.
    function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minOut, bytes calldata route)
        external
        payable
        lock
        returns (uint256 out)
    {
        if (tokenIn == tokenOut || amountIn == 0) revert BadInput();
        Route memory r = abi.decode(route, (Route));
        (address wa, address wb) = _forms(r, tokenIn, tokenOut);
        uint256 waBefore = _bal(wa);
        uint256 got;
        if (tokenIn == address(0)) {
            if (msg.value != amountIn) revert BadInput();
            got = amountIn;
            waBefore = wa == address(0) ? waBefore - amountIn : waBefore;
        } else {
            if (msg.value != 0) revert BadInput();
            uint256 inBefore = tokenIn.balanceOf(address(this));
            tokenIn.safeTransferFrom(msg.sender, address(this), amountIn);
            got = tokenIn.balanceOf(address(this)) - inBefore;
        }
        _convert(tokenIn, wa, got);
        uint256 wbBefore = _bal(wb);
        _run(r, wa, wb, got);
        out = _bal(wb) - wbBefore;
        _convert(wb, tokenOut, out);
        if (out < minOut) revert TooLittleOut(out, minOut);
        _pay(tokenOut, out);
        uint256 waAfter = _bal(wa);
        if (waAfter > waBefore) {
            uint256 left = waAfter - waBefore;
            _convert(wa, tokenIn, left);
            _pay(tokenIn, left);
        }
    }

    /// @dev The form of each side the venue trades: v2 and v3 pools hold WETH, the curve takes ETH, a v4 pool holds
    ///      whichever of the two its key names, an aggregator takes the token as asked.
    function _forms(Route memory r, address a, address b) internal view returns (address, address) {
        if (r.venue == Venue.V2 || r.venue == Venue.V3) return (_wrapped(a), _wrapped(b));
        if (r.venue == Venue.CURVE) return (_native(a), _native(b));
        if (r.venue == Venue.V4) {
            PoolKey memory key = abi.decode(r.data, (PoolKey));
            bool nativePool = key.currency0.isAddressZero();
            return nativePool ? (_native(a), _native(b)) : (_wrapped(a), _wrapped(b));
        }
        return (a, b);
    }

    function _wrapped(address t) internal view returns (address) {
        return t == address(0) ? weth : t;
    }

    function _native(address t) internal view returns (address) {
        return t == weth ? address(0) : t;
    }

    function _convert(address from, address to, uint256 amount) internal {
        if (from == to || amount == 0) return;
        if (from == address(0) && to == weth) IWETH(weth).deposit{value: amount}();
        else if (from == weth && to == address(0)) IWETH(weth).withdraw(amount);
        else revert WrongTokens();
    }

    function _bal(address t) internal view returns (uint256) {
        return t == address(0) ? address(this).balance : t.balanceOf(address(this));
    }

    function _pay(address t, uint256 amount) internal {
        if (amount == 0) return;
        if (t == address(0)) msg.sender.sendEth(amount);
        else t.safeTransfer(msg.sender, amount);
    }

    function _run(Route memory r, address a, address b, uint256 amountIn) internal {
        if (r.venue == Venue.V2) _v2(r.pool, a, b, amountIn);
        else if (r.venue == Venue.V3) _v3(r.pool, a, b, amountIn);
        else if (r.venue == Venue.V4) _v4(r.data, a, b, amountIn);
        else if (r.venue == Venue.CURVE) _curve(r.pool, a, b, amountIn);
        else if (r.venue == Venue.AGGREGATOR) _aggregator(r.pool, r.data, a, b, amountIn);
        else revert UnknownVenue();
    }

    // ---------------------------------------------------------------- Uniswap v2

    function _v2(address pair, address a, address b, uint256 amountIn) internal {
        if (pair == address(0) || IUniswapV2Factory(v2Factory).getPair(a, b) != pair) revert NotAPool();
        address t0 = IUniswapV2Pair(pair).token0();
        a.safeTransfer(pair, amountIn);
        (uint112 r0, uint112 r1,) = IUniswapV2Pair(pair).getReserves();
        (uint256 rIn, uint256 rOut) = a == t0 ? (uint256(r0), uint256(r1)) : (uint256(r1), uint256(r0));
        // what the pair really received (a token may take a fee on transfer)
        uint256 got = a.balanceOf(pair) - rIn;
        uint256 withFee = got * 997;
        uint256 out = (withFee * rOut) / (rIn * 1000 + withFee);
        (uint256 o0, uint256 o1) = a == t0 ? (uint256(0), out) : (out, uint256(0));
        IUniswapV2Pair(pair).swap(o0, o1, address(this), "");
    }

    // ---------------------------------------------------------------- Uniswap v3

    function _v3(address pool, address a, address b, uint256 amountIn) internal {
        if (pool.code.length == 0) revert NotAPool();
        address t0 = IUniswapV3Pool(pool).token0();
        address t1 = IUniswapV3Pool(pool).token1();
        uint24 fee = IUniswapV3Pool(pool).fee();
        if (IUniswapV3Factory(v3Factory).getPool(t0, t1, fee) != pool) revert NotAPool();
        if (!((a == t0 && b == t1) || (a == t1 && b == t0))) revert WrongTokens();
        bool zeroForOne = a == t0;
        _expect(pool);
        IUniswapV3Pool(pool).swap(address(this), zeroForOne, int256(amountIn), zeroForOne ? MIN_SQRT + 1 : MAX_SQRT - 1, abi.encode(a));
        _expect(address(0));
    }

    // ---------------------------------------------------------------- Uniswap v4

    /// @dev data = abi.encode(PoolKey). The pool's hook must be none or an allowed one; the currencies must be the two
    ///      tokens of the trade (ETH is currency address(0)).
    function _v4(bytes memory data, address a, address b, uint256 amountIn) internal {
        PoolKey memory key = abi.decode(data, (PoolKey));
        address h = address(key.hooks);
        if (h != address(0) && !hookAllowed[h]) revert HookNotAllowed();
        address c0 = Currency.unwrap(key.currency0);
        address c1 = Currency.unwrap(key.currency1);
        if (!((a == c0 && b == c1) || (a == c1 && b == c0))) revert WrongTokens();
        _expect(address(poolManager));
        poolManager.unlock(abi.encode(key, a == c0, amountIn));
        _expect(address(0));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager) || _expected() != address(poolManager)) revert NotExpected();
        (PoolKey memory key, bool zeroForOne, uint256 amountIn) = abi.decode(data, (PoolKey, bool, uint256));
        BalanceDelta d = poolManager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -int256(amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        (int128 dIn, int128 dOut) = zeroForOne ? (d.amount0(), d.amount1()) : (d.amount1(), d.amount0());
        (Currency cin, Currency cout) = zeroForOne ? (key.currency0, key.currency1) : (key.currency1, key.currency0);
        if (dIn > 0 || dOut < 0) revert BadInput();
        uint256 owe = uint256(uint128(-dIn));
        if (cin.isAddressZero()) {
            poolManager.settle{value: owe}();
        } else {
            poolManager.sync(cin);
            Currency.unwrap(cin).safeTransfer(address(poolManager), owe);
            poolManager.settle();
        }
        if (dOut > 0) poolManager.take(cout, address(this), uint256(uint128(dOut)));
        return "";
    }

    // ---------------------------------------------------------------- Pons launch curve

    /// @dev Only an ETH paired curve the Pons factory names for the token, while the token still trades on it.
    function _curve(address curve, address a, address b, uint256 amountIn) internal {
        bool buying = a == address(0);
        address token = buying ? b : a;
        if (!buying && b != address(0)) revert WrongTokens();
        IPonsFactory.Launch memory l = pons.getLaunchedToken(token);
        if (!l.exists || l.token != token || l.curve != curve || l.pairToken != address(0) || l.phase != IPonsFactory.Phase.Curve) {
            revert NotAPool();
        }
        if (buying) {
            IPonsCurve(curve).buy{value: amountIn}(amountIn, 0, address(this));
        } else {
            token.forceApprove(curve, amountIn);
            IPonsCurve(curve).sell(amountIn, 0, address(this));
            token.forceApprove(curve, 0);
        }
    }

    // ---------------------------------------------------------------- aggregators

    /// @dev The calldata is decoded and must send the output to this router, for this pair and this amount. The
    ///      aggregator gets an approval for exactly the amount and loses it after; the output is measured by balance.
    function _aggregator(address target, bytes memory data, address a, address b, uint256 amountIn) internal {
        uint8 kind = aggregatorKind[target];
        if (kind == 0) revert NotAnAggregator();
        (address src, address dst, address receiver, uint256 amount) = _decode(kind, data);
        if (!_same(src, a) || !_same(dst, b) || receiver != address(this) || amount != amountIn) revert BadCalldata();
        uint256 value;
        if (a == address(0)) value = amountIn;
        else a.forceApprove(target, amountIn);
        (bool ok,) = target.call{value: value}(data);
        if (!ok) revert AggregatorFailed();
        if (a != address(0)) a.forceApprove(target, 0);
    }

    /// @dev ETH is address(0) here; aggregators write it as 0xEeee...EeEE (or zero).
    function _same(address x, address token) internal pure returns (bool) {
        if (token == address(0)) return x == address(0) || x == KYBER_NATIVE;
        return x == token;
    }

    function _decode(uint8 kind, bytes memory data)
        internal
        pure
        returns (address src, address dst, address receiver, uint256 amount)
    {
        if (data.length < 4) revert BadCalldata();
        bytes4 sel = bytes4(data);
        bytes memory args = new bytes(data.length - 4);
        for (uint256 i; i < args.length; ++i) args[i] = data[i + 4];
        if (kind == KYBER && sel == KYBER_SWAP) {
            IKyberRouter.SwapExecutionParams memory e = abi.decode(args, (IKyberRouter.SwapExecutionParams));
            return (e.desc.srcToken, e.desc.dstToken, e.desc.dstReceiver, e.desc.amount);
        }
        if (kind == KYBER && sel == KYBER_SIMPLE) {
            (, IKyberRouter.SwapDescriptionV2 memory d,,) = abi.decode(args, (address, IKyberRouter.SwapDescriptionV2, bytes, bytes));
            return (d.srcToken, d.dstToken, d.dstReceiver, d.amount);
        }
        if (kind == OPENOCEAN && sel == OPENOCEAN_SWAP) {
            (, IOpenOceanRouter.SwapDescription memory d,) =
                abi.decode(args, (address, IOpenOceanRouter.SwapDescription, IOpenOceanRouter.CallDescription[]));
            return (d.srcToken, d.dstToken, d.dstReceiver, d.amount);
        }
        revert BadCalldata();
    }

    function uniswapV3SwapCallback(int256 amount0, int256 amount1, bytes calldata data) external {
        if (msg.sender != _expected()) revert NotExpected();
        address a = abi.decode(data, (address));
        uint256 owe = uint256(amount0 > 0 ? amount0 : amount1);
        a.safeTransfer(msg.sender, owe);
    }

    function _expect(address pool) internal {
        bytes32 slot = EXPECTED;
        assembly ("memory-safe") {
            tstore(slot, pool)
        }
    }

    function _expected() internal view returns (address pool) {
        bytes32 slot = EXPECTED;
        assembly ("memory-safe") {
            pool := tload(slot)
        }
    }
}
