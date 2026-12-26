// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title BouncerReceiptRegistry
/// @notice On-chain timestamp anchor for Bouncer verification receipts.
///
/// @dev What this contract IS:
///      A public, append-only log. Anyone can anchor the hash of their own
///      Bouncer receipt (receiptHash) together with the hash of the source
///      that was checked (sourceHash) and the pass/fail verdict. The anchor
///      proves that this exact receipt existed at `anchoredAt` and has not
///      been altered since, because any change would produce a different
///      receiptHash.
///
///      What this contract is NOT:
///      It is NOT an audit, NOT a safety proof, and NOT an endorsement of any
///      token. Anchoring a receipt does not mean the token is safe, honest,
///      or rug-proof. It only timestamps a claim: "this receipt, with this
///      verdict, for this source, existed at this time." Anyone verifying a
///      launch must still re-check the receipt contents against the source
///      and make their own judgement.
///
///      Design notes:
///      - Permissionless: anyone may anchor their own receipt. The `creator`
///        recorded is simply msg.sender of the anchor transaction.
///      - One anchor per receiptHash, forever. Re-anchoring reverts, so a
///        verdict can never be quietly overwritten after the fact.
///      - No owner, no admin, no pause, no withdraw, no upgrade path.
///        The contract holds no funds and has no privileged functions.
///      - `uri` is an optional pointer (e.g. https:// or ipfs://) to the
///        full receipt document. It is stored as given; the contract does
///        not validate it.
contract BouncerReceiptRegistry {
    struct Receipt {
        bytes32 sourceHash;
        bool passed;
        address creator;
        uint64 anchoredAt;
        string uri;
    }

    /// @dev receiptHash => receipt. Existence is tracked by creator != 0,
    ///      since a real anchor always comes from a non-zero msg.sender.
    mapping(bytes32 => Receipt) private _receipts;

    /// @dev All anchored receipt hashes, in anchor order, for enumeration.
    bytes32[] private _receiptHashes;

    /// @notice Emitted once per receipt, at anchor time. Never re-emitted
    ///         for the same receiptHash.
    event ReceiptAnchored(
        bytes32 indexed receiptHash,
        bytes32 sourceHash,
        bool passed,
        address indexed creator,
        string uri
    );

    error AlreadyAnchored(bytes32 receiptHash);
    error IndexOutOfBounds(uint256 index, uint256 total);

    /// @notice Anchor a Bouncer receipt hash on-chain.
    /// @param receiptHash Hash of the full receipt document. Unique key;
    ///        anchoring the same hash twice reverts.
    /// @param sourceHash Hash of the source that was verified.
    /// @param passed The Bouncer verdict recorded in the receipt.
    /// @param uri Optional pointer to the full receipt (may be empty).
    function anchor(
        bytes32 receiptHash,
        bytes32 sourceHash,
        bool passed,
        string calldata uri
    ) external {
        if (_receipts[receiptHash].creator != address(0)) {
            revert AlreadyAnchored(receiptHash);
        }
        _receipts[receiptHash] = Receipt({
            sourceHash: sourceHash,
            passed: passed,
            creator: msg.sender,
            anchoredAt: uint64(block.timestamp),
            uri: uri
        });
        _receiptHashes.push(receiptHash);
        emit ReceiptAnchored(receiptHash, sourceHash, passed, msg.sender, uri);
    }

    /// @notice Read a receipt by its hash.
    /// @return exists False if this receiptHash was never anchored; all
    ///         other fields are then zero/empty.
    function getReceipt(bytes32 receiptHash)
        external
        view
        returns (
            bool exists,
            bytes32 sourceHash,
            bool passed,
            address creator,
            uint64 anchoredAt,
            string memory uri
        )
    {
        Receipt storage r = _receipts[receiptHash];
        if (r.creator == address(0)) {
            return (false, bytes32(0), false, address(0), 0, "");
        }
        return (true, r.sourceHash, r.passed, r.creator, r.anchoredAt, r.uri);
    }

    /// @notice True if this receiptHash has been anchored.
    function isAnchored(bytes32 receiptHash) external view returns (bool) {
        return _receipts[receiptHash].creator != address(0);
    }

    /// @notice Total number of receipts anchored so far.
    function totalAnchored() external view returns (uint256) {
        return _receiptHashes.length;
    }

    /// @notice The receiptHash anchored at position `index` (0-based, in
    ///         anchor order). Reverts if index is out of range.
    function receiptHashAt(uint256 index) external view returns (bytes32) {
        if (index >= _receiptHashes.length) {
            revert IndexOutOfBounds(index, _receiptHashes.length);
        }
        return _receiptHashes[index];
    }
}
