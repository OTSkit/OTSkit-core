// src/errors.ts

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
export type OtsErrorCode = KnownCode | (`OTS_${string}` & {});

/** The codes this version raises. Closed, so a misspelt code inside the library does not compile. */
export type KnownCode =
  | 'OTS_MALFORMED_DATA'
  | 'OTS_BAD_MAGIC'
  | 'OTS_TRUNCATED_STREAM'
  | 'OTS_DATA_TOO_LONG'
  | 'OTS_DATA_TOO_SHORT'
  | 'OTS_TREE_TOO_DEEP'
  | 'OTS_READ_BUDGET_EXCEEDED'
  | 'OTS_VARUINT_OVERFLOW'
  | 'OTS_TRAILING_GARBAGE'
  | 'OTS_UNKNOWN_OPERATION'
  | 'OTS_INVALID_URI'
  | 'OTS_UNSUPPORTED_VERSION'
  | 'OTS_OP_EXECUTION_FAILED'
  | 'OTS_MESSAGE_TOO_LONG'
  | 'OTS_RESULT_TOO_LONG'
  | 'OTS_VERIFICATION_FAILED'
  | 'OTS_EMPTY_TIMESTAMP'
  | 'OTS_MERGE_FAILED'
  | 'OTS_MERGE_BUDGET_EXCEEDED'
  | 'OTS_EXPANSION_BUDGET_EXCEEDED'
  | 'OTS_TIMESTAMP_CYCLE'
  | 'OTS_EMPTY_MERKLE_TREE'
  | 'OTS_WEAK_HASH'
  | 'OTS_INVALID_ARGUMENT'
  | 'OTS_OUT_OF_RANGE'
  | 'OTS_INTERNAL_ERROR';

/**
 * Base of every error class of this library. `name` and `code` are written out as literals in
 * each class, so they survive a minifier that renames the classes.
 *
 * `import` and `require()` load the same copy of the package, so `instanceof` works between
 * them. Two installed copies (two versions, or one bundled twice) are still different classes;
 * `error.code` works across copies.
 */
export abstract class OtsError extends Error {
  abstract override readonly name: string;
  abstract readonly code: OtsErrorCode;
}

/** Base of all errors raised while deserializing the OTS binary format. */
export class DeserializationError extends OtsError {
  override readonly name: string = 'DeserializationError';
  override readonly code: OtsErrorCode = 'OTS_MALFORMED_DATA' satisfies KnownCode;
}

/** The header magic number does not match. */
export class BadMagicError extends DeserializationError {
  override readonly name = 'BadMagicError';
  override readonly code = 'OTS_BAD_MAGIC';
}

/** The stream ended before the expected bytes could be read. */
export class TruncatedStreamError extends DeserializationError {
  override readonly name = 'TruncatedStreamError';
  override readonly code = 'OTS_TRUNCATED_STREAM';
}

/** A field declares more bytes than allowed (DoS defense). */
export class OversizedDataError extends DeserializationError {
  override readonly name = 'OversizedDataError';
  override readonly code = 'OTS_DATA_TOO_LONG';
}

/** A field declares fewer bytes than the minimum. */
export class UndersizedDataError extends DeserializationError {
  override readonly name = 'UndersizedDataError';
  override readonly code = 'OTS_DATA_TOO_SHORT';
}

/** The timestamp tree being read nests deeper than allowed (DoS defense). */
export class TreeTooDeepError extends DeserializationError {
  override readonly name = 'TreeTooDeepError';
  override readonly code = 'OTS_TREE_TOO_DEEP';
}

/** A tree in memory nests deeper than can be written, merged or walked. Not a parsing error. */
export class TimestampTooDeepError extends OtsError {
  override readonly name = 'TimestampTooDeepError';
  override readonly code = 'OTS_TREE_TOO_DEEP';
}

/** Reading the bytes would cost far more memory or work than their size accounts for (DoS defense). */
export class ReadBudgetError extends DeserializationError {
  override readonly name = 'ReadBudgetError';
  override readonly code = 'OTS_READ_BUDGET_EXCEEDED';
}

