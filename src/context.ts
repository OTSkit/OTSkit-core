// src/context.ts — internal reader and writer, not exported by the package.
import { coded } from './coded.js';
import { bytesEqual, isBytes } from './utils.js';
import {
  TruncatedStreamError,
  OversizedDataError,
  UndersizedDataError,
  VaruintOverflowError,
  BadMagicError,
  TrailingGarbageError,
  ReadBudgetError,
} from './errors.js';

/**
 * A byte count given by the caller: a safe integer >= 0. Anything else is refused before the
 * reader moves, so the cursor is always a whole offset. The value is not put in the message:
 * formatting a symbol would throw before the coded error does.
 */
function checkLength(name: string, value: number): void {
  if (typeof value !== 'number') {
    throw coded(new TypeError(`${name} must be a number; got ${typeof value}`), 'OTS_INVALID_ARGUMENT');
  }
  if (!Number.isSafeInteger(value) || value < 0) {
    throw coded(new RangeError(`${name} must be a safe integer >= 0; got ${value}`), 'OTS_OUT_OF_RANGE');
  }
}

function checkBytes(name: string, value: Uint8Array): void {
  if (!isBytes(value)) {
    throw coded(new TypeError(`${name} expects a Uint8Array`), 'OTS_INVALID_ARGUMENT');
  }
}

/**
 * What one read may spend, in bytes: the messages its operations take and give, plus
 * `NODE_COST` for each operation and attestation. One byte of input can ask for an operation
 * over 4096 bytes, so without it a 1 MiB file builds a tree of several GB. Proofs made by real
 * tools spend about four times their size plus `NODE_COST` per element; this leaves room for
 * one of 1 MiB and holds any input to tens of MB.
 */
export const READ_BUDGET = 64 * 1024 * 1024;

/** About what a node of the tree holds besides its message (some 700 bytes measured), kept low enough for an ordinary 1 MiB proof. */
export const NODE_COST = 512;

/** Reader for the OTS binary format. Private cursor, fail-closed. */
export class StreamDeserializationContext {
  readonly #buffer: Uint8Array;
  #counter = 0;
  #spent = 0;

  constructor(stream: Uint8Array) {
    if (!isBytes(stream)) {
      throw coded(new TypeError('StreamDeserializationContext expects a Uint8Array'), 'OTS_INVALID_ARGUMENT');
    }
    // A copy: the read does not depend on the caller's memory, which may be shared or of another realm.
    this.#buffer = new Uint8Array(stream);
  }

  get counter(): number {
    return this.#counter;
  }

  /** Takes `cost` from the budget of this read. Called before the cost is incurred. */
  charge(cost: number): void {
    this.#spent += cost;
    if (this.#spent > READ_BUDGET) {
      throw new ReadBudgetError(`reading this input would take more than the ${READ_BUDGET} bytes a read may spend`);
    }
  }

  /** Reads `length` bytes. Throws when the stream does not hold enough. */
  read(length: number): Uint8Array {
    checkLength('read length', length);
    if (length > this.#buffer.length - this.#counter) {
      throw new TruncatedStreamError(
        `attempted to read ${length} bytes at offset ${this.#counter}, only ${this.#buffer.length - this.#counter} available`,
      );
    }
    const slice = this.#buffer.subarray(this.#counter, this.#counter + length);
    this.#counter += length;
    return slice;
  }

  /** Reads a single byte. */
  readByte(): number {
    return this.read(1)[0]!;
  }

  /**
   * LEB128 varuint: 7 bits per byte, bit 7 = continuation. Padded (non-minimal) encodings are
   * read, as every OpenTimestamps reader does.
   */
  readVaruint(): number {
    let value = 0;
    let shift = 0;
    let byte: number;
    do {
      if (shift > 56) {
        throw new VaruintOverflowError('varuint exceeds Number.MAX_SAFE_INTEGER');
      }
      byte = this.readByte();
      value += (byte & 0x7f) * 2 ** shift;
      if (!Number.isSafeInteger(value)) {
        throw new VaruintOverflowError('varuint exceeds Number.MAX_SAFE_INTEGER');
      }
      shift += 7;
    } while (byte & 0x80);
    return value;
  }

  /** Reads a varbytes block. `maxLen` is mandatory (DoS defense); the bounds are checked before the prefix is read. */
  readVarbytes(maxLen: number, minLen = 0): Uint8Array {
    checkLength('maxLen', maxLen);
    checkLength('minLen', minLen);
    if (minLen > maxLen) {
      throw coded(new RangeError(`minLen ${minLen} exceeds maxLen ${maxLen}`), 'OTS_OUT_OF_RANGE');
    }
    const length = this.readVaruint();
    if (length > maxLen) {
      throw new OversizedDataError(`varbytes length ${length} exceeds maxLen ${maxLen}`);
    }
    if (length < minLen) {
      throw new UndersizedDataError(`varbytes length ${length} below minLen ${minLen}`);
    }
    return this.read(length);
  }

  /** Verifies the header magic number. */
  assertMagic(expectedMagic: Uint8Array): void {
    if (!isBytes(expectedMagic)) {
      throw coded(new TypeError('assertMagic expects a Uint8Array'), 'OTS_INVALID_ARGUMENT');
    }
    const actual = this.read(expectedMagic.length);
    if (!bytesEqual(expectedMagic, actual)) {
      throw new BadMagicError('header magic mismatch');
    }
  }

  /** Requires that no unconsumed bytes remain. */
  assertEof(): void {
    if (this.#counter < this.#buffer.length) {
      throw new TrailingGarbageError('trailing garbage after end of deserialized data');
    }
  }
}

/** Writer for the OTS binary format. Buffer with ×2 growth. */
export class StreamSerializationContext {
  #buffer = new Uint8Array(4096);
  #length = 0;

  get length(): number {
    return this.#length;
  }

  getOutput(): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.#buffer.subarray(0, this.#length));
  }

  /** Makes room for `extra` more bytes, doubling until they fit. */
  #reserve(extra: number): void {
    const needed = this.#length + extra;
    if (needed <= this.#buffer.length) return;
    let capacity = this.#buffer.length * 2;
    while (capacity < needed) capacity *= 2;
    const grown = new Uint8Array(capacity);
    grown.set(this.#buffer.subarray(0, this.#length), 0);
    this.#buffer = grown;
  }

  writeByte(value: number): void {
    if (!Number.isInteger(value) || value < 0 || value > 0xff) {
      throw coded(new RangeError(`writeByte expects a byte 0..255; got ${value}`), 'OTS_OUT_OF_RANGE');
    }
    this.#reserve(1);
    this.#buffer[this.#length] = value;
    this.#length += 1;
  }

  /** Copies the block in one go. */
  writeBytes(value: Uint8Array): void {
    checkBytes('writeBytes', value);
    this.#reserve(value.length);
    this.#buffer.set(value, this.#length);
    this.#length += value.length;
  }

  /** Encodes a LEB128 varuint. */
  writeVaruint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw coded(new RangeError(`writeVaruint expects a safe non-negative integer; got ${value}`), 'OTS_OUT_OF_RANGE');
    }
    do {
      let byte = value % 128;
      value = Math.floor(value / 128);
      if (value > 0) byte |= 0x80;
      this.writeByte(byte);
    } while (value > 0);
  }

  writeVarbytes(value: Uint8Array): void {
    // Checked before the prefix: a refused value leaves nothing written.
    checkBytes('writeVarbytes', value);
    this.writeVaruint(value.length);
    this.writeBytes(value);
  }
}
