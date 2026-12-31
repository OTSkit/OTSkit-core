// test/tree-shape.test.ts
// The shape of a tree built in memory — shared nodes, cycles, occupied branches and depth.
import { describe, it, expect } from 'vitest';
import { Timestamp, linkBranch, readTimestamp, writeTimestamp } from '../src/timestamp.js';
import * as api from '../src/index.js';
import { makeMerkleTree } from '../src/merkle.js';
import { OpAppend, OpReverse, OpSHA256 } from '../src/ops.js';
import { StreamDeserializationContext, StreamSerializationContext } from '../src/context.js';
import { makeBitcoin } from '../src/notary.js';
import { MergeError, TimestampCycleError, TimestampTooDeepError, TreeTooDeepError } from '../src/errors.js';

const ZEROS = new Uint8Array(32);

const write = (ts: Timestamp): Uint8Array => {
  const ctx = new StreamSerializationContext();
  writeTimestamp(ctx, ts);
  return ctx.getOutput();
};

const heights = (ts: Timestamp): number[] =>
  ts
    .getAttestations()
    .map((a) => (a.kind === 'bitcoin' ? a.height : -1))
    .sort((x, y) => x - y);

/** A chain of `edges` SHA256 operations with a Bitcoin attestation at the end. */
const chain = (edges: number): Timestamp => {
  const root = new Timestamp(ZEROS);
  let tip = root;
  for (let i = 0; i < edges; i++) tip = tip.add(new OpSHA256());
  tip.addAttestation(makeBitcoin(5));
  return root;
};

describe('linking a branch to an existing node is not part of the public API', () => {
  it('Timestamp has no addExisting', () => {
    expect('addExisting' in Timestamp.prototype).toBe(false);
  });

  it('the package does not export the internal link', () => {
    expect('linkBranch' in api).toBe(false);
  });
});

describe('a link never closes a cycle', () => {
  it('a node cannot be linked below itself', () => {
    const ts = new Timestamp(ZEROS);
    const link = () => linkBranch(ts, new OpReverse(), ts);
    expect(link).toThrow(TimestampCycleError);
    expect(link).toThrow(expect.objectContaining({ code: 'OTS_TIMESTAMP_CYCLE' }));
    expect(ts.branches).toHaveLength(0);
  });

  it('a node cannot be linked below one of its descendants', () => {
    const a = new Timestamp(new Uint8Array([1, 2]));
    const b = a.add(new OpReverse());
    expect(() => linkBranch(b, new OpReverse(), a)).toThrow(TimestampCycleError);
    b.addAttestation(makeBitcoin(5));
    expect(heights(a)).toEqual([5]);
  });

  it('a node that two branches share can still be linked from above', () => {
    const leaf = new Timestamp(ZEROS);
    makeMerkleTree([leaf, leaf]).addAttestation(makeBitcoin(5)); // both branches of `leaf` end on one node
    const above = new Timestamp(ZEROS);
    linkBranch(above, new OpReverse(), leaf);
    expect(heights(above)).toEqual([5, 5]);
  });

  it('a link whose operation does not give the message of the node is refused', () => {
    const left = new Timestamp(new Uint8Array([0x11]));
    const wrong = new Timestamp(new Uint8Array([0x99, 0x99]));
    expect(() => linkBranch(left, new OpAppend(new Uint8Array([0x22])), wrong)).toThrow(MergeError);
  });
});

describe('a Merkle tree over a leaf that already has the branch keeps what hung from it', () => {
  const build = () => {
    const a = new Timestamp(new Uint8Array([1]));
    const b = new Timestamp(new Uint8Array([2]));
    a.add(new OpAppend(b.msg)).add(new OpSHA256()).addAttestation(makeBitcoin(7));
    return { a, b };
  };

  it('the proof the leaf already carried is still reachable, next to the new one', () => {
    const { a, b } = build();
    makeMerkleTree([a, b]).addAttestation(makeBitcoin(9));
    expect(heights(a)).toEqual([7, 9]);
  });

  it('both leaves end on the same node, so the other leaf sees it too', () => {
    const { a, b } = build();
    makeMerkleTree([a, b]).addAttestation(makeBitcoin(9));
    expect(a.branches[0]!.stamp).toBe(b.branches[0]!.stamp);
    expect(heights(b)).toEqual([7, 9]);
  });

  it('building the same tree twice changes nothing', () => {
    const { a, b } = build();
    makeMerkleTree([a, b]).addAttestation(makeBitcoin(9));
    const once = write(a);
    makeMerkleTree([a, b]);
    expect(write(a)).toEqual(once);
  });

  it('the same leaf twice in a batch still works, as in python-opentimestamps', () => {
    const leaf = new Timestamp(ZEROS);
    makeMerkleTree([leaf, leaf]).addAttestation(makeBitcoin(5));
    expect(write(leaf)).toHaveLength(93); // length python-opentimestamps 0.5.0 writes for the same tree
    expect(heights(leaf)).toEqual([5, 5]);
  });
});

