// src/ops.ts
import { coded } from './coded.js';
import { StreamDeserializationContext, StreamSerializationContext } from './context.js';
import { MessageTooLongError, OpExecutionError, ResultTooLongError, UnknownOperationError } from './errors.js';
import { bytesEqual, bytesToHex, compareBytes, textToBytes, isBytes } from './utils.js';
import { sha1, sha256, ripemd160, keccak256 } from './hashes/index.js';

const MAX_RESULT_LENGTH = 4096;
/** Longest message a tree node can hold. Internal checks use this, never the public static. */
export const MAX_MSG_LENGTH = 4096;

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function checkMsg(msg: Uint8Array, maxLength = MAX_MSG_LENGTH): void {
  if (!isBytes(msg)) {
    throw coded(new TypeError('an operation applies to a Uint8Array'), 'OTS_INVALID_ARGUMENT');
  }
  if (msg.length > maxLength) {
    throw new MessageTooLongError(`message length ${msg.length} exceeds ${maxLength}`);
  }
}

/**
 * As python-opentimestamps does: reverse and hexlify of nothing give the message back, which
 * would make a node its own child in the commitment graph.
 */
function checkNotEmpty(msg: Uint8Array, tagName: string): void {
  if (msg.length === 0) throw new OpExecutionError(`cannot ${tagName} an empty message`);
}

function checkResult(result: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  if (result.length > MAX_RESULT_LENGTH) {
    throw new ResultTooLongError(`result length ${result.length} exceeds ${MAX_RESULT_LENGTH}`);
  }
  return result;
}

/**
 * What the eight operations share: one step of the proof tree, which takes a message and
 * produces a result. Not exported by the package: the operations are the eight the format
 * defines ({@link Op}), all frozen values, and a tree refuses any other object.
 */
export abstract class OpBase {
  /** Makes the type nominal: an object that merely has these members is not an operation for the compiler. */
  declare private readonly nominal: void;

  abstract readonly tag: number;
  abstract readonly tagName: string;

  /** Applies the operation. Throws when the message or the result exceed the limits. */
  abstract call(msg: Uint8Array): Uint8Array<ArrayBuffer>;
  /** Structural equality with another operation. */
  abstract equals(other: OpBase): boolean;
}

// What the package does with an argument, done where it is kept: none of these hands it out.
let appendArg: (op: OpBinary, msg: Uint8Array) => Uint8Array<ArrayBuffer>;
let prependArg: (op: OpBinary, msg: Uint8Array) => Uint8Array<ArrayBuffer>;
let sameArgs: (a: OpBinary, b: OpBinary) => boolean;
let orderArgs: (a: OpBinary, b: OpBinary) => number;
let writeArg: (ctx: StreamSerializationContext, op: OpBinary) => void;

/** Operations that take one argument (append/prepend). */
export abstract class OpBinary extends OpBase {
  // The arg forms the op's key in the Timestamp tree, so nobody else may hold it.
  // `new Uint8Array(arg)` and not `arg.slice()`: on a Node Buffer, slice() is a view.
  readonly #arg: Uint8Array;

