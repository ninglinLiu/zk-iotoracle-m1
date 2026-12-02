// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

interface ISP1Verifier {
    function verifyProof(bytes32 programVKey, bytes calldata publicValues, bytes calldata proofBytes) external view;
}

contract IoTOracle {
    error Unauthorised();
    error InvalidRegistration();
    error Unregistered();
    error AlreadyFinal();
    error WrongBinding();
    error Expired();
    error InvalidOutput();

    struct Statement {
        uint8 kind;
        bytes32 task;
        bytes32 root;
        uint64 snapshotId;
        uint16 slots;
        int64 payload;
        uint16 coverage;
        uint64 chainId;
        address contractAddress;
        uint64 nonce;
    }

    struct Registration {
        bytes32 task;
        bytes32 root;
        uint64 snapshotId;
        uint64 deadline;
        uint8 outcome;
    }

    address private immutable registrar;
    ISP1Verifier private immutable verifier;
    bytes32 public immutable programVKey;
    mapping(uint64 => Registration) public registrations;
    mapping(uint64 => int64) public numericResults;
    mapping(uint64 => uint16) public missingSlots;

    event NumericAccepted(uint64 indexed nonce, uint64 indexed snapshotId, int64 meanMilliC);
    event SourceMissingAccepted(uint64 indexed nonce, uint64 indexed snapshotId, uint16 slot);

    constructor(ISP1Verifier verifier_, bytes32 programVKey_) {
        if (address(verifier_).code.length == 0 || programVKey_ == bytes32(0)) revert InvalidRegistration();
        registrar = msg.sender;
        verifier = verifier_;
        programVKey = programVKey_;
    }

    function register(uint64 nonce, bytes32 task, bytes32 root, uint64 snapshotId, uint64 deadline) external {
        if (msg.sender != registrar) revert Unauthorised();
        if (nonce == 0 || task == bytes32(0) || root == bytes32(0) || deadline <= block.timestamp
            || registrations[nonce].task != bytes32(0)) revert InvalidRegistration();
        registrations[nonce] = Registration(task, root, snapshotId, deadline, 0);
    }

    function submit(bytes calldata publicValues, bytes calldata proof) external {
        if (publicValues.length != 320) revert InvalidOutput();
        Statement memory claim = abi.decode(publicValues, (Statement));
        Registration storage record = registrations[claim.nonce];
        if (record.task == bytes32(0)) revert Unregistered();
        if (record.outcome != 0) revert AlreadyFinal();
        if (block.timestamp >= record.deadline) revert Expired();
        if (claim.chainId != block.chainid || claim.contractAddress != address(this)
            || claim.task != record.task || claim.root != record.root
            || claim.snapshotId != record.snapshotId || claim.slots != 64) revert WrongBinding();
        if (claim.kind == 1) {
            if (claim.coverage != claim.slots) revert InvalidOutput();
        } else if (claim.kind == 2) {
            if (claim.coverage != 0 || claim.payload < 0 || uint64(claim.payload) >= claim.slots) revert InvalidOutput();
        } else {
            revert InvalidOutput();
        }
        verifier.verifyProof(programVKey, publicValues, proof);
        record.outcome = claim.kind;
        if (claim.kind == 1) {
            numericResults[claim.nonce] = claim.payload;
            emit NumericAccepted(claim.nonce, claim.snapshotId, claim.payload);
        } else {
            missingSlots[claim.nonce] = uint16(uint64(claim.payload));
            emit SourceMissingAccepted(claim.nonce, claim.snapshotId, uint16(uint64(claim.payload)));
        }
    }
}
