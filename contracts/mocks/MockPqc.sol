// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @dev Test-only stand-in for the QoreChain `pqcKeyStatus` precompile.
///      It answers for one configured account and key, mirroring the real
///      four-value return in chain v3.2.4+.
contract MockPqcKeyStatus {
    address public immutable account;
    bytes public pubkey;
    bool public registered;
    bool public proven;

    constructor(address account_, bytes memory pubkey_, bool registered_, bool proven_) {
        account = account_;
        pubkey = pubkey_;
        registered = registered_;
        proven = proven_;
    }

    function pqcKeyStatus(
        address who
    )
        external
        view
        returns (bool isRegistered, uint8 algorithmId, bytes memory key, bool possessionProven)
    {
        if (who != account) return (false, 0, "", false);
        return (registered, 1, pubkey, proven);
    }
}

/// @dev Test-only stand-in for the QoreChain `pqcVerify` precompile.
///      `setExpected` records one exact (pubkey, signature, message) tuple;
///      `pqcVerify` returns true only for that tuple, so tests prove that the
///      policy contract binds the signature to the digest it computed.
contract MockPqcVerify {
    bytes32 public expectedHash;
    bool public result = true;

    function setExpected(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external {
        expectedHash = keccak256(abi.encode(pubkey, signature, message));
    }

    function setResult(bool value) external {
        result = value;
    }

    function pqcVerify(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external view returns (bool) {
        return result && keccak256(abi.encode(pubkey, signature, message)) == expectedHash;
    }
}