describe('depth limit: 255 operations in a row, the most python-opentimestamps reads', () => {
  it('a chain of 255 is written and read back', () => {
    const root = chain(255);
    const back = readTimestamp(new StreamDeserializationContext(write(root)), ZEROS);
    expect(back.equals(root)).toBe(true);
  });

  it('a chain of 256 is not written', () => {
    const attempt = () => write(chain(256));
    expect(attempt).toThrow(TimestampTooDeepError);
    expect(attempt).toThrow(expect.objectContaining({ code: 'OTS_TREE_TOO_DEEP' }));
  });

  it('a chain of 256 is not read', () => {
    const bytes = new Uint8Array([...new Array<number>(256).fill(0x08), 0x00, ...write(chain(0)).subarray(1)]);
    expect(() => readTimestamp(new StreamDeserializationContext(bytes), ZEROS)).toThrow(TreeTooDeepError);
  });

  const deep = chain(20000);
  it.each([
    ['serialize', () => write(deep)],
    ['allAttestations', () => deep.allAttestations()],
    ['getAttestations', () => deep.getAttestations()],
    ['hasBitcoinAttestation', () => deep.hasBitcoinAttestation()],
    ['allTips', () => deep.allTips()],
    ['equals', () => deep.equals(chain(20000))],
    ['merge into an empty node', () => new Timestamp(ZEROS).merge(deep)],
    ['merge into itself', () => deep.merge(deep)],
  ] as const)('%s over a chain of 20 000 fails with the depth code, not by exhausting the stack', (_name, run) => {
    expect(run).toThrow(TimestampTooDeepError);
  });
});

describe('a node with very many attestations', () => {
  it('lists all of them from the root', () => {
    const root = new Timestamp(ZEROS);
    const child = root.add(new OpSHA256());
    for (let height = 0; height < 100_000; height++) child.addAttestation(makeBitcoin(height));
    expect(root.allAttestations()).toHaveLength(100_000);
  });
});

// A node that many paths reach is looked at once by the yes-or-no questions.
describe('the same leaf twice in a batch, 24 batches deep: 16 million paths over 49 nodes', () => {
  /** `makeMerkleTree([top, top])` repeated: every round doubles the paths from the leaf. */
  const doubled = (rounds: number, height = 5): Timestamp => {
    const leaf = new Timestamp(ZEROS);
    let top = leaf;
    for (let i = 0; i < rounds; i++) top = makeMerkleTree([top, top]);
    top.addAttestation(makeBitcoin(height));
    return leaf;
  };

  it('finding the Bitcoin attestation does not walk every path', { timeout: 1000 }, () => {
    expect(doubled(24).hasBitcoinAttestation()).toBe(true);
  });

  it('comparing it with a twin does not walk every path', { timeout: 1000 }, () => {
    expect(doubled(24).equals(doubled(24))).toBe(true);
  });

  it('a twin with another height at the top is different', { timeout: 1000 }, () => {
    expect(doubled(24).equals(doubled(24, 6))).toBe(false);
  });

  it('a shared tree equals the copy read back from its bytes, both ways', () => {
    const shared = doubled(6);
    const copy = readTimestamp(new StreamDeserializationContext(write(shared)), ZEROS);
    expect(shared.equals(copy)).toBe(true);
    expect(copy.equals(shared)).toBe(true);
  });

  it('a comparison leaves nothing behind: a later change is seen', () => {
    const one = doubled(6);
    const other = doubled(6);
    expect(one.equals(other)).toBe(true);
    other.addAttestation(makeBitcoin(9));
    expect(one.equals(other)).toBe(false);
  });

  // A merge makes one node per path, so it has a budget: what one read may build.
  it('merging it into a new node is refused before it takes gigabytes, and the node stays empty', () => {
    const empty = new Timestamp(ZEROS);
    expect(() => empty.merge(doubled(24))).toThrow(
      expect.objectContaining({ name: 'MergeBudgetError', code: 'OTS_MERGE_BUDGET_EXCEEDED' }),
    );
    expect(empty.branches).toHaveLength(0);
  });
});

