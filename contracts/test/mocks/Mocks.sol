// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

contract MockToken {
    string public name;
    string public symbol;
    uint8 public decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    constructor(string memory n, string memory s, uint8 d) {
        name = n;
        symbol = s;
        decimals = d;
    }

    function mint(address to, uint256 v) external {
        balanceOf[to] += v;
        totalSupply += v;
        emit Transfer(address(0), to, v);
    }

    function burn(uint256 v) external {
        balanceOf[msg.sender] -= v;
        totalSupply -= v;
        emit Transfer(msg.sender, address(0), v);
    }

    function approve(address s, uint256 v) external virtual returns (bool) {
        allowance[msg.sender][s] = v;
        emit Approval(msg.sender, s, v);
        return true;
    }

    function transfer(address to, uint256 v) external returns (bool) {
        _move(msg.sender, to, v);
        return true;
    }

    function transferFrom(address from, address to, uint256 v) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) {
            require(a >= v, "allowance");
            allowance[from][msg.sender] = a - v;
        }
        _move(from, to, v);
        return true;
    }

    function _move(address from, address to, uint256 v) internal virtual {
        require(balanceOf[from] >= v, "balance");
        balanceOf[from] -= v;
        balanceOf[to] += v;
        emit Transfer(from, to, v);
    }
}

/// @notice A token anyone can buy but only its deployer can sell: every transfer into a pool from anybody else fails.
contract HoneyToken is MockToken {
    address public immutable dev;
    mapping(address => bool) public isPool;

    constructor() MockToken("Honey", "HONEY", 18) {
        dev = msg.sender;
    }

    function setPool(address p) external {
        isPool[p] = true;
    }

    function _move(address from, address to, uint256 v) internal override {
        if (isPool[to] && from != dev) revert("no selling");
        super._move(from, to, v);
    }
}

/// @notice Takes a 50% fee on every transfer into a pool: sells lose half.
contract TaxToken is MockToken {
    mapping(address => bool) public isPool;

    constructor() MockToken("Taxed", "TAXD", 18) {}

    function setPool(address p) external {
        isPool[p] = true;
    }

    function _move(address from, address to, uint256 v) internal override {
        if (isPool[to] && from != address(this)) {
            uint256 fee = v / 2;
            super._move(from, address(this), fee);
            v -= fee;
        }
        super._move(from, to, v);
    }
}

/// @notice USDT style: approve from one non-zero allowance to another fails.
contract StrictApproveToken is MockToken {
    constructor() MockToken("Strict", "STRICT", 6) {}

    function approve(address s, uint256 v) external override returns (bool) {
        require(v == 0 || allowance[msg.sender][s] == 0, "approve to zero first");
        allowance[msg.sender][s] = v;
        return true;
    }
}

/// @notice A token whose transfer calls back into a target during the transfer (a reentrancy attempt).
contract HookToken is MockToken {
    address public hookTarget;
    bytes public hookData;
    bool public lastHookOk;

    constructor() MockToken("Hook", "HOOK", 18) {}

    function setHook(address t, bytes calldata d) external {
        hookTarget = t;
        hookData = d;
    }

    function _move(address from, address to, uint256 v) internal override {
        super._move(from, to, v);
        if (hookTarget != address(0)) {
            address t = hookTarget;
            hookTarget = address(0);
            (lastHookOk,) = t.call(hookData);
            hookTarget = t;
        }
    }
}

contract MockWETH is MockToken {
    constructor() MockToken("Wrapped Ether", "WETH", 18) {}

    function deposit() external payable {
        balanceOf[msg.sender] += msg.value;
        totalSupply += msg.value;
    }

    function withdraw(uint256 v) external {
        balanceOf[msg.sender] -= v;
        totalSupply -= v;
        (bool ok,) = msg.sender.call{value: v}("");
        require(ok, "eth");
    }

    receive() external payable {
        balanceOf[msg.sender] += msg.value;
        totalSupply += msg.value;
    }
}

contract MockFeed {
    int256 public answer;
    uint256 public updatedAt;
    bool public broken;

    constructor(int256 a) {
        answer = a;
        updatedAt = block.timestamp;
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function set(int256 a) external {
        answer = a;
        updatedAt = block.timestamp;
    }

    function setAt(int256 a, uint256 at) external {
        answer = a;
        updatedAt = at;
    }

    function breakIt(bool b) external {
        broken = b;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        require(!broken, "broken");
        return (1, answer, updatedAt, updatedAt, 1);
    }
}

interface IERC20Like {
    function balanceOf(address) external view returns (uint256);
    function transfer(address, uint256) external returns (bool);
}

/// @notice A Uniswap v2 pair: constant product, 0.3% fee, optimistic transfer out and the K check on balances.
contract MockV2Pair {
    address public token0;
    address public token1;
    uint112 internal r0;
    uint112 internal r1;

    constructor(address a, address b) {
        (token0, token1) = a < b ? (a, b) : (b, a);
    }

    function getReserves() external view returns (uint112, uint112, uint32) {
        return (r0, r1, 0);
    }

    function sync() public {
        r0 = uint112(IERC20Like(token0).balanceOf(address(this)));
        r1 = uint112(IERC20Like(token1).balanceOf(address(this)));
    }

    function swap(uint256 o0, uint256 o1, address to, bytes calldata) external {
        require(o0 > 0 || o1 > 0, "out");
        require(o0 < r0 && o1 < r1, "liquidity");
        if (o0 > 0) IERC20Like(token0).transfer(to, o0);
        if (o1 > 0) IERC20Like(token1).transfer(to, o1);
        uint256 b0 = IERC20Like(token0).balanceOf(address(this));
        uint256 b1 = IERC20Like(token1).balanceOf(address(this));
        uint256 in0 = b0 > r0 - o0 ? b0 - (r0 - o0) : 0;
        uint256 in1 = b1 > r1 - o1 ? b1 - (r1 - o1) : 0;
        require(in0 > 0 || in1 > 0, "in");
        require((b0 * 1000 - in0 * 3) * (b1 * 1000 - in1 * 3) >= uint256(r0) * r1 * 1_000_000, "K");
        r0 = uint112(b0);
        r1 = uint112(b1);
    }
}

contract MockV2Factory {
    mapping(address => mapping(address => address)) public getPair;

    function createPair(address a, address b) external returns (address p) {
        p = address(new MockV2Pair(a, b));
        getPair[a][b] = p;
        getPair[b][a] = p;
    }
}

/// @notice Answers getLaunchedToken like the Pons factory, for tokens the test says were launched.
contract MockPons {
    struct Launch {
        address token;
        address curve;
        address deployer;
        address creatorFeeRecipient;
        address pairToken;
        uint256 graduationThreshold;
        uint24 poolFee;
        int24 tickSpacing;
        uint16 creatorTaxBps;
        bool buybackEnabled;
        uint8 phase;
        uint256 sweptQuote;
        uint256 sweptTokens;
        uint256 sweptAt;
        bool exists;
    }

    mapping(address => Launch) internal _l;
    address public memeHook = address(0x4444000000000000000000000000000000000044);

    function launched(address token, address curve) external {
        Launch storage l = _l[token];
        l.token = token;
        l.curve = curve;
        l.exists = true;
    }

    function getLaunchedToken(address token) external view returns (Launch memory) {
        return _l[token];
    }
}
