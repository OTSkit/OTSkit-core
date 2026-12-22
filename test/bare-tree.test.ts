import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DeserializationError,
  DetachedTimestampFile,
  OtsError,
  OpAppend,
  OpHexlify,
  OpReverse,
  OpSHA1,
  OpSHA256,
  Timestamp,
  makeBitcoin,
  makePending,
} from '../src/index.js';

const msg = new Uint8Array(32).fill(7);

/** A chain of `length` appends under `msg`, with a Bitcoin attestation at the end. */
function chain(length: number): Timestamp {
  const root = new Timestamp(new Uint8Array([1]));
  let tip = root;
  for (let i = 0; i < length; i++) tip = tip.add(new OpAppend(new Uint8Array([i & 0xff])));
  tip.addAttestation(makeBitcoin(1));
  return root;
}

function codeOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

describe('a bare tree, as a calendar sends it', () => {
  it('a tree written to bytes is read back equal with the message it commits to', () => {
    const stamp = new Timestamp(msg);
    stamp.add(new OpSHA256()).addAttestation(makePending('https://a.example'));
    const bytes = stamp.serializeToBytes();
    const read = Timestamp.deserialize(bytes, msg);
    expect(read.equals(stamp)).toBe(true);
    expect(read.serializeToBytes()).toEqual(bytes);
  });

  it('one byte after the tree is refused', () => {
    const stamp = new Timestamp(msg);
    stamp.addAttestation(makeBitcoin(5));
    const bytes = stamp.serializeToBytes();
    const error = codeOf(() => Timestamp.deserialize(new Uint8Array([...bytes, 0]), msg));
    expect(error).toBeInstanceOf(DeserializationError);
    expect(error).toMatchObject({ code: 'OTS_TRAILING_GARBAGE' });
  });

  it('a tree cut short is refused as truncated', () => {
    const stamp = new Timestamp(msg);
    stamp.addAttestation(makeBitcoin(5));
    const bytes = stamp.serializeToBytes();
    expect(codeOf(() => Timestamp.deserialize(bytes.subarray(0, bytes.length - 1), msg))).toMatchObject({
      code: 'OTS_TRUNCATED_STREAM',
    });
  });

  it('anything but bytes is refused before reading', () => {
    for (const input of [null, undefined, 'ab', [0], {}, new ArrayBuffer(2)]) {
      expect(codeOf(() => Timestamp.deserialize(input as never, msg))).toMatchObject({
        name: 'TypeError',
        code: 'OTS_INVALID_ARGUMENT',
      });
    }
  });

  it('a third argument does not move the depth limit: 255 operations in a row are still read', () => {
    const bytes = chain(255).serializeToBytes();
    const read = (Timestamp.deserialize as (...args: unknown[]) => Timestamp)(bytes, new Uint8Array([1]), 200);
    expect(read.allAttestations()).toHaveLength(1);
  });

  it('an empty tree is not written and gives no bytes', () => {
    expect(codeOf(() => new Timestamp(msg).serializeToBytes())).toMatchObject({ code: 'OTS_EMPTY_TIMESTAMP' });
  });

  it('the bytes handed out are a fresh copy each time', () => {
    const stamp = new Timestamp(msg);
    stamp.addAttestation(makeBitcoin(5));
    const first = stamp.serializeToBytes();
    first.fill(0);
    expect(stamp.serializeToBytes()).not.toEqual(first);
  });

  it('reading the input does not keep it: changing the bytes afterwards leaves the tree as read', () => {
    const stamp = new Timestamp(msg);
    stamp.add(new OpAppend(new Uint8Array([9, 9]))).addAttestation(makeBitcoin(5));
    const bytes = stamp.serializeToBytes();
    const read = Timestamp.deserialize(bytes, msg);
    bytes.fill(0xee);
    expect(read.equals(stamp)).toBe(true);
  });

  it('a tree too deep to read is a malformed-data error', () => {
    // 256 appends cannot be built in memory through add + write, so the bytes are made by hand.
    const body: number[] = [];
    for (let i = 0; i < 256; i++) body.push(0xf0, 0x01, 0x00);
    body.push(0x00, ...makeBitcoin(1).tag, 0x01, 0x01);
    const error = codeOf(() => Timestamp.deserialize(new Uint8Array(body), new Uint8Array([1])));
    expect(error).toBeInstanceOf(DeserializationError);
    expect(error).toMatchObject({ code: 'OTS_TREE_TOO_DEEP' });
  });

  it('a tree too deep to write is the same code but not a malformed-data error', () => {
    const root = chain(255);
    let tip = root;
    while (tip.branches.length > 0) tip = tip.branches[0]!.stamp;
    tip.add(new OpSHA256()).addAttestation(makeBitcoin(2));
    const error = codeOf(() => root.serializeToBytes());
    expect(error).toBeInstanceOf(OtsError);
    expect(error).not.toBeInstanceOf(DeserializationError);
    expect(error).toMatchObject({ code: 'OTS_TREE_TOO_DEEP' });
  });
});

