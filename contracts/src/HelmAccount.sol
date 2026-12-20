// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Rules, AgentConfig, TradeParams, Route, Venue} from "./HelmTypes.sol";
import {IHelmRegistry} from "./interfaces/IHelmRegistry.sol";
import {IHelmRouter, IWETH} from "./interfaces/IVenues.sol";
import {HelmRules} from "./libraries/HelmRules.sol";
import {SafeTransfer} from "./libraries/SafeTransfer.sol";

/// @title HelmAccount
/// @notice A trading account owned by one wallet (docs/specs/account.md). It holds the owner's money. The owner can
///         deposit, withdraw at any time, edit the rules and freeze. Money can only leave to the owner.
///         Every account is a minimal proxy of one implementation, made by HelmFactory; nobody can upgrade it.
contract HelmAccount {
    using SafeTransfer for address;

    IHelmRegistry public immutable registry;
    IHelmRouter public immutable router;

    address public owner;
    address public factory;
    /// @notice A wallet that can freeze the account and do nothing else (zero for none).
    address public guardian;
    bool public frozen;
    uint8 public frozenReason;
    Rules internal _rules;

    /// @notice One agent key: its config, whether it may trade, and what it has used of its budgets.
    struct AgentState {
        AgentConfig cfg;
        bool active;
        uint64 lastTradeAt;
        uint64 dayIndex;
        uint64 daySpent;
        uint64 weekIndex;
        uint64 weekSpent;
    }

    mapping(address => AgentState) internal _agents;
    address[] internal _agentList;
    /// @notice An agent's own token subset (used when its config does not say allTokens).
    mapping(address => mapping(address => bool)) public agentToken;

    /// @notice What the whole account has traded in the current day and week (dollars, 6 decimals).
    uint64 public dayIndex;
    uint64 public daySpent;
    uint64 public weekIndex;
    uint64 public weekSpent;

    /// @notice Custom tokens the owner listed.
    mapping(address => bool) public listed;

    /// @notice A trade waiting for the owner (docs/specs/approvals.md). status: 1 waiting, 2 approved, 3 declined.
    struct QueuedTrade {
        address agent;
        uint64 createdAt;
        uint64 expiresAt;
        uint8 status;
        uint256 usdValue;
        TradeParams trade;
    }

    mapping(uint256 => QueuedTrade) internal _queue;
    uint256 public queueCount;
    uint256[] internal _open;
    uint256 public constant MAX_WAITING = 32;

    /// @notice Tokens the account has held (at most 16), what unpriced ones cost, and the loss and speed windows
    ///         the auto freeze measures (docs/specs/freeze.md).
    address[] internal _held;
    mapping(address => bool) public isHeld;
    mapping(address => uint256) public costUsd;
    uint64 public lossWindowStart;
    uint256 public lossBaseline;
    uint64 public fastWindowStart;
    uint32 public fastCount;
    uint256 public constant MAX_HELD = 16;

    uint256 private _lock;

    /// @notice The answer of the rule check (docs/specs/rules.md): OK runs, QUEUE waits for the owner, anything else
    ///         is refused with the matching error.
    uint8 public constant OK = 0;
    uint8 public constant QUEUE = 1;
    uint8 public constant R_FROZEN = 2;
    uint8 public constant R_NOT_AGENT = 3;
    uint8 public constant R_AGENT_EXPIRED = 4;
    uint8 public constant R_EXPIRED = 5;
    uint8 public constant R_TOKEN = 6;
    uint8 public constant R_FAKE = 7;
    uint8 public constant R_HOURS = 8;
    uint8 public constant R_TOO_SOON = 9;
    uint8 public constant R_UNPRICED = 10;
    uint8 public constant R_SLIPPAGE = 11;
    uint8 public constant R_OVER_LIMIT = 12;
    uint8 public constant R_BAD_TRADE = 13;

    event Deposited(address indexed from, address indexed token, uint256 amount);
    event Withdrawn(address indexed token, uint256 amount);
    event RulesChanged(Rules rules);
    event Frozen(address indexed by, uint8 reason);
    event Traded(
        address indexed agent,
        address indexed tokenIn,
        address indexed tokenOut,
        uint256 amountIn,
        uint256 amountOut,
        uint256 usdValue,
        uint8 venue,
        address pool,
        bytes32 reason
    );
    event AgentAdded(address indexed agent, AgentConfig config, uint256 gasSent);
    event AgentChanged(address indexed agent, AgentConfig config);
    event AgentRemoved(address indexed agent);
    event AgentTokens(address indexed agent, address[] tokens, bool allowed);
    event TokenListed(address indexed token, bool allowed);
    event Queued(
        uint256 indexed id,
        address indexed agent,
        address tokenIn,
        address tokenOut,
        uint256 amountIn,
        uint256 minOut,
        uint256 usdValue,
        uint64 expiresAt,
        bytes32 reason
    );
    event QueueApproved(uint256 indexed id, uint256 amountOut);
    event QueueDeclined(uint256 indexed id);
    event Unfrozen();
    event GuardianChanged(address indexed guardian);

    error NotOwner();
    error AlreadySetUp();
    error Locked();
    error ZeroAmount();
    error BadRules();
    error BadAgent();
    error AgentExists();
    error UnknownAgent();
    error IsFrozen();
    error NotAgent();
    error AgentExpired();
    error Expired();
    error TokenNotAllowed();
    error FakeToken();
    error OutsideHours();
    error TooSoon();
    error Unpriced();
    error SlippageTooWide();
    error OverLimit();
    error BadTrade();
    error TooLittleOut();
    error Overspent();
    error SellCheckFailed();
    error QueueFull();
    error TooManyTokens();
    error NotWaiting();
    error ProbeResult(uint256 out);

    uint8 internal constant FREEZE_OWNER = 1;
    uint8 internal constant FREEZE_GUARDIAN = 2;
    uint8 internal constant FREEZE_LOSS = 3;
    uint8 internal constant FREEZE_FAST = 4;

    modifier lock() {
        if (_lock == 2) revert Locked();
        _lock = 2;
        _;
        _lock = 1;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    /// @dev The implementation itself can never be set up or used.
    constructor(IHelmRegistry registry_, IHelmRouter router_) {
        registry = registry_;
        router = router_;
        owner = address(0xdead);
        _lock = 1;
    }

    function initialize(address owner_, address guardian_, Rules memory rules_) external {
        if (owner != address(0)) revert AlreadySetUp();
        owner = owner_;
        if (guardian_ != address(0)) {
            if (guardian_ == owner_) revert BadAgent();
            guardian = guardian_;
            emit GuardianChanged(guardian_);
        }
        factory = msg.sender;
        _lock = 1;
        _setRules(rules_);
    }

    /// @dev ETH from the router (a swap's output) or from WETH (unwrapping) is not a deposit.
    receive() external payable {
        if (msg.sender != address(router) && msg.sender != registry.weth()) emit Deposited(msg.sender, address(0), msg.value);
    }

    /// @notice ETH the account holds, native and wrapped together.
    function ethBalance() public view returns (uint256) {
        return address(this).balance + registry.weth().balanceOf(address(this));
    }

    // ---------------------------------------------------------------- money in and out

    /// @notice Anyone may add money. Tokens are pulled from the caller, who must have approved this account.
    function deposit(address token, uint256 amount) external payable lock {
        if (token == address(0)) {
            if (msg.value == 0) revert ZeroAmount();
            emit Deposited(msg.sender, address(0), msg.value);
            return;
        }
        if (amount == 0) revert ZeroAmount();
        uint256 before = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        _hold(token, false);
        lossWindowStart = 0;
        emit Deposited(msg.sender, token, token.balanceOf(address(this)) - before);
    }

    /// @notice The factory's first deposit: it moved the owner's money here in the same transaction and says so.
    function factoryDeposit(address from, address token, uint256 amount) external payable {
        if (msg.sender != factory) revert NotOwner();
        if (token != address(0)) _hold(token, false);
        emit Deposited(from, token, token == address(0) ? msg.value : amount);
    }

    /// @notice Sends `amount` of `token` (address(0) for ETH) to the owner. There is no other destination.
    function withdraw(address token, uint256 amount) external onlyOwner lock {
        if (amount == 0) revert ZeroAmount();
        if (token == address(0)) owner.sendEth(amount);
        else token.safeTransfer(owner, amount);
        lossWindowStart = 0;
        emit Withdrawn(token, amount);
    }

    /// @notice Everything to the owner, now: all native ETH and the full balance of every token held and every token
    ///         named. Works while frozen, reads no price and calls no router; a token whose transfer fails is skipped
    ///         so it cannot hold up the rest.
    function emergencyWithdraw(address[] calldata tokens) external onlyOwner lock {
        uint256 eth = address(this).balance;
        if (eth > 0) {
            (bool ok,) = owner.call{value: eth}("");
            if (ok) emit Withdrawn(address(0), eth);
        }
        for (uint256 i; i < _held.length; ++i) _sweep(_held[i]);
        for (uint256 i; i < tokens.length; ++i) _sweep(tokens[i]);
        lossWindowStart = 0;
    }

    function _sweep(address t) internal {
        if (t == address(0)) return;
        uint256 b = t.balanceOf(address(this));
        if (b > 0 && t.tryTransfer(owner, b)) emit Withdrawn(t, b);
    }

    /// @notice Sends `amount` of ETH to the owner, unwrapping WETH when the native balance is short.
    function withdrawEth(uint256 amount) external onlyOwner lock {
        if (amount == 0) revert ZeroAmount();
        _haveNative(amount);
        owner.sendEth(amount);
        lossWindowStart = 0;
        emit Withdrawn(address(0), amount);
    }

    function _haveNative(uint256 amount) internal {
        uint256 native = address(this).balance;
        if (native < amount) IWETH(registry.weth()).withdraw(amount - native);
    }

    // ---------------------------------------------------------------- token list

    /// @notice Lists or unlists a custom token (one that is not a known stock or quote token). A token copying a real
    ///         stock token's symbol is refused.
    function setToken(address token, bool allowed) external onlyOwner lock {
        if (token == address(0) || token.code.length == 0 || registry.kindOf(token) != 0) revert TokenNotAllowed();
        if (allowed && registry.isFake(token)) revert FakeToken();
        listed[token] = allowed;
        emit TokenListed(token, allowed);
    }

    // ---------------------------------------------------------------- agents

    /// @notice Adds an agent key. ETH sent with this call (and only that) is passed to the key as gas money.
    function addAgent(address key, AgentConfig calldata cfg, address[] calldata tokens) external payable onlyOwner lock {
        _checkAgent(key, cfg);
        AgentState storage a = _agents[key];
        if (a.active) revert AgentExists();
        bool known = a.cfg.label != bytes32(0);
        a.cfg = cfg;
        a.active = true;
        if (!known) _agentList.push(key);
        emit AgentAdded(key, cfg, msg.value);
        if (tokens.length > 0) _setAgentTokens(key, tokens, true);
        if (msg.value > 0) key.sendEth(msg.value);
    }

    function changeAgent(address key, AgentConfig calldata cfg) external onlyOwner lock {
        _checkAgent(key, cfg);
        AgentState storage a = _agents[key];
        if (!a.active) revert UnknownAgent();
        a.cfg = cfg;
        emit AgentChanged(key, cfg);
    }

    function setAgentTokens(address key, address[] calldata tokens, bool allowed) external onlyOwner lock {
        if (!_agents[key].active) revert UnknownAgent();
        _setAgentTokens(key, tokens, allowed);
    }

    /// @notice Revokes an agent key at once. Its next call fails.
    function removeAgent(address key) external onlyOwner lock {
        if (!_agents[key].active) revert UnknownAgent();
        _agents[key].active = false;
        emit AgentRemoved(key);
    }

    function agent(address key) external view returns (AgentState memory) {
        return _agents[key];
    }

    /// @notice Every key ever added, active or not.
    function agentList() external view returns (address[] memory) {
        return _agentList;
    }

    function _checkAgent(address key, AgentConfig calldata cfg) internal view {
        if (key == address(0) || key == owner || key == address(this) || key == guardian) revert BadAgent();
        if (cfg.perTradeUsd > cfg.perDayUsd || cfg.perDayUsd > cfg.perWeekUsd) revert BadAgent();
        if (cfg.label == bytes32(0)) revert BadAgent();
    }

    function _setAgentTokens(address key, address[] calldata tokens, bool allowed) internal {
        for (uint256 i; i < tokens.length; ++i) agentToken[key][tokens[i]] = allowed;
        emit AgentTokens(key, tokens, allowed);
    }

    // ---------------------------------------------------------------- trading

    /// @notice The one thing an agent key can do: ask for a swap. It runs when every rule passes and is refused with a
    ///         named error otherwise. Returns what reached the account.
    function trade(TradeParams calldata p) external lock returns (uint256 out, uint256 queuedId) {
        return _trade(msg.sender, p);
    }

    function _trade(address key, TradeParams calldata p) internal returns (uint256 out, uint256 queuedId) {
        (uint8 code, uint256 usd) = _check(key, p);
        if (code == QUEUE) {
            if (_rules.approvalTtlSeconds == 0) revert OverLimit();
            return (0, _enqueue(key, p, usd));
        }
        if (code != OK) _refuse(code);
        out = _execute(key, p, usd);
    }

    // ---------------------------------------------------------------- the approval queue

    function _enqueue(address key, TradeParams calldata p, uint256 usd) internal returns (uint256 id) {
        // drop entries that are no longer waiting
        uint256 n = _open.length;
        for (uint256 i = n; i > 0; --i) {
            QueuedTrade storage q = _queue[_open[i - 1]];
            if (q.status != 1 || block.timestamp >= q.expiresAt) {
                _open[i - 1] = _open[_open.length - 1];
                _open.pop();
            }
        }
        if (_open.length >= MAX_WAITING) revert QueueFull();
        id = ++queueCount;
        uint64 exp = uint64(block.timestamp + _rules.approvalTtlSeconds);
        QueuedTrade storage e = _queue[id];
        e.agent = key;
        e.createdAt = uint64(block.timestamp);
        e.expiresAt = exp;
        e.status = 1;
        e.usdValue = usd;
        e.trade = p;
        _open.push(id);
        emit Queued(id, key, p.tokenIn, p.tokenOut, p.amountIn, p.minOut, usd, exp, p.reason);
    }

    /// @notice Runs a waiting trade now. The value limits do not apply (the owner said yes); everything else does, with
    ///         the minimum output the owner gives.
    function approveQueued(uint256 id, uint256 minOut) external onlyOwner lock returns (uint256 out) {
        QueuedTrade storage q = _queue[id];
        if (q.status != 1 || block.timestamp >= q.expiresAt) revert NotWaiting();
        if (frozen) revert IsFrozen();
        q.status = 2;
        TradeParams memory p = q.trade;
        p.minOut = minOut;
        uint8 t = _tokenCode(q.agent, true, p.tokenIn);
        if (t == OK) t = _tokenCode(q.agent, true, p.tokenOut);
        if (t != OK) _refuse(t);
        (uint8 code, uint256 usd) = _priceCheck(p, _rules.maxSlippageBps);
        if (code != OK) _refuse(code);
        out = _execute(q.agent, p, usd);
        emit QueueApproved(id, out);
    }

    function declineQueued(uint256 id) external onlyOwner lock {
        QueuedTrade storage q = _queue[id];
        if (q.status != 1) revert NotWaiting();
        q.status = 3;
        emit QueueDeclined(id);
    }

    function queued(uint256 id) external view returns (QueuedTrade memory) {
        return _queue[id];
    }

    /// @notice Ids that were waiting at the last queue write; read each with queued() and skip expired ones.
    function openIds() external view returns (uint256[] memory) {
        return _open;
    }

    /// @dev The swap itself: exact approval to the router, the router pays the output back here, the approval goes
    ///      back to zero, and the balances say what really happened.
    function _execute(address key, TradeParams memory p, uint256 usd) internal returns (uint256 out) {
        address tin = p.tokenIn;
        address tout = p.tokenOut;
        Rules memory r = _rules;
        if (r.lossFreezeBps > 0 && (lossWindowStart == 0 || block.timestamp >= uint256(lossWindowStart) + r.lossWindowSeconds)) {
            lossWindowStart = uint64(block.timestamp);
            lossBaseline = value();
        }
        if (tin == address(0)) _haveNative(p.amountIn);
        uint256 inBefore = _bal(tin);
        uint256 outBefore = _bal(tout);
        if (tin == address(0)) {
            router.swap{value: p.amountIn}(tin, tout, p.amountIn, p.minOut, abi.encode(p.route));
        } else {
            tin.forceApprove(address(router), p.amountIn);
            router.swap(tin, tout, p.amountIn, p.minOut, abi.encode(p.route));
            tin.forceApprove(address(router), 0);
        }
        uint256 inAfter = _bal(tin);
        out = _bal(tout) - outBefore;
        if (inBefore - inAfter > p.amountIn) revert Overspent();
        if (out < p.minOut) revert TooLittleOut();
        if (tout != address(0) && registry.kindOf(tout) == 0) _sellCheck(p, out, inBefore - inAfter);
        _cost(tin, tout, inBefore, inBefore - inAfter, usd);
        AgentState storage a = _agents[key];
        a.lastTradeAt = uint64(block.timestamp);
        _spend(a, usd);
        emit Traded(key, tin, tout, p.amountIn, out, usd, p.route.venue, p.route.pool, p.reason);
        _autoFreeze(r);
    }

    // ---------------------------------------------------------------- what the account holds and is worth

    /// @notice Dollars (6 decimals): ETH native and wrapped, USDG, every other held token at its price, and unpriced tokens at
    ///         what they cost. A price that cannot be read counts as zero.
    function value() public view returns (uint256 v) {
        address w = registry.weth();
        address u = registry.usdg();
        (uint256 e,) = registry.valueOf(address(0), ethBalance());
        (uint256 d,) = registry.valueOf(u, u.balanceOf(address(this)));
        v = e + d;
        for (uint256 i; i < _held.length; ++i) {
            address t = _held[i];
            if (t == w || t == u) continue;
            uint256 b = t.balanceOf(address(this));
            if (b == 0) continue;
            (uint256 tv, bool priced) = registry.valueOf(t, b);
            v += priced ? tv : costUsd[t];
        }
    }

    function held() external view returns (address[] memory) {
        return _held;
    }

    function _hold(address t, bool strict) internal {
        if (t == address(0) || isHeld[t]) return;
        if (_held.length >= MAX_HELD) {
            if (strict) revert TooManyTokens();
            return;
        }
        isHeld[t] = true;
        _held.push(t);
    }

    /// @dev What an unpriced token cost: up by the trade's value on a buy, down in proportion on a sale.
    function _cost(address tin, address tout, uint256 inBefore, uint256 spent, uint256 usd) internal {
        _hold(tout, true);
        if (tout != address(0) && registry.kindOf(tout) == 0) costUsd[tout] += usd;
        if (tin != address(0) && registry.kindOf(tin) == 0 && inBefore > 0) {
            uint256 c = costUsd[tin];
            costUsd[tin] = c - HelmRules.mulDiv(c, spent, inBefore);
        }
    }

    /// @dev Freezes after a trade that took the account's value too far below the loss window's start, or that came
    ///      too fast after the others.
    function _autoFreeze(Rules memory r) internal {
        if (r.fastTrades > 0) {
            if (fastWindowStart == 0 || block.timestamp >= uint256(fastWindowStart) + r.fastWindowSeconds) {
                fastWindowStart = uint64(block.timestamp);
                fastCount = 0;
            }
            fastCount += 1;
            if (fastCount > r.fastTrades) _freeze(address(this), FREEZE_FAST);
        }
        if (r.lossFreezeBps > 0 && lossBaseline > 0) {
            if (value() * 10_000 < lossBaseline * (10_000 - uint256(r.lossFreezeBps))) _freeze(address(this), FREEZE_LOSS);
        }
    }

    /// @dev The on-chain honeypot guard (docs/specs/safety.md): sell everything just bought back through the same venue
    ///      inside a call that always reverts, and refuse the buy when that sale fails or loses too much.
    function _sellCheck(TradeParams memory p, uint256 bought, uint256 paid) internal {
        uint256 back;
        try this.probeSell(p.tokenOut, p.tokenIn, bought, p.route) {
            revert SellCheckFailed();
        } catch (bytes memory err) {
            if (err.length != 36 || bytes4(err) != ProbeResult.selector) revert SellCheckFailed();
            assembly ("memory-safe") {
                back := mload(add(err, 36))
            }
        }
        if (back * 10_000 < paid * (10_000 - uint256(_rules.maxSellLossBps))) revert SellCheckFailed();
    }

    /// @notice Only this account calls it, from the sell check. It always reverts, so nothing it does is kept.
    function probeSell(address tokenIn, address tokenOut, uint256 amount, Route calldata route) external {
        if (msg.sender != address(this)) revert NotOwner();
        uint256 before = _bal(tokenOut);
        tokenIn.forceApprove(address(router), amount);
        router.swap(tokenIn, tokenOut, amount, 0, abi.encode(route));
        revert ProbeResult(_bal(tokenOut) - before);
    }

    function _bal(address t) internal view returns (uint256) {
        return t == address(0) ? address(this).balance : t.balanceOf(address(this));
    }

    // ---------------------------------------------------------------- the rule check

    /// @notice What the account would do with this trade from this agent right now: OK, QUEUE or a refusal code, and
    ///         the trade's dollar value. Free to call; the SDK and practice mode use it.
    function check(address key, TradeParams calldata p) external view returns (uint8 code, uint256 usd) {
        return _check(key, p);
    }

    function _check(address key, TradeParams calldata p) internal view returns (uint8, uint256) {
        if (frozen) return (R_FROZEN, 0);
        AgentState storage a = _agents[key];
        if (!a.active) return (R_NOT_AGENT, 0);
        if (a.cfg.expiresAt != 0 && block.timestamp >= a.cfg.expiresAt) return (R_AGENT_EXPIRED, 0);
        if (block.timestamp > p.deadline) return (R_EXPIRED, 0);
        if (p.tokenIn == p.tokenOut || p.amountIn == 0) return (R_BAD_TRADE, 0);
        address w = registry.weth();
        // ETH and WETH are one asset: a trade between them is no trade
        if ((p.tokenIn == address(0) || p.tokenIn == w) && (p.tokenOut == address(0) || p.tokenOut == w)) return (R_BAD_TRADE, 0);
        uint8 t = _tokenCode(key, a.cfg.allTokens, p.tokenIn);
        if (t == OK) t = _tokenCode(key, a.cfg.allTokens, p.tokenOut);
        if (t != OK) return (t, 0);
        // a buy of a token that is not a known stock or quote needs a venue the sell check can sell back through
        if (p.route.venue == Venue.AGGREGATOR && p.tokenOut != address(0) && registry.kindOf(p.tokenOut) == 0) {
            return (R_BAD_TRADE, 0);
        }
        Rules memory r = _rules;
        if (!HelmRules.inHours(r, block.timestamp)) return (R_HOURS, 0);
        if (a.lastTradeAt != 0 && block.timestamp < uint256(a.lastTradeAt) + r.minGapSeconds) return (R_TOO_SOON, 0);
        (uint8 code, uint256 usd) = _priceCheck(p, r.maxSlippageBps);
        if (code != OK) return (code, usd);
        return (_overLimit(a, r, usd) ? QUEUE : OK, usd);
    }

    /// @dev ETH, WETH and USDG are always allowed (for every agent too); stocks when the rules say so; Pons tokens when the rules say so;
    ///      custom tokens when listed. Anything not a known stock or quote is checked for a copied stock symbol.
    function _tokenCode(address key, bool allTokens, address token) internal view returns (uint8) {
        uint8 kind = token == address(0) ? 1 : registry.kindOf(token);
        if (kind == 1) return OK;
        if (!allTokens && !agentToken[key][token]) return R_TOKEN;
        if (kind == 2) return _rules.allowStocks ? OK : R_TOKEN;
        if (registry.isFake(token)) return R_FAKE;
        if (listed[token]) return OK;
        if (_rules.allowPons && registry.isPons(token)) return OK;
        return R_TOKEN;
    }

    function _priceCheck(TradeParams memory p, uint16 maxSlippageBps) internal view returns (uint8, uint256 usd) {
        (uint256 pIn, uint8 dIn, bool okIn) = registry.priceOf(p.tokenIn);
        (uint256 pOut, uint8 dOut, bool okOut) = registry.priceOf(p.tokenOut);
        if (okIn) usd = HelmRules.mulDiv(p.amountIn, pIn, 10 ** (uint256(dIn) + 2));
        else if (okOut) usd = HelmRules.mulDiv(p.minOut, pOut, 10 ** (uint256(dOut) + 2));
        else return (R_UNPRICED, 0);
        if (okIn && okOut) {
            uint256 fair = HelmRules.fairOut(p.amountIn, pIn, dIn, pOut, dOut);
            if (!HelmRules.slippageOk(p.minOut, fair, maxSlippageBps)) return (R_SLIPPAGE, usd);
        } else if (p.minOut == 0) {
            return (R_SLIPPAGE, usd);
        }
        return (OK, usd);
    }

    function _overLimit(AgentState storage a, Rules memory r, uint256 usd) internal view returns (bool) {
        uint64 d = HelmRules.dayIndex(block.timestamp);
        uint64 w = HelmRules.weekIndex(block.timestamp);
        if (usd > a.cfg.perTradeUsd || usd > r.perTradeUsd) return true;
        if (usd + HelmRules.used(a.dayIndex, a.daySpent, d) > a.cfg.perDayUsd) return true;
        if (usd + HelmRules.used(a.weekIndex, a.weekSpent, w) > a.cfg.perWeekUsd) return true;
        if (usd + HelmRules.used(dayIndex, daySpent, d) > r.perDayUsd) return true;
        if (usd + HelmRules.used(weekIndex, weekSpent, w) > r.perWeekUsd) return true;
        return false;
    }

    /// @dev Counts a trade toward the agent's and the account's day and week totals.
    function _spend(AgentState storage a, uint256 usd) internal {
        uint64 d = HelmRules.dayIndex(block.timestamp);
        uint64 w = HelmRules.weekIndex(block.timestamp);
        uint64 u = usd > type(uint64).max / 4 ? type(uint64).max / 4 : uint64(usd);
        a.daySpent = HelmRules.used(a.dayIndex, a.daySpent, d) + u;
        a.dayIndex = d;
        a.weekSpent = HelmRules.used(a.weekIndex, a.weekSpent, w) + u;
        a.weekIndex = w;
        daySpent = HelmRules.used(dayIndex, daySpent, d) + u;
        dayIndex = d;
        weekSpent = HelmRules.used(weekIndex, weekSpent, w) + u;
        weekIndex = w;
    }

    function _refuse(uint8 code) internal pure {
        if (code == R_FROZEN) revert IsFrozen();
        if (code == R_NOT_AGENT) revert NotAgent();
        if (code == R_AGENT_EXPIRED) revert AgentExpired();
        if (code == R_EXPIRED) revert Expired();
        if (code == R_TOKEN) revert TokenNotAllowed();
        if (code == R_FAKE) revert FakeToken();
        if (code == R_HOURS) revert OutsideHours();
        if (code == R_TOO_SOON) revert TooSoon();
        if (code == R_UNPRICED) revert Unpriced();
        if (code == R_SLIPPAGE) revert SlippageTooWide();
        if (code == R_OVER_LIMIT) revert OverLimit();
        revert BadTrade();
    }

    // ---------------------------------------------------------------- rules and freeze

    function rules() external view returns (Rules memory) {
        return _rules;
    }

    function setRules(Rules calldata r) external onlyOwner lock {
        _setRules(r);
    }

    /// @notice The owner or the guardian stops every agent at once.
    function freeze() external lock {
        if (msg.sender == owner) _freeze(msg.sender, FREEZE_OWNER);
        else if (msg.sender == guardian && guardian != address(0)) _freeze(msg.sender, FREEZE_GUARDIAN);
        else revert NotOwner();
    }

    /// @notice Sets or clears the guardian. A guardian can freeze, nothing else.
    function setGuardian(address g) external onlyOwner lock {
        if (g == owner || g == address(this) || _agents[g].active) revert BadAgent();
        guardian = g;
        emit GuardianChanged(g);
    }

    function unfreeze() external onlyOwner lock {
        frozen = false;
        frozenReason = 0;
        lossWindowStart = 0;
        fastWindowStart = 0;
        fastCount = 0;
        emit Unfrozen();
    }

    function _freeze(address by, uint8 reason) internal {
        if (frozen) return;
        frozen = true;
        frozenReason = reason;
        emit Frozen(by, reason);
    }

    function _setRules(Rules memory r) internal {
        if (r.maxSlippageBps > 5000 || r.startMinute >= 1440 || r.endMinute >= 1440 || r.weekdays >= 128) revert BadRules();
        if (r.lossFreezeBps > 10_000 || r.maxSellLossBps > 10_000) revert BadRules();
        if (r.perTradeUsd > r.perDayUsd || r.perDayUsd > r.perWeekUsd) revert BadRules();
        _rules = r;
        emit RulesChanged(r);
    }
}