/** A LEB128 varuint exceeds Number.MAX_SAFE_INTEGER. */
export class VaruintOverflowError extends DeserializationError {
  override readonly name = 'VaruintOverflowError';
  override readonly code = 'OTS_VARUINT_OVERFLOW';
}

/** Bytes remain after deserializing everything expected. */
export class TrailingGarbageError extends DeserializationError {
  override readonly name = 'TrailingGarbageError';
  override readonly code = 'OTS_TRAILING_GARBAGE';
}

/** Unrecognized operation tag while deserializing. */
export class UnknownOperationError extends DeserializationError {
  override readonly name = 'UnknownOperationError';
  override readonly code = 'OTS_UNKNOWN_OPERATION';
}

/** The URI of a pending attestation being read is too long or contains disallowed bytes. */
export class InvalidUriError extends DeserializationError {
  override readonly name = 'InvalidUriError';
  override readonly code = 'OTS_INVALID_URI';
}

/** The same fault in a URI the caller supplied (`makePending`, `addAttestation`). Not a parsing error. */
export class PendingUriError extends OtsError {
  override readonly name = 'PendingUriError';
  override readonly code = 'OTS_INVALID_URI';
}

/** The .ots file declares an unsupported major version. */
export class UnsupportedVersionError extends DeserializationError {
  override readonly name = 'UnsupportedVersionError';
  override readonly code = 'OTS_UNSUPPORTED_VERSION';
}

/** Base of the errors raised while applying an operation (call). */
export class OpExecutionError extends OtsError {
  override readonly name: string = 'OpExecutionError';
  override readonly code: OtsErrorCode = 'OTS_OP_EXECUTION_FAILED' satisfies KnownCode;
}

/** The input message exceeds the maximum the operation allows. */
export class MessageTooLongError extends OpExecutionError {
  override readonly name = 'MessageTooLongError';
  override readonly code = 'OTS_MESSAGE_TOO_LONG';
}

/** The operation result exceeds MAX_RESULT_LENGTH. */
export class ResultTooLongError extends OpExecutionError {
  override readonly name = 'ResultTooLongError';
  override readonly code = 'OTS_RESULT_TOO_LONG';
}

/** Failure verifying an attestation against a block header. Not a parsing error. */
export class VerificationError extends OtsError {
  override readonly name = 'VerificationError';
  override readonly code = 'OTS_VERIFICATION_FAILED';
}

/** Attempted to serialize a timestamp with no attestations and no ops. */
export class EmptyTimestampError extends OtsError {
  override readonly name = 'EmptyTimestampError';
  override readonly code = 'OTS_EMPTY_TIMESTAMP';
}

/** Merge of incompatible timestamps (different message, or the other is not a Timestamp). */
export class MergeError extends OtsError {
  override readonly name = 'MergeError';
  override readonly code = 'OTS_MERGE_FAILED';
}

/** A merge that would build far more than a read may: only a tree whose nodes are shared asks for it. */
export class MergeBudgetError extends OtsError {
  override readonly name = 'MergeBudgetError';
  override readonly code = 'OTS_MERGE_BUDGET_EXCEEDED';
}

/**
 * Writing or listing the tree would take more than reading its bytes may: nodes that several
 * branches share count once per path, or the tree holds more than one read admits.
 */
export class ExpansionBudgetError extends OtsError {
  override readonly name = 'ExpansionBudgetError';
  override readonly code = 'OTS_EXPANSION_BUDGET_EXCEEDED';
}

/** A branch would point at one of its own ancestors: the tree would never end. */
export class TimestampCycleError extends OtsError {
  override readonly name = 'TimestampCycleError';
  override readonly code = 'OTS_TIMESTAMP_CYCLE';
}

/** `makeMerkleTree` received an empty list of timestamps. */
export class EmptyMerkleTreeError extends OtsError {
  override readonly name = 'EmptyMerkleTreeError';
  override readonly code = 'OTS_EMPTY_MERKLE_TREE';
}

/** Attempted to create a new timestamp with a weak hash algorithm (SHA-1, RIPEMD-160). */
export class WeakHashError extends OtsError {
  override readonly name = 'WeakHashError';
  override readonly code = 'OTS_WEAK_HASH';
}