describe('a tree only holds the eight operations of the format', () => {
  const refused = { name: 'TypeError', code: 'OTS_INVALID_ARGUMENT' };

  it('a class that inherits from one of them is refused and the node stays as it was', () => {
    class Louder extends OpSHA256 {
      override call(input: Uint8Array): Uint8Array<ArrayBuffer> {
        return new Uint8Array([...super.call(input), 1]);
      }
    }
    const stamp = new Timestamp(msg);
    expect(codeOf(() => stamp.add(new Louder()))).toMatchObject(refused);
    expect(stamp.branches).toHaveLength(0);
  });

  it('an object that only looks like an operation is refused', () => {
    const lookalike = { tag: 0x99, tagName: 'custom', call: (m: Uint8Array) => m, equals: () => false };
    const stamp = new Timestamp(msg);
    expect(codeOf(() => stamp.add(lookalike as never))).toMatchObject(refused);
    expect(stamp.branches).toHaveLength(0);
  });

  it('a file hash that inherits from SHA-256 is refused', () => {
    class Mine extends OpSHA256 {}
    expect(codeOf(() => DetachedTimestampFile.fromHash(new Mine(), msg))).toMatchObject(refused);
    expect(codeOf(() => DetachedTimestampFile.fromBytes(new Mine(), msg))).toMatchObject(refused);
  });

  it('an operation has no way to be written or read by hand', () => {
    const op = new OpSHA256() as unknown as Record<string, unknown>;
    for (const member of ['serialize', 'hashFile']) expect(member in op).toBe(false);
    for (const member of ['deserialize', 'deserializeFromTag', 'MAX_MSG_LENGTH', 'MAX_RESULT_LENGTH']) {
      expect(member in OpSHA256).toBe(false);
    }
  });
});

describe('a tree and a file are written and read as bytes only', () => {
  it('neither has a method that takes a reader or a writer', () => {
    expect('serialize' in Timestamp.prototype).toBe(false);
    expect('serialize' in DetachedTimestampFile.prototype).toBe(false);
    expect('fromBytesWithHashOp' in DetachedTimestampFile).toBe(false);
  });

  it('fromBytes takes the legacy option: SHA-1 only with it', () => {
    const content = new Uint8Array([1, 2, 3]);
    expect(codeOf(() => DetachedTimestampFile.fromBytes(new OpSHA1(), content))).toMatchObject({
      code: 'OTS_WEAK_HASH',
    });
    const file = DetachedTimestampFile.fromBytes(new OpSHA1(), content, { allowWeakHashForLegacyInterop: true });
    expect(file.fileDigest()).toHaveLength(20);
  });
});

