// src/timestamp.ts
import { coded } from './coded.js';
import { StreamDeserializationContext, StreamSerializationContext } from './context.js';
import { Op, OpBinary, MAX_MSG_LENGTH } from './ops.js';
import {
  type Attestation,
  deserializeAttestation,
  writeAttestation,
  compareAttestations,
  copyAttestation,
  parseAttestation,
} from './notary.js';
import { bytesEqual, bytesToHex, compareBytes } from './utils.js';
import {
  TreeTooDeepError,
  DeserializationError,
  EmptyTimestampError,
  MergeError,
  TimestampCycleError,
} from './errors.js';

/**
 * Most operations in a row from the root, the same python-opentimestamps reads. It holds for
 * reading, writing and every walk over a tree, so a tree built in memory never exhausts the stack
 * and whatever is written can be read back.
 */
const MAX_TREE_DEPTH = 255;

function checkDepth(depth: number): void {
  if (depth > MAX_TREE_DEPTH) {
    throw new TreeTooDeepError(`timestamp tree exceeds max depth ${MAX_TREE_DEPTH}`);
  }
}

let link: (parent: Timestamp, op: Op, stamp: Timestamp) => Timestamp;

/**
 * Internal (not exported by the package): makes the `op` branch of `parent` point at `stamp`,
 * a node that ALREADY exists, sharing the object. The Merkle tree uses it for the left/right
 * cross-link, so an attestation added higher up is reachable from both leaves.
 *
 * Fails closed: `op` over the parent's message must give the message of `stamp`, and `stamp`
 * must not lead back to `parent` (a cycle). If the branch already pointed at another node,
 * what hung from it is merged into `stamp`: nothing is dropped.
 */
export function linkBranch(parent: Timestamp, op: Op, stamp: Timestamp): Timestamp {
  return link(parent, op, stamp);
}

/** A branch of the tree: one operation and the sub-timestamp of its result. */
export interface Branch {
  readonly op: Op;
  readonly stamp: Timestamp;
}

/** Canonical binary serialization of an op (tag [+ arg]). */
function opToBytes(op: Op): Uint8Array {
  if (!(op instanceof Op)) {
    throw coded(new TypeError('expected an Op'), 'OTS_INVALID_ARGUMENT');
  }
  const ctx = new StreamSerializationContext();
  op.serialize(ctx);
  return ctx.getOutput();
}

/** Canonical key of an op for the branch map: hex of its serialization. */
function opKey(op: Op): string {
  return bytesToHex(opToBytes(op));
}

/** Key of an attestation for a node's set: hex of its serialization (tag + content). */
function attestationKey(att: Attestation): string {
  const ctx = new StreamSerializationContext();
  writeAttestation(ctx, att);
  return bytesToHex(ctx.getOutput());
}

const NO_ARG = new Uint8Array(0);

/**
 * Write order of sibling branches, the one python-opentimestamps uses: by tag,
 * then by raw argument bytes (a shorter argument that is a prefix goes first).
 * Custom ops sharing a tag fall back to their serialized bytes, so the order
 * never depends on insertion.
 */
function compareOps(a: Op, b: Op): number {
  return (
    a.tag - b.tag ||
    compareBytes(a instanceof OpBinary ? a.arg : NO_ARG, b instanceof OpBinary ? b.arg : NO_ARG) ||
    compareBytes(opToBytes(a), opToBytes(b))
  );
}

/**
 * Proof tree node: a message (`msg`), its direct attestations and its branches
 * (each branch is an op that transforms `msg` and points at a sub-timestamp).
 */
export class Timestamp {
  /** Digest of this node. Never leaves the object: `msg` and `getDigest()` hand out copies. */
  readonly #msg: Uint8Array;
  /**
   * Direct attestations indexed by their serialization: a node holds each one once,
   * as python-opentimestamps does with a set, however it arrives (added, read or merged).
   * These objects never leave the tree, so their keys cannot go stale.
   */
  readonly #attestations = new Map<string, Attestation>();
  /** Branches indexed by the canonical (hex) serialization of their op. */
  readonly #ops = new Map<string, Branch>();

  static {
    link = (parent, op, stamp) => parent.#link(op, stamp);
  }

  constructor(msg: Uint8Array) {
    if (!(msg instanceof Uint8Array)) {
      throw coded(new TypeError('Timestamp msg must be a Uint8Array'), 'OTS_INVALID_ARGUMENT');
    }
    if (msg.length > MAX_MSG_LENGTH) {
      throw coded(
        new TypeError(`Timestamp msg length ${msg.length} exceeds ${MAX_MSG_LENGTH}`),
        'OTS_INVALID_ARGUMENT',
      );
    }
    // `new Uint8Array(msg)` and not `msg.slice()`: on a Node Buffer, slice() is a view.
    this.#msg = new Uint8Array(msg);
  }

