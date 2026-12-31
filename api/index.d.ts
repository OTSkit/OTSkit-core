/**
 * Stable identifier of a failure. It is the contract: a code keeps its meaning across minor
 * versions, while `message` is a diagnostic for people and may change in any release.
 *
 * The `OTS_INVALID_ARGUMENT`, `OTS_OUT_OF_RANGE` and `OTS_INTERNAL_ERROR` codes travel on native
 * `TypeError` / `RangeError` / `Error` objects (a wrong call, not a wrong file); every other
 * code travels on an {@link OtsError}. The package exports three classes to catch by:
 * `OtsError` (any of them), `DeserializationError` (bytes that are not a valid proof) and
 * `VerificationError`. Tell the rest apart by `code`, not by class.
 *
 * A minor version may add codes, and the type says so: besides the codes of this version it
 * admits any other `OTS_…` string, so a `switch` over `code` needs a `default` branch.
 */
type OtsErrorCode = KnownCode | (`OTS_${string}` & {});
/** The codes this version raises. Closed, so a misspelt code inside the library does not compile. */
type KnownCode = 'OTS_MALFORMED_DATA' | 'OTS_BAD_MAGIC' | 'OTS_TRUNCATED_STREAM' | 'OTS_DATA_TOO_LONG' | 'OTS_DATA_TOO_SHORT' | 'OTS_TREE_TOO_DEEP' | 'OTS_READ_BUDGET_EXCEEDED' | 'OTS_VARUINT_OVERFLOW' | 'OTS_TRAILING_GARBAGE' | 'OTS_UNKNOWN_OPERATION' | 'OTS_INVALID_URI' | 'OTS_UNSUPPORTED_VERSION' | 'OTS_OP_EXECUTION_FAILED' | 'OTS_MESSAGE_TOO_LONG' | 'OTS_RESULT_TOO_LONG' | 'OTS_VERIFICATION_FAILED' | 'OTS_EMPTY_TIMESTAMP' | 'OTS_MERGE_FAILED' | 'OTS_MERGE_BUDGET_EXCEEDED' | 'OTS_EXPANSION_BUDGET_EXCEEDED' | 'OTS_TIMESTAMP_CYCLE' | 'OTS_EMPTY_MERKLE_TREE' | 'OTS_WEAK_HASH' | 'OTS_INVALID_ARGUMENT' | 'OTS_OUT_OF_RANGE' | 'OTS_INTERNAL_ERROR';
/**
 * Base of every error class of this library. `name` and `code` are written out as literals in
 * each class, so they survive a minifier that renames the classes.
 *
 * `import` and `require()` load the same copy of the package, so `instanceof` works between
 * them. Two installed copies (two versions, or one bundled twice) are still different classes;
 * `error.code` works across copies.
 */
declare abstract class OtsError extends Error {
    abstract readonly name: string;
    abstract readonly code: OtsErrorCode;
}
/** Base of all errors raised while deserializing the OTS binary format. */
declare class DeserializationError extends OtsError {
    readonly name: string;
    readonly code: OtsErrorCode;
}
/** Failure verifying an attestation against a block header. Not a parsing error. */
declare class VerificationError extends OtsError {
    readonly name = "VerificationError";
    readonly code = "OTS_VERIFICATION_FAILED";
}

/**
 * What the eight operations share: one step of the proof tree, which takes a message and
 * produces a result. Not exported by the package: the operations are the eight the format
 * defines ({@link Op}), all frozen values, and a tree refuses any other object.
 */
