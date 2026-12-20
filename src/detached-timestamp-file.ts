// src/detached-timestamp-file.ts
import { coded } from './coded.js';
import { StreamDeserializationContext, StreamSerializationContext } from './context.js';
import { Op, CryptOp, OpSHA1, OpRIPEMD160 } from './ops.js';
import { Timestamp } from './timestamp.js';
import { DeserializationError, UnsupportedVersionError, WeakHashError } from './errors.js';

/** Explicit opt-in to build a file hashed with SHA-1 or RIPEMD-160. Only the exact `true` counts. */
export interface WeakHashOptions {
  readonly allowWeakHashForLegacyInterop?: boolean;
}

/**
 * The one rule every way of building a file goes through: the file hash is a CryptOp,
 * and SHA-1 / RIPEMD-160 only with the explicit legacy option.
 */
function checkFileHashOp(fileHashOp: CryptOp, options: WeakHashOptions | undefined): void {
  if (!(fileHashOp instanceof CryptOp)) {
    throw coded(new TypeError('DetachedTimestampFile: fileHashOp must be a CryptOp'), 'OTS_INVALID_ARGUMENT');
  }
  if (
    (fileHashOp instanceof OpSHA1 || fileHashOp instanceof OpRIPEMD160) &&
    options?.allowWeakHashForLegacyInterop !== true
  ) {
    throw new WeakHashError(
      `DetachedTimestampFile: ${fileHashOp.tagName} is not allowed for new timestamps; pass { allowWeakHashForLegacyInterop: true } for legacy interop`,
    );
  }
}

const LEGACY: WeakHashOptions = { allowWeakHashForLegacyInterop: true };

/**
 * Magic header of the .ots format (31 bytes). Readable in a hexdump and recognized as
 * 'data' by the `file` command: \x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94
 */
const HEADER_MAGIC = new Uint8Array([
  0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73, 0x00, 0x00, 0x50, 0x72,
  0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92, 0x94,
]);

/** Only major version 1 is supported (no minor version, on purpose). It is one fixed byte, not a varuint. */
const MAJOR_VERSION = 1;

/**
 * Detached `.ots` file: holds the timestamp proof of ANOTHER file.
 * Immutable: the hash op and the tree are fixed at construction.
 */
export class DetachedTimestampFile {
  readonly fileHashOp: CryptOp;
  readonly timestamp: Timestamp;

  /** SHA-1 and RIPEMD-160 need `{ allowWeakHashForLegacyInterop: true }`; reading a file needs nothing. */
  constructor(fileHashOp: CryptOp, timestamp: Timestamp, options?: WeakHashOptions) {
    checkFileHashOp(fileHashOp, options);
    if (!(timestamp instanceof Timestamp)) {
      throw coded(new TypeError('DetachedTimestampFile: timestamp must be a Timestamp'), 'OTS_INVALID_ARGUMENT');
    }
    if (timestamp.msg.length !== fileHashOp.digestLength) {
      throw coded(
        new TypeError(
          `DetachedTimestampFile: timestamp message length ${timestamp.msg.length} does not match ${fileHashOp.tagName} digest length ${fileHashOp.digestLength}`,
        ),
        'OTS_INVALID_ARGUMENT',
      );
    }
    this.fileHashOp = fileHashOp;
    this.timestamp = timestamp;
    Object.freeze(this);
  }

  /** Digest of the sealed file (defensive copy: mutating it does not affect the object). */
  fileDigest(): Uint8Array {
    return this.timestamp.getDigest();
  }

  /** Writes the `.ots` file into the context: magic → version → op → digest → tree. */
  serialize(ctx: StreamSerializationContext): void {
    ctx.writeBytes(HEADER_MAGIC);
    ctx.writeByte(MAJOR_VERSION);
    this.fileHashOp.serialize(ctx);
    ctx.writeBytes(this.timestamp.msg);
    this.timestamp.serialize(ctx);
  }

  /** Serializes the whole `.ots` file to bytes. */
  serializeToBytes(): Uint8Array {
    const ctx = new StreamSerializationContext();
    this.serialize(ctx);
    return ctx.getOutput();
  }

  /**
   * Reads a `.ots` file from bytes. Single input type: `Uint8Array` (fail-closed;
   * drops the 4 input types of the original and the `Array.from(ArrayBuffer) → []` bug).
   */
  static deserialize(input: Uint8Array): DetachedTimestampFile {
    if (!(input instanceof Uint8Array)) {
      throw coded(new TypeError('DetachedTimestampFile.deserialize expects a Uint8Array'), 'OTS_INVALID_ARGUMENT');
    }
    const ctx = new StreamDeserializationContext(input);
    ctx.assertMagic(HEADER_MAGIC);
    const major = ctx.readByte();
    if (major !== MAJOR_VERSION) {
      throw new UnsupportedVersionError(`unsupported .ots major version ${major}`);
    }
    const op = Op.deserialize(ctx);
    if (!(op instanceof CryptOp)) {
      throw new DeserializationError('file hash operation must be a cryptographic hash');
    }
    const fileHash = ctx.read(op.digestLength);
    const timestamp = Timestamp.deserialize(ctx, fileHash);
    ctx.assertEof();
    return new DetachedTimestampFile(op, timestamp, LEGACY);
  }

  /** Creates a new `.ots` by hashing the full content of a file. Never with SHA-1 or RIPEMD-160. */
  static fromBytes(fileHashOp: CryptOp, fileContent: Uint8Array): DetachedTimestampFile {
    return DetachedTimestampFile.fromBytesWithHashOp(fileHashOp, fileContent);
  }

  /**
   * Creates a new `.ots` by hashing the file with any op, including weak hashes.
   * Requires an explicit `{ allowWeakHashForLegacyInterop: true }` for SHA-1 or RIPEMD-160.
   */
  static fromBytesWithHashOp(
    fileHashOp: CryptOp,
    fileContent: Uint8Array,
    options?: WeakHashOptions,
  ): DetachedTimestampFile {
    // Checked before hashing: a refused op does not cost a pass over the whole file.
    checkFileHashOp(fileHashOp, options);
    return new DetachedTimestampFile(fileHashOp, new Timestamp(fileHashOp.hashFile(fileContent)), options);
  }

  /**
   * Creates a new `.ots` from an already-computed file digest.
   * Requires an explicit `{ allowWeakHashForLegacyInterop: true }` for SHA-1 or RIPEMD-160.
   */
  static fromHash(fileHashOp: CryptOp, fileDigest: Uint8Array, options?: WeakHashOptions): DetachedTimestampFile {
    return new DetachedTimestampFile(fileHashOp, new Timestamp(fileDigest), options);
  }

  /** Structural equality with another `.ots` file. */
  equals(other: unknown): boolean {
    return (
      other instanceof DetachedTimestampFile &&
      this.fileHashOp.equals(other.fileHashOp) &&
      this.timestamp.equals(other.timestamp)
    );
  }
}