  /** The digest of this node (a copy: writing into it does not affect the tree). */
  get msg(): Uint8Array {
    return new Uint8Array(this.#msg);
  }

  /**
   * Direct seals over `msg`, as frozen copies: editing one does not affect the tree.
   * Read-only array; use `addAttestation()` to add.
   */
  get attestations(): ReadonlyArray<Attestation> {
    return Object.freeze([...this.#attestations.values()].map(copyAttestation));
  }

  /**
   * Adds an attestation: one a factory made, or a plain object with the same fields.
   * Every field is checked against what the reader accepts; an invalid one is refused.
   * One the node already holds (same tag and content) is not added again.
   * The node keeps its own copy: later changes to `att` do not reach the tree.
   */
  addAttestation(att: Attestation): void {
    this.#keepAttestation(parseAttestation(att));
  }

  #keepAttestation(att: Attestation): void {
    const key = attestationKey(att);
    if (!this.#attestations.has(key)) {
      this.#attestations.set(key, att);
    }
  }

  /** The digest of this node (a copy: mutating the result does not affect the tree). */
  getDigest(): Uint8Array {
    return this.msg;
  }

  /**
   * The branches (op + sub-timestamp) of this node, as a frozen array of frozen pairs.
   * `stamp` is the live sub-timestamp: grow the tree through its methods.
   */
  get branches(): readonly Branch[] {
    return Object.freeze([...this.#ops.values()].map(({ op, stamp }) => Object.freeze({ op, stamp })));
  }

  /**
   * Deserializes a Timestamp. The format does not include the message it operates
   * on, so it must be supplied (`initialMsg`) to recompute the op results.
   * @param depth current depth; protects against maliciously deep trees.
   */
  static deserialize(ctx: StreamDeserializationContext, initialMsg: Uint8Array, depth = 0): Timestamp {
    checkDepth(depth);
    const self = new Timestamp(initialMsg);
    let tag = ctx.readByte();
    while (tag === 0xff) {
      self.#deserializeElement(ctx, ctx.readByte(), depth);
      tag = ctx.readByte();
    }
    self.#deserializeElement(ctx, tag, depth);
    return self;
  }

  #deserializeElement(ctx: StreamDeserializationContext, tag: number, depth: number): void {
    if (tag === 0x00) {
      // A repeated attestation carries nothing else, so it is read as one (an op is rejected).
      this.#keepAttestation(deserializeAttestation(ctx));
      return;
    }
    const op = Op.deserializeFromTag(ctx, tag);
    const key = opKey(op);
    // As python-opentimestamps does: a second branch would silently replace the first.
    if (this.#ops.has(key)) {
      throw new DeserializationError(`operation ${key} repeated in the same node`);
    }
    let result: Uint8Array;
    try {
      result = op.call(this.msg);
    } catch (err) {
      throw new DeserializationError(`operation failed during deserialization: ${(err as Error).message}`, {
        cause: err,
      });
    }
    const stamp = Timestamp.deserialize(ctx, result, depth + 1);
    this.#ops.set(key, { op, stamp });
  }

  /**
   * Serializes this node in a deterministic order that does not depend on insertion:
   * attestations first (by tag, then content), then branches (by op tag, then raw
   * argument bytes), as python-opentimestamps writes them. Reading accepts any order,
   * so re-serializing a file written by another tool may reorder its siblings.
   * A node that several branches share is written once per path that reaches it.
   */
  serialize(ctx: StreamSerializationContext): void {
    this.#serialize(ctx, 0);
  }

  #serialize(ctx: StreamSerializationContext, depth: number): void {
    checkDepth(depth);
    const attestations = [...this.#attestations.values()].sort(compareAttestations);
    const branches = [...this.#ops.values()].sort((a, b) => compareOps(a.op, b.op));
    const total = attestations.length + branches.length;
    if (total === 0) {
      throw new EmptyTimestampError('an empty timestamp cannot be serialized');
    }
    let index = 0;
    for (const attestation of attestations) {
      if (index < total - 1) ctx.writeByte(0xff);
      ctx.writeByte(0x00);
      writeAttestation(ctx, attestation);
      index++;
    }
    for (const { op, stamp } of branches) {
      if (index < total - 1) ctx.writeByte(0xff);
      op.serialize(ctx);
      stamp.#serialize(ctx, depth + 1);
      index++;
    }
  }

  /**
   * Adds an op to this node and returns the sub-timestamp of its result.
   * If the op (by content) already exists, returns the existing branch.
   */
  add(op: Op): Timestamp {
    const key = opKey(op);
    const existing = this.#ops.get(key);
    if (existing !== undefined) {
      return existing.stamp;
    }
    const stamp = new Timestamp(op.call(this.msg));
    this.#ops.set(key, { op, stamp });
    return stamp;
  }

  #link(op: Op, stamp: Timestamp): Timestamp {
    const key = opKey(op);
    if (!bytesEqual(op.call(this.msg), stamp.#msg)) {
      throw new MergeError('operation result does not match the existing timestamp message');
    }
    if (stamp.#reaches(this)) {
      throw new TimestampCycleError('linking this branch would make the tree lead back to itself');
    }
    const occupied = this.#ops.get(key)?.stamp;
    if (occupied !== undefined && occupied !== stamp) {
      stamp.merge(occupied);
    }
    this.#ops.set(key, { op, stamp });
    return stamp;
  }

  /** True if `target` is this node or hangs from it. No recursion: shared nodes are visited once. */
  #reaches(target: Timestamp): boolean {
    const seen = new Set<Timestamp>();
    const pending: Timestamp[] = [this];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      if (node === target) return true;
      if (seen.has(node)) continue;
      seen.add(node);
      for (const { stamp } of node.#ops.values()) pending.push(stamp);
    }
    return false;
  }

  /** Absorbs the attestations and branches of `other` (same `msg`) into this timestamp. */
  merge(other: Timestamp): void {
    if (!(other instanceof Timestamp)) {
      throw new MergeError('can only merge Timestamps together');
    }
    this.#merge(other, 0);
  }

  #merge(other: Timestamp, depth: number): void {
    checkDepth(depth);
    if (!bytesEqual(this.#msg, other.#msg)) {
      throw new MergeError('cannot merge timestamps for different messages');
    }
    for (const attestation of other.#attestations.values()) {
      this.#keepAttestation(attestation);
    }
    for (const { op, stamp } of other.#ops.values()) {
      const key = opKey(op);
      let branch = this.#ops.get(key);
      if (branch === undefined) {
        branch = { op, stamp: new Timestamp(op.call(this.msg)) };
        this.#ops.set(key, branch);
      }
      branch.stamp.#merge(stamp, depth + 1);
    }
  }

  /** All attestations in the tree with their node's msg (no data loss). */
  allAttestations(): Array<{ msg: Uint8Array; attestation: Attestation }> {
    const result: Array<{ msg: Uint8Array; attestation: Attestation }> = [];
    this.#walk((node) => {
      for (const attestation of node.#attestations.values()) {
        result.push({ msg: node.msg, attestation: copyAttestation(attestation) });
      }
    }, 0);
    return result;
  }

  /** Calls `visit` on this node and on every node below it, once per path that reaches it. */
  #walk(visit: (node: Timestamp) => void, depth: number): void {
    checkDepth(depth);
    visit(this);
    for (const { stamp } of this.#ops.values()) {
      stamp.#walk(visit, depth + 1);
    }
  }