declare abstract class OpBase {
    /** Makes the type nominal: an object that merely has these members is not an operation for the compiler. */
    private readonly nominal;
    abstract readonly tag: number;
    abstract readonly tagName: string;
    /** Applies the operation. Throws when the message or the result exceed the limits. */
    abstract call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
    /** Structural equality with another operation. */
    abstract equals(other: OpBase): boolean;
}
/** Operations that take one argument (append/prepend). */
declare abstract class OpBinary extends OpBase {
    #private;
    constructor(arg: Uint8Array);
    /** The argument (a copy: writing into it does not change the operation). */
    get arg(): Uint8Array<ArrayBuffer>;
}
/** Appends a suffix (arg) to the message. */
declare class OpAppend extends OpBinary {
    static readonly TAG = 240;
    readonly tag = 240;
    readonly tagName = "append";
    constructor(arg: Uint8Array);
    call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
    equals(other: OpBase): boolean;
}
/** Prepends a prefix (arg) to the message. */
declare class OpPrepend extends OpBinary {
    static readonly TAG = 241;
    readonly tag = 241;
    readonly tagName = "prepend";
    constructor(arg: Uint8Array);
    call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
    equals(other: OpBase): boolean;
}
/** Operations that take no argument. */
declare abstract class OpUnary extends OpBase {
}
/** Reverses the byte order of the message. */
declare class OpReverse extends OpUnary {
    static readonly TAG = 242;
    readonly tag = 242;
    readonly tagName = "reverse";
    constructor();
    call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
    equals(other: OpBase): boolean;
}
/** Converts the message into its ASCII hex representation. */
declare class OpHexlify extends OpUnary {
    static readonly TAG = 243;
    readonly tag = 243;
    readonly tagName = "hexlify";
    constructor();
    call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
    equals(other: OpBase): boolean;
}
/** Cryptographic operation: fixed-size output, always <= MAX_RESULT_LENGTH. */
declare abstract class CryptOp extends OpUnary {
    abstract readonly digestLength: number;
}
declare class OpSHA1 extends CryptOp {
    static readonly TAG = 2;
    readonly tag = 2;
    readonly tagName = "sha1";
    readonly digestLength = 20;
    constructor();
    call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
    equals(other: OpBase): boolean;
}
declare class OpRIPEMD160 extends CryptOp {
    static readonly TAG = 3;
    readonly tag = 3;
    readonly tagName = "ripemd160";
    readonly digestLength = 20;
    constructor();
    call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
    equals(other: OpBase): boolean;
}
declare class OpSHA256 extends CryptOp {
    static readonly TAG = 8;
    readonly tag = 8;
    readonly tagName = "sha256";
    readonly digestLength = 32;
    constructor();
    call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
    equals(other: OpBase): boolean;
}
/**
 * Original Keccak-256 (the Ethereum one, not SHA3-256). A tree operation only: it is
 * not a `CryptOp`, so it cannot be the file hash of a `.ots` (as in python-opentimestamps).
 */
declare class OpKECCAK256 extends OpUnary {
    static readonly TAG = 103;
    readonly tag = 103;
    readonly tagName = "keccak256";
    constructor();
    call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
    equals(other: OpBase): boolean;
}
/** The three operations a `.ots` file may name as the hash of the file it stamps. */
type FileHashOp = OpSHA1 | OpRIPEMD160 | OpSHA256;
/**
 * Any of the eight operations of the format. `tagName` (or `tag`) tells them apart, so a
 * `switch` over it reaches `arg` or `digestLength` and can be checked for completeness.
 */
type Op = OpAppend | OpPrepend | OpReverse | OpHexlify | OpSHA1 | OpRIPEMD160 | OpSHA256 | OpKECCAK256;

/** Commitment registered on a remote calendar; the URI is kept to complete it later. */
interface PendingAttestation {
    readonly kind: 'pending';
    readonly tag: Uint8Array;
    /** Validated ASCII view of the URI. */
    readonly uri: string;
    /** Original URI bytes (canonical for serialization). */
    readonly uriBytes: Uint8Array;
}
/** The commitment is the merkleroot of the Bitcoin block header at this height. */
interface BitcoinAttestation {
    readonly kind: 'bitcoin';
    readonly tag: Uint8Array;
    readonly height: number;
}
/** Same as Bitcoin, on the Litecoin chain. */
interface LitecoinAttestation {
    readonly kind: 'litecoin';
    readonly tag: Uint8Array;
    readonly height: number;
}
/** Unrecognized tag; tag and payload are preserved opaquely for exact round-trips. */
interface UnknownAttestation {
    readonly kind: 'unknown';
    readonly tag: Uint8Array;
    readonly payload: Uint8Array;
}
type Attestation = PendingAttestation | BitcoinAttestation | LitecoinAttestation | UnknownAttestation;
/** Creates a PendingAttestation, validating the URI. `uriBytes` derive from `uri` (UTF-8/ASCII). */
declare function makePending(uri: string): PendingAttestation;
declare function makeBitcoin(height: number): BitcoinAttestation;
declare function makeLitecoin(height: number): LitecoinAttestation;
declare function makeUnknown(tag: Uint8Array, payload: Uint8Array): UnknownAttestation;
/** Minimal block header needed to verify an attestation. */
interface BlockHeader {
    /**
     * Merkle root as a 64-char hex string, in the display order of Bitcoin APIs: the
     * `merkleroot` of Bitcoin Core's `getblockheader`/`getblock`, the `merkle_root` of Esplora
     * and mempool.space. It is the REVERSE of bytes 36..68 of the raw header.
     */
    readonly merkleroot: string;
    /** Block time in Unix seconds, as its miner declared it: good to the day, not to the second. */
    readonly time: number;
}
/**
 * Verifies a 32-byte digest against the merkle root of a raw block header (80 bytes).
 * The merkle root is extracted from bytes 36..68 in Bitcoin's INTERNAL byte order (the
 * same one the OTS protocol uses internally), which is the REVERSE of the display order
 * of Bitcoin APIs (block explorers, `getblock` RPC). Returns the block time on success: the one the
 * miner declared, good to the day and not to the second.
 */
