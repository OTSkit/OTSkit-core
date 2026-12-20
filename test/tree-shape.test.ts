// test/tree-shape.test.ts
// B5: the shape of a tree built in memory — shared nodes, cycles, occupied branches and depth.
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
    for (let height = 0; height < 200_000; height++) child.addAttestation(makeBitcoin(height));
    expect(root.allAttestations()).toHaveLength(200_000);
  });
});