// Nothing to add, yet the same limits: depth and budget are counted per path, as in any merge.
describe('a node merged with itself, alone or below two trees that share it', () => {
  /** Two roots for one message that share the node below their SHA256 branch. */
  const sharing = (): { a: Timestamp; b: Timestamp; shared: Timestamp } => {
    const a = new Timestamp(ZEROS);
    const b = new Timestamp(ZEROS);
    const shared = a.add(new OpSHA256());
    linkBranch(b, new OpSHA256(), shared);
    return { a, b, shared };
  };

  /** `makeMerkleTree([top, top])` repeated above `from`, with a Bitcoin attestation at the top. */
  const double = (from: Timestamp, rounds: number): void => {
    let top = from;
    for (let i = 0; i < rounds; i++) top = makeMerkleTree([top, top]);
    top.addAttestation(makeBitcoin(5));
  };

  it('a tree merged with itself keeps its bytes and its nodes', () => {
    const leaf = new Timestamp(ZEROS);
    double(leaf, 6);
    leaf.addAttestation(makeBitcoin(7));
    const before = write(leaf);
    const nodes = leaf.branches.map(({ stamp }) => stamp);
    leaf.merge(leaf);
    expect(write(leaf)).toEqual(before);
    expect(leaf.branches.map(({ stamp }) => stamp)).toEqual(nodes);
    expect(leaf.branches.every(({ stamp }, i) => stamp === nodes[i])).toBe(true);
    expect(leaf.attestations).toHaveLength(1);
  });

  it('a chain of 255 merges with itself, and a chain of 256 does not', () => {
    const fits = chain(255);
    const before = write(fits);
    fits.merge(fits);
    expect(write(fits)).toEqual(before);
    const tooDeep = chain(256);
    expect(() => tooDeep.merge(tooDeep)).toThrow(expect.objectContaining({ code: 'OTS_TREE_TOO_DEEP' }));
  });

  it('it spends the budget once per path: 15 rounds fit and 16 do not', () => {
    const fits = new Timestamp(ZEROS);
    double(fits, 15);
    fits.merge(fits);
    const tooMany = new Timestamp(ZEROS);
    double(tooMany, 16);
    expect(() => tooMany.merge(tooMany)).toThrow(expect.objectContaining({ code: 'OTS_MERGE_BUDGET_EXCEEDED' }));
  });

  it('two trees that share a node are merged without changing it', () => {
    const { a, b, shared } = sharing();
    double(shared, 6);
    b.addAttestation(makeBitcoin(7));
    const before = write(shared);
    a.merge(b);
    expect(write(shared)).toEqual(before);
    expect(a.branches[0]!.stamp).toBe(shared);
    expect(a.attestations).toHaveLength(1);
  });

  it('a shared node that costs too much refuses the merge, and what was already taken is given back', () => {
    const { a, b, shared } = sharing();
    double(shared, 16);
    b.addAttestation(makeBitcoin(7));
    expect(() => a.merge(b)).toThrow(expect.objectContaining({ code: 'OTS_MERGE_BUDGET_EXCEEDED' }));
    expect(a.attestations).toHaveLength(0);
    expect(a.branches).toHaveLength(1);
  });

  // The shared branch comes first: skipping it would report the budget of the branch after it.
  it('a shared node that is too deep is refused for its depth, before a later branch runs out of budget', () => {
    const { a, b, shared } = sharing();
    let tip = shared;
    for (let i = 0; i < 300; i++) tip = tip.add(new OpSHA256());
    double(b.add(new OpAppend(new Uint8Array([1]))), 24);
    expect(() => a.merge(b)).toThrow(expect.objectContaining({ code: 'OTS_TREE_TOO_DEEP' }));
    expect(a.branches).toHaveLength(1);
  });
});

describe('the depth limit holds for the yes-or-no questions too', () => {
  it('a Bitcoin attestation at the root does not hide a branch of 256 operations', () => {
    const root = chain(256);
    root.addAttestation(makeBitcoin(1));
    expect(() => root.hasBitcoinAttestation()).toThrow(TimestampTooDeepError);
  });

  /** One node reached after 1 operation and after 2, with 254 more below it: 255 and 256 in a row. */
  const twoDepths = (): Timestamp => {
    const root = new Timestamp(new Uint8Array([1]));
    const shared = root.add(new OpAppend(new Uint8Array([2, 3])));
    linkBranch(root.add(new OpAppend(new Uint8Array([2]))), new OpAppend(new Uint8Array([3])), shared);
    let tip = shared;
    for (let i = 0; i < 254; i++) tip = tip.add(new OpSHA256());
    tip.addAttestation(makeBitcoin(5));
    return root;
  };

  it.each([
    ['hasBitcoinAttestation', () => twoDepths().hasBitcoinAttestation()],
    ['equals', () => twoDepths().equals(twoDepths())],
    ['allAttestations', () => twoDepths().allAttestations()],
  ] as const)('%s fails when the longer of two paths to a shared node is too deep', (_name, run) => {
    expect(run).toThrow(TimestampTooDeepError);
  });
});