declare function verifyAgainstRawHeader(digest: Uint8Array, rawHeader: Uint8Array): number;
/**
 * Verifies a 32-byte digest against the merkle root of a block header as a node or block
 * explorer reports it in JSON. `digest` is the attestation message exactly as
 * `allAttestations()` returns it (internal byte order, the one `verifyAgainstRawHeader`
 * takes); `block.merkleroot` is the hex string in display order, and is reversed here.
 * Returns `block.time` on success, which is the time the miner declared; throws `VerificationError` on any mismatch.
 */
declare function verifyAgainstBlockheader(digest: Uint8Array, block: BlockHeader): number;

/** A branch of the tree: one operation and the sub-timestamp of its result. */
interface Branch {
    readonly op: Op;
    readonly stamp: Timestamp;
}
/**
 * Proof tree node: a message (`msg`), its direct attestations and its branches
 * (each branch is an op that transforms `msg` and points at a sub-timestamp).
 */
declare class Timestamp {
    #private;
    constructor(msg: Uint8Array);
    /** The digest of this node (a copy: writing into it does not affect the tree). */
    get msg(): Uint8Array<ArrayBuffer>;
    /**
     * Direct seals over `msg`, as frozen copies: editing one does not affect the tree.
     * Read-only array; use `addAttestation()` to add.
     */
    get attestations(): ReadonlyArray<Attestation>;
    /**
     * Adds an attestation: one a factory made, or a plain object with the same fields.
     * Every field is checked against what the reader accepts; an invalid one is refused.
     * One the node already holds (same tag and content) is not added again.
     * The node keeps its own copy: later changes to `att` do not reach the tree.
     */
    addAttestation(att: Attestation): void;
    /** The digest of this node (a copy: mutating the result does not affect the tree). */
    getDigest(): Uint8Array<ArrayBuffer>;
    /**
     * The branches (op + sub-timestamp) of this node, as a frozen array of frozen pairs.
     * `stamp` is the live sub-timestamp: grow the tree through its methods.
     */
    get branches(): readonly Branch[];
    /**
     * Reads a bare tree, the bytes a calendar answers with. The format does not include the
     * message the tree operates on, so it must be supplied (`initialMsg`) to recompute the
     * results. The tree must take up the whole input: bytes left over are refused.
     * A `.ots` file is read with `DetachedTimestampFile.deserialize`.
     */
    static deserialize(bytes: Uint8Array, initialMsg: Uint8Array): Timestamp;
    /**
     * The bare tree as bytes, without the message it operates on (a `.ots` file is written with
     * `DetachedTimestampFile`). The order is deterministic and does not depend on insertion:
     * attestations first (by tag, then content), then branches (by op tag, then raw argument
     * bytes), as python-opentimestamps writes them. Reading accepts any order, so writing back
     * a tree made by another tool may reorder its siblings. A node that several branches share
     * is written once per path that reaches it. A tree whose bytes would cost more than a read
     * may spend is refused with `OTS_EXPANSION_BUDGET_EXCEEDED`. A tree that cannot be written
     * gives no bytes.
     */
    serializeToBytes(): Uint8Array<ArrayBuffer>;
    /**
     * Adds an op to this node and returns the sub-timestamp of its result.
     * If the op (by content) already exists, returns the existing branch.
     */
    add(op: Op): Timestamp;
    /**
     * Absorbs the attestations and branches of `other` (same `msg`) into this timestamp.
     * If it fails, this tree is left as it was.
     */
    merge(other: Timestamp): void;
    /**
     * All attestations in the tree with their node's msg (no data loss), once per path that
     * reaches them. A tree that costs more than a read may spend is refused with `OTS_EXPANSION_BUDGET_EXCEEDED`.
     */
    allAttestations(): Array<{
        msg: Uint8Array<ArrayBuffer>;
        attestation: Attestation;
    }>;
    /**
     * All attestations in the tree (without the associated msg), once per path that reaches
     * them. A tree that costs more than a read may spend is refused with `OTS_EXPANSION_BUDGET_EXCEEDED`.
     */
    getAttestations(): Attestation[];
    /** True if the tree holds at least one Bitcoin attestation. Checks presence only, not cryptography. */
    hasBitcoinAttestation(): boolean;
    /**
     * The messages of the tree's leaves (nodes with no ops), once per path that reaches them.
     * A tree that costs more than a read may spend is refused with `OTS_EXPANSION_BUDGET_EXCEEDED`.
     */
    allTips(): Uint8Array<ArrayBuffer>[];
    /** Recursive structural equality with another timestamp. */
    equals(other: unknown): boolean;
}