describe('an empty message under reverse or hexlify', () => {
  const empty = new Uint8Array(0);
  const one = new Uint8Array([7]);

  it.each([
    ['reverse', () => new OpReverse()],
    ['hexlify', () => new OpHexlify()],
  ] as const)('%s cannot be added to a node with an empty message, and the node keeps no branch', (_name, make) => {
    const stamp = new Timestamp(empty);
    expect(codeOf(() => stamp.add(make()))).toMatchObject({ code: 'OTS_OP_EXECUTION_FAILED' });
    expect(stamp.branches).toHaveLength(0);
  });

  it.each([
    ['reverse', () => new OpReverse()],
    ['hexlify', () => new OpHexlify()],
  ] as const)('a tree with %s is read over one byte and refused over none', (_name, make) => {
    const stamp = new Timestamp(one);
    stamp.add(make()).addAttestation(makeBitcoin(1));
    const bytes = stamp.serializeToBytes();
    expect(Timestamp.deserialize(bytes, one).equals(stamp)).toBe(true);
    const error = codeOf(() => Timestamp.deserialize(bytes, empty));
    expect(error).toBeInstanceOf(DeserializationError);
    expect(error).toMatchObject({ code: 'OTS_MALFORMED_DATA', cause: { code: 'OTS_OP_EXECUTION_FAILED' } });
  });

  it('a tree that hashes an empty message is read and written back', () => {
    const stamp = new Timestamp(empty);
    stamp.addAttestation(makeBitcoin(1));
    stamp.add(new OpSHA256()).addAttestation(makeBitcoin(2));
    const bytes = stamp.serializeToBytes();
    expect(Timestamp.deserialize(bytes, empty).serializeToBytes()).toEqual(bytes);
  });
});

// What an application that stamps does by hand: the digest, a nonce, a hash, and under that
// tip the tree a calendar answers with, which arrives without a file around it.
describe('a calendar answer merged under the tip it was asked for', () => {
  const digest = new Uint8Array(32).fill(3);
  const nonce = new Uint8Array(16).fill(5);
  const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

  /** The proof up to the message sent to the calendar. */
  function asked() {
    const file = DetachedTimestampFile.fromHash(new OpSHA256(), digest);
    const tip = file.timestamp.add(new OpAppend(nonce)).add(new OpSHA256());
    return { file, tip };
  }

  /** What a calendar answers for `commitment`: its own operations and a promise. */
  function answerFor(commitment: Uint8Array): Uint8Array {
    const tree = new Timestamp(commitment);
    tree
      .add(new OpAppend(new Uint8Array([1, 2, 3])))
      .add(new OpSHA256())
      .addAttestation(makePending('https://calendar.example'));
    return tree.serializeToBytes();
  }

  it('the file written afterwards is for the same digest and carries the promise of the calendar', () => {
    const { file, tip } = asked();
    tip.merge(Timestamp.deserialize(answerFor(tip.msg), tip.msg));

    const reread = DetachedTimestampFile.deserialize(file.serializeToBytes());
    expect(hex(reread.fileDigest())).toBe(hex(digest));
    expect(reread.timestamp.allAttestations().map(({ attestation }) => attestation)).toEqual([
      makePending('https://calendar.example'),
    ]);
  });

  it('an answer read for another message is refused when merged, and the proof stays as it was', () => {
    const { file, tip } = asked();
    const forAnother = Timestamp.deserialize(answerFor(tip.msg), new Uint8Array(32));

    expect(() => tip.merge(forAnother)).toThrow(expect.objectContaining({ code: 'OTS_MERGE_FAILED' }));
    expect(tip.branches).toHaveLength(0);
    expect(tip.attestations).toHaveLength(0);
    expect(hex(file.fileDigest())).toBe(hex(digest));
  });

  it('the tree inside a real file, read on its own with the digest of the file, is the tree of the file', () => {
    const raw = new Uint8Array(
      readFileSync(new URL('./fixtures/ots/opentimestamps-client/hello-world.txt.ots', import.meta.url)),
    );
    const file = DetachedTimestampFile.deserialize(raw);
    // 31 bytes of magic, the version, the tag of SHA-256 and its 32 bytes of digest.
    const tree = Timestamp.deserialize(raw.subarray(31 + 1 + 1 + 32), file.fileDigest());

    expect(tree.equals(file.timestamp)).toBe(true);
    expect(tree.allAttestations().map(({ msg, attestation }) => [hex(msg), attestation.kind])).toEqual([
      ['007ee445d23ad061af4a36b809501fab1ac4f2d7e7a739817dd0cbb7ec661b8a', 'bitcoin'],
    ]);
  });
});
