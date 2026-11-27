// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title QoreGuardPolicy
/// @notice A small, auditable spending account for an autonomous AI agent.
///         The owner funds it, installs an allowlist and caps, and can pause or
///         kill it at any time. The agent can move funds only inside those
///         limits and only with a per-spend instruction that the owner signed
///         with both secp256k1 and ML-DSA-87.
/// @dev On QoreChain testnet the contract verifies the owner's ML-DSA-87
///      signature itself through the `pqcVerify` precompile and reads the
///      owner's registered key through `pqcKeyStatus`. Both precompiles are
///      inactive on mainnet today, so `requireOnChainPqc` exists: when false,
///      the runtime still verifies the ML-DSA-87 signature off chain and the
///      contract enforces the policy limits. See README "Security model".
contract QoreGuardPolicy {
    // ---------------------------------------------------------------------
    // Constants and immutables
    // ---------------------------------------------------------------------

    /// @notice Domain separator for the compact on-chain instruction digest.
    bytes32 public constant INSTRUCTION_DOMAIN = keccak256("QoreGuard.Instruction.v1");

    /// @notice QoreChain EVM precompile: ML-DSA-87 signature verification.
    address public immutable pqcVerify;

    /// @notice QoreChain EVM precompile: an account's registered PQC key.
    address public immutable pqcKeyStatus;

    /// @notice Whether the contract must verify the owner's ML-DSA-87 layer.
    bool public immutable requireOnChainPqc;

    // ---------------------------------------------------------------------
    // Policy state
    // ---------------------------------------------------------------------

    address public owner;
    address public agent;

    bool public paused;
    bool public killed;
    uint64 public expiresAt;

    uint256 public perTxCap;
    uint256 public dailyCap;
    uint32 public maxTxsPerDay;

    /// @dev UTC day index (`block.timestamp / 1 days`) the counters belong to.
    uint256 public dayStart;
    uint256 public spentToday;
    uint32 public txsToday;

    uint256 public spendCount;
    uint256 public totalSpent;

    mapping(address => bool) public allowedRecipient;
    mapping(bytes32 => bool) public instructionUsed;

    bool private _locked;

    // ---------------------------------------------------------------------
    // Events and errors
    // ---------------------------------------------------------------------

    event Funded(address indexed from, uint256 amount, uint256 balance);
    event AgentConfigured(
        address indexed agent,
        uint256 perTxCap,
        uint256 dailyCap,
        uint32 maxTxsPerDay,
        uint64 expiresAt
    );
    event RecipientAllowed(address indexed recipient, bool allowed);
    event SpendExecuted(
        bytes32 indexed taskId,
        bytes32 indexed instructionHash,
        address indexed to,
        uint256 amount,
        uint256 spentToday,
        uint32 txCountToday,
        uint256 spendCount,
        bool pqcVerifiedOnChain
    );
    event Paused(address indexed by);
    event Resumed(address indexed by);
    event Killed(address indexed by);
    event Withdrawn(address indexed to, uint256 amount);

    error NotOwner();
    error NotAgent();
    error ZeroAddress();
    error InvalidPolicy(string reason);
    error PolicyViolation(string reason);
    error TransferFailed();
    error ReentrantCall();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    modifier nonReentrant() {
        if (_locked) revert ReentrantCall();
        _locked = true;
        _;
        _locked = false;
    }

    constructor(
        address agent_,
        uint64 expiresAt_,
        uint256 perTxCap_,
        uint256 dailyCap_,
        uint32 maxTxsPerDay_,
        address pqcVerify_,
        address pqcKeyStatus_,
        bool requireOnChainPqc_
    ) {
        if (agent_ == address(0)) revert ZeroAddress();
        _validatePolicy(expiresAt_, perTxCap_, dailyCap_, maxTxsPerDay_);
        if (requireOnChainPqc_) {
            if (pqcVerify_ == address(0) || pqcKeyStatus_ == address(0)) {
                revert InvalidPolicy("PQC_PRECOMPILE_ADDRESS");
            }
        }

        owner = msg.sender;
        agent = agent_;
        expiresAt = expiresAt_;
        perTxCap = perTxCap_;
        dailyCap = dailyCap_;
        maxTxsPerDay = maxTxsPerDay_;
        pqcVerify = pqcVerify_;
        pqcKeyStatus = pqcKeyStatus_;
        requireOnChainPqc = requireOnChainPqc_;

        emit AgentConfigured(agent_, perTxCap_, dailyCap_, maxTxsPerDay_, expiresAt_);
    }

    // ---------------------------------------------------------------------
    // Owner controls
    // ---------------------------------------------------------------------

    /// @notice Replace the agent and/or the policy bounds. Existing instruction
    ///         digests bind the agent address, so changing the agent invalidates
    ///         any instruction signed for the previous agent.
    function setPolicy(
        address newAgent,
        uint64 newExpiresAt,
        uint256 newPerTxCap,
        uint256 newDailyCap,
        uint32 newMaxTxsPerDay
    ) external onlyOwner {
        if (killed) revert InvalidPolicy("KILLED");
        if (newAgent == address(0)) revert ZeroAddress();
        _validatePolicy(newExpiresAt, newPerTxCap, newDailyCap, newMaxTxsPerDay);

        agent = newAgent;
        expiresAt = newExpiresAt;
        perTxCap = newPerTxCap;
        dailyCap = newDailyCap;
        maxTxsPerDay = newMaxTxsPerDay;

        emit AgentConfigured(newAgent, newPerTxCap, newDailyCap, newMaxTxsPerDay, newExpiresAt);
    }

    /// @notice Add or remove a recipient from the allowlist.
    function setAllowedRecipient(address recipient, bool allowed) external onlyOwner {
        if (killed) revert InvalidPolicy("KILLED");
        if (recipient == address(0)) revert ZeroAddress();
        allowedRecipient[recipient] = allowed;
        emit RecipientAllowed(recipient, allowed);
    }

    /// @notice Stop all agent spending. Owner withdrawals remain available.
    function pause() external onlyOwner {
        if (killed) revert InvalidPolicy("KILLED");
        paused = true;
        emit Paused(msg.sender);
    }

    /// @notice Resume agent spending after a pause.
    function resume() external onlyOwner {
        if (killed) revert InvalidPolicy("KILLED");
        paused = false;
        emit Resumed(msg.sender);
    }

    /// @notice Permanently disable the agent. Cannot be undone.
    function kill() external onlyOwner {
        if (killed) revert InvalidPolicy("ALREADY_KILLED");
        killed = true;
        paused = true;
        emit Killed(msg.sender);
    }

    /// @notice Withdraw QOR from the policy account. The owner may do this at
    ///         any time, including after a kill.
    function withdraw(address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert InvalidPolicy("ZERO_AMOUNT");
        if (address(this).balance < amount) revert PolicyViolation("INSUFFICIENT_BALANCE");
        (bool sent, ) = payable(to).call{value: amount}("");
        if (!sent) revert TransferFailed();
        emit Withdrawn(to, amount);
    }

    // ---------------------------------------------------------------------
    // Agent spending
    // ---------------------------------------------------------------------

    /// @notice Execute one owner-authorized payment inside the policy.
    /// @param to Allowlisted recipient.
    /// @param amount Amount in wei (18-decimal EVM view of QOR).
    /// @param taskId Human task identifier hashed off chain
    ///        (`keccak256(utf8(taskId))`), emitted for reconciliation.
    /// @param instructionHash `keccak256(utf8(canonicalInstructionJson))`.
    /// @param ownerPqSignature ML-DSA-87 signature by the owner over
    ///        `instructionDigest(...)`. Ignored when `requireOnChainPqc` is false.
    function spend(
        address to,
        uint256 amount,
        bytes32 taskId,
        bytes32 instructionHash,
        bytes calldata ownerPqSignature
    ) external onlyAgent nonReentrant {
        (bool ok, string memory reason) = checkSpend(to, amount, taskId, instructionHash, ownerPqSignature);
        if (!ok) revert PolicyViolation(reason);

        (uint256 spent, uint32 count) = _todayTotals();
        dayStart = block.timestamp / 1 days;
        spentToday = spent + amount;
        txsToday = count + 1;
        instructionUsed[instructionHash] = true;
        spendCount += 1;
        totalSpent += amount;

        emit SpendExecuted(
            taskId,
            instructionHash,
            to,
            amount,
            spentToday,
            txsToday,
            spendCount,
            requireOnChainPqc
        );

        (bool sent, ) = payable(to).call{value: amount}("");
        if (!sent) revert TransferFailed();
    }

    /// @notice Pure-ish preview of `spend`, used by the agent before signing and
    ///         by tests to prove that off-chain and on-chain decisions match.
    /// @return ok True when `spend` would succeed at this block.
    /// @return reason Stable reason code; "OK" when ok.
    function checkSpend(
        address to,
        uint256 amount,
        bytes32 taskId,
        bytes32 instructionHash,
        bytes memory ownerPqSignature
    ) public view returns (bool ok, string memory reason) {
        if (killed) return (false, "KILLED");
        if (paused) return (false, "PAUSED");
        if (block.timestamp >= expiresAt) return (false, "EXPIRED");
        if (to == address(0)) return (false, "ZERO_RECIPIENT");
        if (!allowedRecipient[to]) return (false, "RECIPIENT_NOT_ALLOWED");
        if (amount == 0) return (false, "ZERO_AMOUNT");
        if (taskId == bytes32(0)) return (false, "INVALID_TASK");
        if (instructionHash == bytes32(0)) return (false, "INVALID_INSTRUCTION");
        if (instructionUsed[instructionHash]) return (false, "INSTRUCTION_REUSED");
        if (amount > perTxCap) return (false, "PER_TX_CAP");

        (uint256 spent, uint32 count) = _todayTotals();
        if (spent > dailyCap || amount > dailyCap - spent) return (false, "DAILY_CAP");
        if (count >= maxTxsPerDay) return (false, "DAILY_TX_LIMIT");
        if (address(this).balance < amount) return (false, "INSUFFICIENT_BALANCE");

        if (requireOnChainPqc) {
            if (!ownerPqcReady()) return (false, "OWNER_PQ_KEY_NOT_READY");
            if (!_verifyOwnerPq(to, amount, taskId, instructionHash, ownerPqSignature)) {
                return (false, "BAD_OWNER_PQ_SIGNATURE");
            }
        }

        return (true, "OK");
    }

    /// @notice The 32-byte digest the owner's ML-DSA-87 key signs for one spend.
    ///         It binds the chain, policy, current agent, recipient, amount,
    ///         task and the human-readable instruction hash.
    function instructionDigest(
        address to,
        uint256 amount,
        bytes32 taskId,
        bytes32 instructionHash
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encode(
                    INSTRUCTION_DOMAIN,
                    block.chainid,
                    address(this),
                    agent,
                    to,
                    amount,
                    taskId,
                    instructionHash
                )
            );
    }

    /// @notice True when the owner has a registered, possession-proven ML-DSA-87
    ///         key on this chain, or when the on-chain check is disabled.
    function ownerPqcReady() public view returns (bool) {
        if (!requireOnChainPqc) return true;
        (bool registered, , bytes memory pubkey, bool proven) = IQorePQC(pqcKeyStatus).pqcKeyStatus(owner);
        return registered && proven && pubkey.length > 0;
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    /// @notice Remaining daily allowance and transaction count for today.
    function remainingToday() external view returns (uint256 value, uint32 txs) {
        (uint256 spent, uint32 count) = _todayTotals();
        value = spent >= dailyCap ? 0 : dailyCap - spent;
        txs = count >= maxTxsPerDay ? 0 : maxTxsPerDay - count;
    }

    /// @notice Current balance of the policy account.
    function balance() external view returns (uint256) {
        return address(this).balance;
    }

    function version() external pure returns (string memory) {
        return "1.0.0";
    }

    // ---------------------------------------------------------------------
    // Funding
    // ---------------------------------------------------------------------

    receive() external payable {
        _fund();
    }

    function fund() external payable {
        _fund();
    }

    function _fund() internal {
        if (msg.value == 0) revert InvalidPolicy("ZERO_AMOUNT");
        emit Funded(msg.sender, msg.value, address(this).balance);
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    function _todayTotals() internal view returns (uint256 spent, uint32 count) {
        if (block.timestamp / 1 days != dayStart) return (0, 0);
        return (spentToday, txsToday);
    }

    function _validatePolicy(
        uint64 newExpiresAt,
        uint256 newPerTxCap,
        uint256 newDailyCap,
        uint32 newMaxTxsPerDay
    ) internal view {
        if (newExpiresAt <= block.timestamp) revert InvalidPolicy("EXPIRY_IN_PAST");
        if (newPerTxCap == 0) revert InvalidPolicy("ZERO_PER_TX_CAP");
        if (newDailyCap == 0) revert InvalidPolicy("ZERO_DAILY_CAP");
        if (newPerTxCap > newDailyCap) revert InvalidPolicy("PER_TX_ABOVE_DAILY");
        if (newMaxTxsPerDay == 0) revert InvalidPolicy("ZERO_TX_LIMIT");
    }

    function _verifyOwnerPq(
        address to,
        uint256 amount,
        bytes32 taskId,
        bytes32 instructionHash,
        bytes memory ownerPqSignature
    ) internal view returns (bool) {
        if (ownerPqSignature.length == 0) return false;
        (bool registered, , bytes memory pubkey, bool proven) = IQorePQC(pqcKeyStatus).pqcKeyStatus(owner);
        if (!registered || !proven || pubkey.length == 0) return false;
        bytes32 digest = instructionDigest(to, amount, taskId, instructionHash);
        return IQorePQC(pqcVerify).pqcVerify(pubkey, ownerPqSignature, abi.encodePacked(digest));
    }
}

/// @notice The QoreChain PQC precompiles, as documented at
///         https://docs.qorechain.io/developer-guide/evm-precompiles
interface IQorePQC {
    function pqcVerify(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external view returns (bool valid);

    function pqcKeyStatus(
        address account
    )
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}