/**
 * Builds a Merkle tree (Merkle-Mountain-Range) from a list of timestamps and
 * returns the root. The input timestamps are mutated in-place: once an
 * attestation is sealed at the root, every leaf holds the full path to it.
 * If the batch fails, every timestamp is left as it was.
 *
 * The pairing algorithm is consensus-critical: do NOT change it. It reproduces
 * the MMR of the original `merkle.js` (each round pairs adjacent elements; an
 * odd leftover passes through untouched to the next round).
 *
 * Throws `OTS_EMPTY_MERKLE_TREE` if the list is empty, and a `TypeError` (`OTS_INVALID_ARGUMENT`)
 * if the argument is not an array of timestamps.
 */
declare function makeMerkleTree(timestamps: readonly Timestamp[]): Timestamp;

/** Explicit opt-in to build a file hashed with SHA-1 or RIPEMD-160. Only the exact `true` counts. */
interface WeakHashOptions {
    readonly allowWeakHashForLegacyInterop?: boolean;
}
/**
 * Detached `.ots` file: holds the timestamp proof of ANOTHER file.
 * Immutable: the hash op and the tree are fixed at construction.
 */
declare class DetachedTimestampFile {
    readonly fileHashOp: FileHashOp;
    readonly timestamp: Timestamp;
    /** SHA-1 and RIPEMD-160 need `{ allowWeakHashForLegacyInterop: true }`; reading a file needs nothing. */
    constructor(fileHashOp: FileHashOp, timestamp: Timestamp, options?: WeakHashOptions);
    /** Digest of the sealed file (defensive copy: mutating it does not affect the object). */
    fileDigest(): Uint8Array<ArrayBuffer>;
    /** The whole `.ots` file as bytes: magic → version → op → digest → tree. */
    serializeToBytes(): Uint8Array<ArrayBuffer>;
    /**
     * Reads a `.ots` file from bytes. Single input type: `Uint8Array` (fail-closed;
     * drops the 4 input types of the original and the `Array.from(ArrayBuffer) → []` bug).
     */
    static deserialize(input: Uint8Array): DetachedTimestampFile;
    /**
     * Creates a new `.ots` by hashing the full content of a file.
     * Requires an explicit `{ allowWeakHashForLegacyInterop: true }` for SHA-1 or RIPEMD-160.
     */
    static fromBytes(fileHashOp: FileHashOp, fileContent: Uint8Array, options?: WeakHashOptions): DetachedTimestampFile;
    /**
     * Creates a new `.ots` from an already-computed file digest.
     * Requires an explicit `{ allowWeakHashForLegacyInterop: true }` for SHA-1 or RIPEMD-160.
     */
    static fromHash(fileHashOp: FileHashOp, fileDigest: Uint8Array, options?: WeakHashOptions): DetachedTimestampFile;
    /** Structural equality with another `.ots` file. */
    equals(other: unknown): boolean;
}

export { DeserializationError, DetachedTimestampFile, OpAppend, OpHexlify, OpKECCAK256, OpPrepend, OpRIPEMD160, OpReverse, OpSHA1, OpSHA256, OtsError, Timestamp, VerificationError, makeBitcoin, makeLitecoin, makeMerkleTree, makePending, makeUnknown, verifyAgainstBlockheader, verifyAgainstRawHeader };
export type { Attestation, BitcoinAttestation, BlockHeader, Branch, FileHashOp, LitecoinAttestation, Op, OtsErrorCode, PendingAttestation, UnknownAttestation, WeakHashOptions };