// An operation that fails leaves every tree as it found it.
describe('a merge that fails changes nothing', () => {
  /** A tree that cannot be merged whole: an attestation at the root, then 300 operations in a row. */
  const tooDeep = (): Timestamp => {
    const other = chain(300);
    other.addAttestation(makeBitcoin(7));
    return other;
  };

  it('a proof that could be written is written the same, and its nodes are the same objects', () => {
    const proof = chain(3);
    const child = proof.branches[0]!.stamp;
    const before = write(proof);
    expect(() => proof.merge(tooDeep())).toThrow(expect.objectContaining({ code: 'OTS_TREE_TOO_DEEP' }));
    expect(write(proof)).toEqual(before);
    expect(proof.branches[0]!.stamp).toBe(child);
    proof.merge(chain(4));
    expect(heights(proof)).toEqual([5, 5]);
  });

  it('an empty node stays empty', () => {
    const empty = new Timestamp(ZEROS);
    expect(() => empty.merge(tooDeep())).toThrow(TimestampTooDeepError);
    expect(empty.attestations).toHaveLength(0);
    expect(empty.branches).toHaveLength(0);
  });

  it('a node merged with the parent it hangs from, which the merge would read while changing it', () => {
    const parent = new Timestamp(ZEROS); // reversed, 32 equal bytes are the same message
    const child = parent.add(new OpReverse());
    child.addAttestation(makeBitcoin(5));
    parent.addAttestation(makeBitcoin(7));
    const before = write(parent);
    expect(() => child.merge(parent)).toThrow(TimestampTooDeepError);
    expect(write(parent)).toEqual(before);
    expect(child.branches).toHaveLength(0);
    expect(heights(child)).toEqual([5]);
  });
});

describe('a batch that fails changes none of its leaves', () => {
  const leafOf = (byte: number, length = 32): Timestamp => new Timestamp(new Uint8Array(length).fill(byte));

  it('a pair too long to join, after a pair that was joined', () => {
    const leaves = [leafOf(1), leafOf(2), leafOf(3, 3000), leafOf(4, 3000)];
    expect(() => makeMerkleTree(leaves)).toThrow(expect.objectContaining({ code: 'OTS_RESULT_TOO_LONG' }));
    expect(leaves.map((leaf) => leaf.branches.length)).toEqual([0, 0, 0, 0]);
  });

  it('leaves that already held proofs are written the same and keep their nodes', () => {
    const leaves = [leafOf(1), leafOf(2), leafOf(3, 3000), leafOf(4, 3000)];
    makeMerkleTree(leaves.slice(0, 2)).addAttestation(makeBitcoin(5));
    const joined = leaves[0]!.branches[0]!.stamp;
    const before = leaves.slice(0, 2).map(write);
    expect(() => makeMerkleTree([leaves[1]!, leaves[0]!, leaves[2]!, leaves[3]!])).toThrow();
    expect(leaves.slice(0, 2).map(write)).toEqual(before);
    expect(leaves[0]!.branches[0]!.stamp).toBe(joined);
    expect(leaves[1]!.branches[0]!.stamp).toBe(joined);
  });

  it('a failure in the second round takes back the first', () => {
    const leaves = [leafOf(1), leafOf(2), leafOf(3, 4096)];
    expect(() => makeMerkleTree(leaves)).toThrow(expect.objectContaining({ code: 'OTS_RESULT_TOO_LONG' }));
    expect(leaves.map((leaf) => leaf.branches.length)).toEqual([0, 0, 0]);
  });

  it('a left leaf whose branch is taken by a tree too deep to merge leaves the right leaf without a branch', () => {
    const left = leafOf(1);
    const right = leafOf(2);
    let tip = left.add(new OpAppend(right.msg));
    const taken = tip;
    for (let i = 0; i < 300; i++) tip = tip.add(new OpSHA256());
    expect(() => makeMerkleTree([left, right])).toThrow(TimestampTooDeepError);
    expect(right.branches).toHaveLength(0);
    expect(left.branches[0]!.stamp).toBe(taken);
  });

  it('a branch that the batch had pointed at another node points back at the one it had', () => {
    const left = leafOf(1);
    const right = leafOf(2);
    const taken = left.add(new OpAppend(right.msg));
    taken.addAttestation(makeBitcoin(5));
    expect(() => makeMerkleTree([left, right, leafOf(3, 3000), leafOf(4, 3000)])).toThrow();
    expect(left.branches[0]!.stamp).toBe(taken);
    expect(right.branches).toHaveLength(0);
  });
});
