// src/timestamp.ts
import { coded } from './coded.js';
import { StreamDeserializationContext, StreamSerializationContext, NODE_COST, READ_BUDGET } from './context.js';
import { type Op, MAX_MSG_LENGTH, compareOps, isBuiltInOp, readOp, writeOp } from './ops.js';
import {
  type Attestation,
  deserializeAttestation,
  writeAttestation,
  compareAttestations,
  copyAttestation,
  parseAttestation,
} from './notary.js';
import { bytesEqual, bytesToHex, isBytes } from './utils.js';
import {
  TreeTooDeepError,
  TimestampTooDeepError,
  DeserializationError,
  EmptyTimestampError,
  MergeError,
  MergeBudgetError,
  ExpansionBudgetError,
  TimestampCycleError,
} from './errors.js';

/**
 * Most operations in a row from the root, the same python-opentimestamps reads. It holds for
 * reading, writing and every walk over a tree, so a tree built in memory never exhausts the stack
 * and whatever is written can be read back.
 */
const MAX_TREE_DEPTH = 255;

/** Same code either way; only bytes being read are malformed data. */
function checkDepth(depth: number, reading = false): void {
  if (depth > MAX_TREE_DEPTH) {
    const message = `timestamp tree exceeds max depth ${MAX_TREE_DEPTH}`;
    throw reading ? new TreeTooDeepError(message) : new TimestampTooDeepError(message);
  }
}

/**
 * What an operation has changed so far, as the steps that take each change back, and what its
 * merges have cost. A merge makes one node per path, so a tree whose nodes are shared can ask
 * for millions; it may spend what one read may (`READ_BUDGET`, counted the same way), so a tree
 * that was read can always be merged.
 */
export class Changes {
  readonly undo: Array<() => void> = [];
  #spent = 0;

  charge(cost: number): void {
    this.#spent += cost;
    if (this.#spent > READ_BUDGET) {
      throw new MergeBudgetError(`this merge would take more than the ${READ_BUDGET} bytes a merge may spend`);
    }
  }
}

/**
 * What writing or listing a tree has cost so far. Both go once per path, so a tree whose nodes
 * are shared can ask for millions; they are charged what reading the written bytes is charged
 * (`READ_BUDGET`, the same amounts), so whatever is written can be read back and a tree that
 * was read can always be written and listed.
 */
class Expansion {
  #spent = 0;

  charge(cost: number): void {
    this.#spent += cost;
    if (this.#spent > READ_BUDGET) {
      throw new ExpansionBudgetError(
        `writing or listing this tree would take more than the ${READ_BUDGET} bytes a read may spend`,
      );
    }
  }
}

/**
 * Internal (not exported by the package): runs `change` and, if it throws, takes back every
 * change it noted, last first, so the trees are left as they were found.
 */
export function atomically<T>(change: (changes: Changes) => T): T {
  const changes = new Changes();
  try {
    return change(changes);
  } catch (err) {
    for (let i = changes.undo.length - 1; i >= 0; i--) changes.undo[i]!();
    throw err;
  }
}

let link: (parent: Timestamp, op: Op, stamp: Timestamp, changes?: Changes) => Timestamp;
let grow: (parent: Timestamp, op: Op, changes: Changes) => Timestamp;
let read: (ctx: StreamDeserializationContext, initialMsg: Uint8Array, depth: number) => Timestamp;
let write: (ctx: StreamSerializationContext, stamp: Timestamp) => void;

/**
 * Internal (not exported by the package): reads a tree from a context that may hold more
 * after it, as the tree inside a `.ots` file does.
 */
export function readTimestamp(ctx: StreamDeserializationContext, initialMsg: Uint8Array): Timestamp {
  return read(ctx, initialMsg, 0);
}

/** Internal (not exported by the package): writes a tree into a context that already holds something. */
export function writeTimestamp(ctx: StreamSerializationContext, stamp: Timestamp): void {
  write(ctx, stamp);
}