  static {
    appendArg = (op, msg) => concatBytes(msg, op.#arg);
    prependArg = (op, msg) => concatBytes(op.#arg, msg);
    sameArgs = (a, b) => bytesEqual(a.#arg, b.#arg);
    orderArgs = (a, b) => compareBytes(a.#arg, b.#arg);
    // The writer copies the bytes into its own buffer before it returns.
    writeArg = (ctx, op) => ctx.writeVarbytes(op.#arg);
  }

  constructor(arg: Uint8Array) {
    super();
    if (!isBytes(arg)) {
      throw coded(new TypeError('OpBinary arg must be a Uint8Array'), 'OTS_INVALID_ARGUMENT');
    }
    // What the reader accepts: an op outside this range would be written and never read back.
    if (arg.length < 1 || arg.length > MAX_RESULT_LENGTH) {
      throw coded(
        new RangeError(`OpBinary arg must be 1 to ${MAX_RESULT_LENGTH} bytes; got ${arg.length}`),
        'OTS_OUT_OF_RANGE',
      );
    }
    this.#arg = new Uint8Array(arg);
  }

  /** The argument (a copy: writing into it does not change the operation). */
  get arg(): Uint8Array<ArrayBuffer> {
    return new Uint8Array(this.#arg);
  }
}

/** Appends a suffix (arg) to the message. */
export class OpAppend extends OpBinary {
  static readonly TAG = 0xf0;
  readonly tag = OpAppend.TAG;
  readonly tagName = 'append';

  constructor(arg: Uint8Array) {
    super(arg);
    Object.freeze(this);
  }

  override call(msg: Uint8Array): Uint8Array<ArrayBuffer> {
    checkMsg(msg);
    return checkResult(appendArg(this, msg));
  }

  override equals(other: OpBase): boolean {
    return other instanceof OpAppend && sameArgs(this, other);
  }
}

/** Prepends a prefix (arg) to the message. */
export class OpPrepend extends OpBinary {
  static readonly TAG = 0xf1;
  readonly tag = OpPrepend.TAG;
  readonly tagName = 'prepend';

  constructor(arg: Uint8Array) {
    super(arg);
    Object.freeze(this);
  }

  override call(msg: Uint8Array): Uint8Array<ArrayBuffer> {
    checkMsg(msg);
    return checkResult(prependArg(this, msg));
  }

  override equals(other: OpBase): boolean {
    return other instanceof OpPrepend && sameArgs(this, other);
  }
}

/** Operations that take no argument. */
export abstract class OpUnary extends OpBase {}

/** Reverses the byte order of the message. */
export class OpReverse extends OpUnary {
  static readonly TAG = 0xf2;
  readonly tag = OpReverse.TAG;
  readonly tagName = 'reverse';

  constructor() {
    super();
    Object.freeze(this);
  }

  override call(msg: Uint8Array): Uint8Array<ArrayBuffer> {
    checkMsg(msg);
    checkNotEmpty(msg, this.tagName);
    const r = new Uint8Array(msg.length);
    for (let i = 0; i < msg.length; i++) r[i] = msg[msg.length - 1 - i]!;
    return checkResult(r);
  }

  override equals(other: OpBase): boolean {
    return other instanceof OpReverse;
  }
}

/** Converts the message into its ASCII hex representation. */
export class OpHexlify extends OpUnary {
  static readonly TAG = 0xf3;
  readonly tag = OpHexlify.TAG;
  readonly tagName = 'hexlify';

  constructor() {
    super();
    Object.freeze(this);
  }

  override call(msg: Uint8Array): Uint8Array<ArrayBuffer> {
    // The result is twice the size of the message; the message limit is half.
    checkMsg(msg, MAX_RESULT_LENGTH / 2);
    checkNotEmpty(msg, this.tagName);
    return checkResult(textToBytes(bytesToHex(msg)));
  }

  override equals(other: OpBase): boolean {
    return other instanceof OpHexlify;
  }
}

/** Cryptographic operation: fixed-size output, always <= MAX_RESULT_LENGTH. */
export abstract class CryptOp extends OpUnary {
  abstract readonly digestLength: number;
}

export class OpSHA1 extends CryptOp {
  static readonly TAG = 0x02;
  readonly tag = OpSHA1.TAG;
  readonly tagName = 'sha1';
  readonly digestLength = 20;

  constructor() {
    super();
    Object.freeze(this);
  }
  override call(msg: Uint8Array): Uint8Array<ArrayBuffer> {
    checkMsg(msg);
    return sha1(msg);
  }
  override equals(other: OpBase): boolean {
    return other instanceof OpSHA1;
  }
}

export class OpRIPEMD160 extends CryptOp {
  static readonly TAG = 0x03;
  readonly tag = OpRIPEMD160.TAG;
  readonly tagName = 'ripemd160';
  readonly digestLength = 20;

  constructor() {
    super();
    Object.freeze(this);
  }
  override call(msg: Uint8Array): Uint8Array<ArrayBuffer> {
    checkMsg(msg);
    return ripemd160(msg);
  }
  override equals(other: OpBase): boolean {
    return other instanceof OpRIPEMD160;
  }
}

export class OpSHA256 extends CryptOp {
  static readonly TAG = 0x08;
  readonly tag = OpSHA256.TAG;
  readonly tagName = 'sha256';
  readonly digestLength = 32;

  constructor() {
    super();
    Object.freeze(this);
  }
  override call(msg: Uint8Array): Uint8Array<ArrayBuffer> {
    checkMsg(msg);
    return sha256(msg);
  }
  override equals(other: OpBase): boolean {
    return other instanceof OpSHA256;
  }
}

/**
 * Original Keccak-256 (the Ethereum one, not SHA3-256). A tree operation only: it is
 * not a `CryptOp`, so it cannot be the file hash of a `.ots` (as in python-opentimestamps).
 */
export class OpKECCAK256 extends OpUnary {
  static readonly TAG = 0x67;
  readonly tag = OpKECCAK256.TAG;
  readonly tagName = 'keccak256';

  constructor() {
    super();
    Object.freeze(this);
  }

  override call(msg: Uint8Array): Uint8Array<ArrayBuffer> {
    checkMsg(msg);
    return keccak256(msg);
  }

  override equals(other: OpBase): boolean {
    return other instanceof OpKECCAK256;
  }
}

/** The three operations a `.ots` file may name as the hash of the file it stamps. */
export type FileHashOp = OpSHA1 | OpRIPEMD160 | OpSHA256;

const FILE_HASHES = new Map<object, (data: Uint8Array) => Uint8Array<ArrayBuffer>>([
  [OpSHA1.prototype, sha1],
  [OpRIPEMD160.prototype, ripemd160],
  [OpSHA256.prototype, sha256],
]);

/** True for one of the three file hash operations themselves (not an object that inherits from one). */
export function isFileHashOp(op: unknown): op is FileHashOp {
  return typeof op === 'object' && op !== null && FILE_HASHES.has(Object.getPrototypeOf(op) as object);
}

/**
 * Hashes the FULL content of a file (any length) with the algorithm of `op`. `call` is for
 * digests inside the proof tree and stops at `MAX_MSG_LENGTH`; this does not.
 * @internal
 */
export function hashFile(op: FileHashOp, data: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!isBytes(data)) {
    throw coded(new TypeError('the file content must be a Uint8Array'), 'OTS_INVALID_ARGUMENT');
  }
  return FILE_HASHES.get(Object.getPrototypeOf(op) as object)!(data);
}

/**
 * Any of the eight operations of the format. `tagName` (or `tag`) tells them apart, so a
 * `switch` over it reaches `arg` or `digestLength` and can be checked for completeness.
 */
export type Op = OpAppend | OpPrepend | OpReverse | OpHexlify | OpSHA1 | OpRIPEMD160 | OpSHA256 | OpKECCAK256;

type OpFactory = (ctx: StreamDeserializationContext) => Op;

const unary =
  (ctor: new () => Exclude<Op, OpBinary>): OpFactory =>
  () =>
    new ctor();
const binary =
  (ctor: new (arg: Uint8Array) => OpAppend | OpPrepend): OpFactory =>
  (ctx) =>
    new ctor(ctx.readVarbytes(MAX_RESULT_LENGTH, 1));

/** @internal — exported for tests only; NOT part of the public API. */
export function buildTagTable(entries: ReadonlyArray<readonly [number, OpFactory]>): ReadonlyMap<number, OpFactory> {
  const map = new Map<number, OpFactory>();
  for (const [tag, factory] of entries) {
    if (map.has(tag)) {
      throw coded(new Error(`duplicate operation tag 0x${tag.toString(16)}`), 'OTS_INTERNAL_ERROR');
    }
    map.set(tag, factory);
  }
  return map;
}

const BUILT_IN_OPS = [OpAppend, OpPrepend, OpReverse, OpHexlify, OpSHA1, OpRIPEMD160, OpSHA256, OpKECCAK256];

// `static readonly` only holds at compile time: a write to `OpSHA256.TAG` would change the
// byte every later operation writes. The tags are constants of the format.
for (const ctor of BUILT_IN_OPS) {
  Object.defineProperty(ctor, 'TAG', { writable: false, configurable: false });
}

const OP_BY_TAG: ReadonlyMap<number, OpFactory> = buildTagTable([
  [OpAppend.TAG, binary(OpAppend)],
  [OpPrepend.TAG, binary(OpPrepend)],
  [OpReverse.TAG, unary(OpReverse)],
  [OpHexlify.TAG, unary(OpHexlify)],
  [OpSHA1.TAG, unary(OpSHA1)],
  [OpRIPEMD160.TAG, unary(OpRIPEMD160)],
  [OpSHA256.TAG, unary(OpSHA256)],
  [OpKECCAK256.TAG, unary(OpKECCAK256)],
]);

const BUILT_IN = new Set<object>(BUILT_IN_OPS.map((ctor) => ctor.prototype as object));

/**
 * True for one of the eight operations of the format. An object of any other class, also one
 * that inherits from these, is not: the reader could not read it back.
 * @internal
 */
export function isBuiltInOp(op: unknown): op is Op {
  return typeof op === 'object' && op !== null && BUILT_IN.has(Object.getPrototypeOf(op) as object);
}

/**
 * Reads an operation whose tag was already taken from the stream.
 * @internal
 */
export function readOp(ctx: StreamDeserializationContext, tag: number): Op {
  const factory = OP_BY_TAG.get(tag);
  if (factory === undefined) {
    throw new UnknownOperationError(`unknown operation tag 0x${tag.toString(16).padStart(2, '0')}`);
  }
  return factory(ctx);
}

/**
 * Writes an operation: its tag and, for append/prepend, the argument.
 * @internal
 */
export function writeOp(ctx: StreamSerializationContext, op: Op): void {
  ctx.writeByte(op.tag);
  if (op instanceof OpBinary) {
    writeArg(ctx, op);
  }
}

/**
 * Write order of sibling branches, the one python-opentimestamps uses: by tag,
 * then by raw argument bytes (a shorter argument that is a prefix goes first).
 * Two different operations of one node with the same tag are both append or both prepend.
 * @internal
 */
export function compareOps(a: Op, b: Op): number {
  return a.tag - b.tag || orderArgs(a as OpBinary, b as OpBinary);
}
