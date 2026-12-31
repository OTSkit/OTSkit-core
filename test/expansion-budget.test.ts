// test/expansion-budget.test.ts
// Writing or listing a tree costs what reading its bytes costs, counted once per path.
import { describe, it, expect } from 'vitest';
import { Timestamp } from '../src/timestamp.js';
import { DetachedTimestampFile } from '../src/detached-timestamp-file.js';
import { makeMerkleTree } from '../src/merkle.js';
import { OpAppend, OpPrepend, OpSHA256 } from '../src/ops.js';
import { makeBitcoin } from '../src/notary.js';

const ZEROS = new Uint8Array(32);
const OVER = expect.objectContaining({ name: 'ExpansionBudgetError', code: 'OTS_EXPANSION_BUDGET_EXCEEDED' });

/** `makeMerkleTree([top, top])` repeated: every round doubles the paths from the leaf. */
const doubled = (rounds: number): Timestamp => {
  const leaf = new Timestamp(ZEROS);
  let top = leaf;
  for (let i = 0; i < rounds; i++) top = makeMerkleTree([top, top]);
  top.addAttestation(makeBitcoin(5));
  return leaf;
};

const WALKS = [
  ['serializeToBytes', (ts: Timestamp) => ts.serializeToBytes().length],
  ['a detached file', (ts: Timestamp) => new DetachedTimestampFile(new OpSHA256(), ts).serializeToBytes().length],
  ['allAttestations', (ts: Timestamp) => ts.allAttestations().length],
  ['getAttestations', (ts: Timestamp) => ts.getAttestations().length],
  ['allTips', (ts: Timestamp) => ts.allTips().length],
] as const;

describe('a tree whose shared nodes double the paths 15 times', () => {
  it.each(WALKS)('%s refuses it', { timeout: 1000 }, (_name, run) => {
    expect(() => run(doubled(15))).toThrow(OVER);
  });
});

describe('a tree whose shared nodes double the paths 14 times', () => {
  it.each(WALKS)('%s takes it, twice in a row: each call has its own budget', (_name, run) => {
    const tree = doubled(14);
    expect(run(tree)).toBe(run(tree));
  });

  it('is listed once per path, as the copy read back from its bytes', () => {
    const tree = doubled(14);
    const copy = Timestamp.deserialize(tree.serializeToBytes(), ZEROS);
    expect(tree.allAttestations()).toHaveLength(2 ** 14);
    expect(tree.getAttestations()).toHaveLength(2 ** 14);
    expect(tree.allTips()).toHaveLength(2 ** 14);
    expect(copy.getAttestations()).toHaveLength(2 ** 14);
    expect(copy.allTips()).toHaveLength(2 ** 14);
  });
});

// 14 doubled rounds and two short branches: 67 108 864 with 192 bytes appended, the whole budget.
describe('a tree that costs exactly what a read may spend', () => {
  const costing = (extra: number): Timestamp => {
    const root = new Timestamp(ZEROS);
    let top = root;
    for (let i = 0; i < 14; i++) top = makeMerkleTree([top, top]);
    top = top.add(new OpAppend(new Uint8Array(64)));
    top.addAttestation(makeBitcoin(5));
    top.addAttestation(makeBitcoin(6));
    root
      .add(new OpSHA256())
      .add(new OpSHA256())
      .add(new OpAppend(new Uint8Array(extra)))
      .addAttestation(makeBitcoin(7));
    return root;
  };

  it.each(WALKS)('%s takes it', (_name, run) => {
    expect(run(costing(192))).toBeGreaterThan(0);
  });

  it.each(WALKS)('%s refuses it with one byte more', (_name, run) => {
    expect(() => run(costing(193))).toThrow(OVER);
  });

  it('is read back from its bytes, bare and inside a file', () => {
    const tree = costing(192);
    expect(Timestamp.deserialize(tree.serializeToBytes(), ZEROS).equals(tree)).toBe(true);
    const file = new DetachedTimestampFile(new OpSHA256(), tree);
    expect(DetachedTimestampFile.deserialize(file.serializeToBytes()).equals(file)).toBe(true);
  });
});

describe('a node paired with its own child, round after round', () => {
  /** Two different objects in every batch, yet both paths meet again above them. */
  const paired = (rounds: number): Timestamp => {
    const leaf = new Timestamp(ZEROS);
    let top = leaf;
    for (let i = 0; i < rounds; i++) top = makeMerkleTree([top, top.add(new OpSHA256())]);
    top.addAttestation(makeBitcoin(5));
    return leaf;
  };

  it('doubles the paths as well: 6 rounds give 64 tips', () => {
    expect(paired(6).allTips()).toHaveLength(64);
  });

  it.each(WALKS)('%s refuses 20 rounds', { timeout: 1000 }, (_name, run) => {
    expect(() => run(paired(20))).toThrow(OVER);
  });
});

describe('a tree with no shared nodes that holds more than a read admits', () => {
  /** One node with `count` attestations: 512 each. */
  const crowded = (count: number): Timestamp => {
    const root = new Timestamp(ZEROS);
    const child = root.add(new OpSHA256());
    for (let height = 0; height < count; height++) child.addAttestation(makeBitcoin(height));
    return root;
  };

  it('100 000 attestations in one node are written, read back and listed', () => {
    const tree = crowded(100_000);
    expect(Timestamp.deserialize(tree.serializeToBytes(), ZEROS).getAttestations()).toHaveLength(100_000);
    expect(tree.allAttestations()).toHaveLength(100_000);
  });

  it.each(WALKS)('%s refuses 200 000 attestations in one node', (_name, run) => {
    expect(() => run(crowded(200_000))).toThrow(OVER);
  });
});

describe('the first failure met along the way is the one reported', () => {
  /** 15 doubled rounds with nothing at the top: every path ends in an empty node. */
  const hollow = (): Timestamp => {
    const leaf = new Timestamp(ZEROS);
    let top = leaf;
    for (let i = 0; i < 15; i++) top = makeMerkleTree([top, top]);
    return leaf;
  };

  /** A chain of 256 operations hanging from `from` by `op`. */
  const tooDeepFrom = (from: Timestamp, first: OpSHA256 | OpPrepend): void => {
    let tip = from.add(first);
    for (let i = 1; i < 256; i++) tip = tip.add(new OpSHA256());
    tip.addAttestation(makeBitcoin(9));
  };

  it('an empty node is refused as empty when writing, though the paths to it are too many', () => {
    expect(() => hollow().serializeToBytes()).toThrow(expect.objectContaining({ code: 'OTS_EMPTY_TIMESTAMP' }));
  });

  it('a branch that is too deep and is written first is refused for its depth', () => {
    const tree = doubled(15);
    tooDeepFrom(tree, new OpSHA256());
    expect(() => tree.serializeToBytes()).toThrow(expect.objectContaining({ code: 'OTS_TREE_TOO_DEEP' }));
  });

  it('a branch that is too deep and is written last is not reached: the budget runs out before', () => {
    const tree = doubled(15);
    tooDeepFrom(tree, new OpPrepend(new Uint8Array([1])));
    expect(() => tree.serializeToBytes()).toThrow(OVER);
  });
});

describe('a tree that was refused', () => {
  it('is left as it was: the yes-or-no questions still answer', () => {
    const tree = doubled(15);
    expect(() => tree.serializeToBytes()).toThrow(OVER);
    expect(tree.hasBitcoinAttestation()).toBe(true);
    expect(tree.equals(doubled(15))).toBe(true);
  });
});