  /** All attestations in the tree (without the associated msg). */
  getAttestations(): Attestation[] {
    return this.allAttestations().map((entry) => entry.attestation);
  }

  /** True if the tree holds at least one Bitcoin attestation. Checks presence only, not cryptography. */
  hasBitcoinAttestation(): boolean {
    return this.allAttestations().some(({ attestation }) => attestation.kind === 'bitcoin');
  }

  /** The messages of the tree's leaves (nodes with no ops). */
  allTips(): Uint8Array[] {
    const tips: Uint8Array[] = [];
    this.#walk((node) => {
      if (node.#ops.size === 0) tips.push(node.msg);
    }, 0);
    return tips;
  }

  /** Recursive structural equality with another timestamp. */
  equals(other: unknown): boolean {
    return other instanceof Timestamp && this.#equals(other, 0);
  }

  #equals(other: Timestamp, depth: number): boolean {
    checkDepth(depth);
    if (!bytesEqual(this.#msg, other.#msg)) {
      return false;
    }
    if (this.#attestations.size !== other.#attestations.size) {
      return false;
    }
    for (const key of this.#attestations.keys()) {
      if (!other.#attestations.has(key)) {
        return false;
      }
    }
    if (this.#ops.size !== other.#ops.size) {
      return false;
    }
    for (const [key, branch] of this.#ops) {
      const otherBranch = other.#ops.get(key);
      if (otherBranch === undefined) {
        return false;
      }
      if (!branch.stamp.#equals(otherBranch.stamp, depth + 1)) {
        return false;
      }
    }
    return true;
  }
}