/**
 * Internal (not exported by the package): makes the `op` branch of `parent` point at `stamp`,
 * a node that ALREADY exists, sharing the object. The Merkle tree uses it for the left/right
 * cross-link, so an attestation added higher up is reachable from both leaves.
 *
 * Fails closed: `op` over the parent's message must give the message of `stamp`, and `stamp`
 * must not lead back to `parent` (a cycle). If the branch already pointed at another node,
 * what hung from it is merged into `stamp`: nothing is dropped.
 */
export function linkBranch(parent: Timestamp, op: Op, stamp: Timestamp, changes?: Changes): Timestamp {
  return link(parent, op, stamp, changes);
}

/** Internal (not exported by the package): `parent.add(op)` that notes what it changes. */
export function addBranch(parent: Timestamp, op: Op, changes: Changes): Timestamp {
  return grow(parent, op, changes);
}

/** A branch of the tree: one operation and the sub-timestamp of its result. */
export interface Branch {
  readonly op: Op;
  readonly stamp: Timestamp;
}

/** Canonical binary serialization of an op (tag [+ arg]). Only the eight operations of the format have one. */
function opToBytes(op: Op): Uint8Array {
  if (!isBuiltInOp(op)) {
    throw coded(new TypeError('expected one of the operations of this package'), 'OTS_INVALID_ARGUMENT');
  }
  const ctx = new StreamSerializationContext();
  writeOp(ctx, op);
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
    link = (parent, op, stamp, changes) =>
      changes ? parent.#link(op, stamp, changes) : atomically((own) => parent.#link(op, stamp, own));
    grow = (parent, op, changes) => parent.#add(op, changes);
    read = (ctx, initialMsg, depth) => Timestamp.#deserialize(ctx, initialMsg, depth);
    write = (ctx, stamp) => stamp.#serialize(ctx, 0, new Expansion());
  }

  constructor(msg: Uint8Array) {
    if (!isBytes(msg)) {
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
  get msg(): Uint8Array<ArrayBuffer> {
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

  #keepAttestation(att: Attestation, changes?: Changes): void {
    const key = attestationKey(att);
    if (!this.#attestations.has(key)) {
      this.#attestations.set(key, att);
      changes?.undo.push(() => this.#attestations.delete(key));
    }
  }

  /** Points the branch `key` at `branch` and notes how to put back what was there. */
  #setBranch(key: string, branch: Branch, changes?: Changes): void {
    const before = this.#ops.get(key);
    this.#ops.set(key, branch);
    changes?.undo.push(() => (before === undefined ? this.#ops.delete(key) : this.#ops.set(key, before)));
  }

  /** The digest of this node (a copy: mutating the result does not affect the tree). */
  getDigest(): Uint8Array<ArrayBuffer> {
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
   * Reads a bare tree, the bytes a calendar answers with. The format does not include the
   * message the tree operates on, so it must be supplied (`initialMsg`) to recompute the
   * results. The tree must take up the whole input: bytes left over are refused.
   * A `.ots` file is read with `DetachedTimestampFile.deserialize`.
   */
  static deserialize(bytes: Uint8Array, initialMsg: Uint8Array): Timestamp {
    if (!isBytes(bytes)) {
      throw coded(new TypeError('Timestamp.deserialize expects a Uint8Array'), 'OTS_INVALID_ARGUMENT');
    }
    const ctx = new StreamDeserializationContext(bytes);
    const stamp = Timestamp.#deserialize(ctx, initialMsg, 0);
    ctx.assertEof();
    return stamp;
  }

  static #deserialize(ctx: StreamDeserializationContext, initialMsg: Uint8Array, depth: number): Timestamp {
    checkDepth(depth, true);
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
      ctx.charge(NODE_COST);
      // A repeated attestation carries nothing else, so it is read as one (an op is rejected).
      this.#keepAttestation(deserializeAttestation(ctx));
      return;
    }
    const op = readOp(ctx, tag);
    const key = opKey(op);
    // As python-opentimestamps does: a second branch would silently replace the first.
    if (this.#ops.has(key)) {
      throw new DeserializationError(`operation ${key} repeated in the same node`);
    }
    // Before the operation runs, so the work refused is not done first.
    ctx.charge(this.#msg.length + NODE_COST);
    let result: Uint8Array;
    try {
      result = op.call(this.msg);
    } catch (err) {
      throw new DeserializationError(`operation failed during deserialization: ${(err as Error).message}`, {
        cause: err,
      });
    }
    ctx.charge(result.length);
    const stamp = Timestamp.#deserialize(ctx, result, depth + 1);
    this.#ops.set(key, { op, stamp });
  }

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
  serializeToBytes(): Uint8Array<ArrayBuffer> {
    const ctx = new StreamSerializationContext();
    this.#serialize(ctx, 0, new Expansion());
    return ctx.getOutput();
  }

  /** Charges what reading this node's own attestations and operations is charged, before any of that work. */
  #chargeNode(spent: Expansion): void {
    spent.charge(this.#attestations.size * NODE_COST + this.#ops.size * (this.#msg.length + NODE_COST));
  }

  #serialize(ctx: StreamSerializationContext, depth: number, spent: Expansion): void {
    checkDepth(depth);
    const total = this.#attestations.size + this.#ops.size;
    if (total === 0) {
      throw new EmptyTimestampError('an empty timestamp cannot be serialized');
    }
    this.#chargeNode(spent);
    const attestations = [...this.#attestations.values()].sort(compareAttestations);
    const branches = [...this.#ops.values()].sort((a, b) => compareOps(a.op, b.op));
    let index = 0;
    for (const attestation of attestations) {
      if (index < total - 1) ctx.writeByte(0xff);
      ctx.writeByte(0x00);
      writeAttestation(ctx, attestation);
      index++;
    }
    for (const { op, stamp } of branches) {
      if (index < total - 1) ctx.writeByte(0xff);
      writeOp(ctx, op);
      spent.charge(stamp.#msg.length);
      stamp.#serialize(ctx, depth + 1, spent);
      index++;
    }
  }

  /**
   * Adds an op to this node and returns the sub-timestamp of its result.
   * If the op (by content) already exists, returns the existing branch.
   */
  add(op: Op): Timestamp {
    return this.#add(op);
  }

  #add(op: Op, changes?: Changes): Timestamp {
    const key = opKey(op);
    const existing = this.#ops.get(key);
    if (existing !== undefined) {
      return existing.stamp;
    }
    const stamp = new Timestamp(op.call(this.msg));
    this.#setBranch(key, { op, stamp }, changes);
    return stamp;
  }

  #link(op: Op, stamp: Timestamp, changes: Changes): Timestamp {
    const key = opKey(op);
    if (!bytesEqual(op.call(this.msg), stamp.#msg)) {
      throw new MergeError('operation result does not match the existing timestamp message');
    }
    if (stamp.#reaches(this)) {
      throw new TimestampCycleError('linking this branch would make the tree lead back to itself');
    }
    const occupied = this.#ops.get(key)?.stamp;
    if (occupied !== undefined && occupied !== stamp) {
      stamp.#merge(occupied, 0, changes);
    }
    this.#setBranch(key, { op, stamp }, changes);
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

  /**
   * Absorbs the attestations and branches of `other` (same `msg`) into this timestamp.
   * If it fails, this tree is left as it was.
   */
  merge(other: Timestamp): void {
    if (!(other instanceof Timestamp)) {
      throw new MergeError('can only merge Timestamps together');
    }
    atomically((changes) => this.#merge(other, 0, changes));
  }

  #merge(other: Timestamp, depth: number, changes: Changes): void {
    checkDepth(depth);
    changes.charge(NODE_COST);
    // Nothing to add, but the walk still counts: depth and budget hold as in any other merge.
    if (this === other) {
      for (const { stamp } of this.#ops.values()) stamp.#merge(stamp, depth + 1, changes);
      return;
    }
    if (!bytesEqual(this.#msg, other.#msg)) {
      throw new MergeError('cannot merge timestamps for different messages');
    }
    for (const attestation of other.#attestations.values()) {
      this.#keepAttestation(attestation, changes);
    }
    for (const { op, stamp } of other.#ops.values()) {
      const key = opKey(op);
      let branch = this.#ops.get(key);
      if (branch === undefined) {
        changes.charge(stamp.#msg.length);
        branch = { op, stamp: new Timestamp(op.call(this.msg)) };
        this.#setBranch(key, branch, changes);
      }
      branch.stamp.#merge(stamp, depth + 1, changes);
    }
  }

  /**
   * All attestations in the tree with their node's msg (no data loss), once per path that
   * reaches them. A tree that costs more than a read may spend is refused with `OTS_EXPANSION_BUDGET_EXCEEDED`.
   */
  allAttestations(): Array<{ msg: Uint8Array<ArrayBuffer>; attestation: Attestation }> {
    const result: Array<{ msg: Uint8Array<ArrayBuffer>; attestation: Attestation }> = [];
    this.#walk(
      (node) => {
        for (const attestation of node.#attestations.values()) {
          result.push({ msg: node.msg, attestation: copyAttestation(attestation) });
        }
      },
      0,
      new Expansion(),
    );
    return result;
  }

  /**
   * Calls `visit` on this node and on every node below it, once per path that reaches it,
   * charging what writing the same path is charged.
   */
  #walk(visit: (node: Timestamp) => void, depth: number, spent: Expansion): void {
    checkDepth(depth);
    this.#chargeNode(spent);
    visit(this);
    for (const { stamp } of this.#ops.values()) {
      spent.charge(stamp.#msg.length);
      stamp.#walk(visit, depth + 1, spent);
    }
  }

  /**
   * All attestations in the tree (without the associated msg), once per path that reaches
   * them. A tree that costs more than a read may spend is refused with `OTS_EXPANSION_BUDGET_EXCEEDED`.
   */
  getAttestations(): Attestation[] {
    const result: Attestation[] = [];
    this.#walk(
      (node) => {
        for (const attestation of node.#attestations.values()) result.push(copyAttestation(attestation));
      },
      0,
      new Expansion(),
    );
    return result;
  }

  /** True if the tree holds at least one Bitcoin attestation. Checks presence only, not cryptography. */
  hasBitcoinAttestation(): boolean {
    let found = false;
    this.#walkOnce(
      (node) => {
        for (const attestation of node.#attestations.values()) found ||= attestation.kind === 'bitcoin';
      },
      0,
      new Map(),
    );
    return found;
  }

  /**
   * Calls `visit` once on this node and on every node below it, however many paths reach it.
   * A node is gone through again only when a longer path reaches it, so a path over the depth
   * limit fails here exactly as in `#walk`.
   */
  #walkOnce(visit: (node: Timestamp) => void, depth: number, deepest: Map<Timestamp, number>): void {
    checkDepth(depth);
    const before = deepest.get(this);
    if (before !== undefined && before >= depth) return;
    deepest.set(this, depth);
    if (before === undefined) visit(this);
    for (const { stamp } of this.#ops.values()) {
      stamp.#walkOnce(visit, depth + 1, deepest);
    }
  }

  /**
   * The messages of the tree's leaves (nodes with no ops), once per path that reaches them.
   * A tree that costs more than a read may spend is refused with `OTS_EXPANSION_BUDGET_EXCEEDED`.
   */
  allTips(): Uint8Array<ArrayBuffer>[] {
    const tips: Uint8Array<ArrayBuffer>[] = [];
    this.#walk(
      (node) => {
        if (node.#ops.size === 0) tips.push(node.msg);
      },
      0,
      new Expansion(),
    );
    return tips;
  }

  /** Recursive structural equality with another timestamp. */
  equals(other: unknown): boolean {
    return other instanceof Timestamp && this.#equals(other, 0, new Map());
  }

  /**
   * `same` holds the pairs of nodes already found equal and the depth they were found at, so a
   * pair that many paths reach is compared once: again only when a longer path reaches it,
   * which keeps the depth limit as it was.
   */
  #equals(other: Timestamp, depth: number, same: Map<Timestamp, Map<Timestamp, number>>): boolean {
    checkDepth(depth);
    const equalTo = same.get(this) ?? new Map<Timestamp, number>();
    if ((equalTo.get(other) ?? -1) >= depth) {
      return true;
    }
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
      if (!branch.stamp.#equals(otherBranch.stamp, depth + 1, same)) {
        return false;
      }
    }
    same.set(this, equalTo.set(other, depth));
    return true;
  }
}
