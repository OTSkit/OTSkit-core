import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { DetachedTimestampFile } from '../src/detached-timestamp-file.js';
import { Timestamp, readTimestamp, writeTimestamp } from '../src/timestamp.js';
import { OtsError } from '../src/errors.js';
import { StreamDeserializationContext, StreamSerializationContext } from '../src/context.js';
import { makeBitcoin, makeLitecoin, makePending, makeUnknown, type Attestation } from '../src/notary.js';
import {
  type Op,
  OpAppend,
  OpPrepend,
  OpReverse,
  OpHexlify,
  OpSHA1,
  OpRIPEMD160,
  OpSHA256,
  OpKECCAK256,
} from '../src/ops.js';
import { bytesToHex } from '../src/utils.js';

// Properties over generated input: what must hold for ANY bytes and ANY tree, not for one example.
// A failure prints `seed` and `path`: pass them to that fc.assert to replay it, then pin the
// shrunk bytes as an ordinary test next to the rule they break.

const fixture = (name: string) => new URL(`./fixtures/ots/${name}`, import.meta.url);
const manifest = JSON.parse(readFileSync(fixture('manifest.json'), 'utf8')) as {
  files: Array<{ path: string; valid: boolean }>;
};
const load = (file: { path: string }) => new Uint8Array(readFileSync(fixture(file.path)));
const corpus = manifest.files.map(load);
const validCorpus = manifest.files.filter((file) => file.valid).map(load);

/** Magic + version of a real file: what gets random bytes past the first check. */
const HEADER = validCorpus[0]!.subarray(0, 32);

const concat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));

/** The reader's only two outcomes: a file, or an error of this library with its code. */
function readFile(bytes: Uint8Array): DetachedTimestampFile | undefined {
  try {
    return DetachedTimestampFile.deserialize(bytes);
  } catch (err) {
    expect(err).toBeInstanceOf(OtsError);
    expect((err as OtsError).code).toMatch(/^OTS_/);
    return undefined;
  }
}

/** Every attestation with the message it commits to, in an order that does not depend on how the tree was built. */
function attestationsOf(timestamp: Timestamp): string[] {
  return timestamp
    .allAttestations()
    .map(
      ({ msg, attestation }) =>
        `${bytesToHex(msg)} ${JSON.stringify(attestation, (_, v: unknown) => (v instanceof Uint8Array ? bytesToHex(v) : v))}`,
    )
    .sort();
}

/** Whatever was read is written, read back as the same file, and written again byte for byte. */
function expectStable(file: DetachedTimestampFile | undefined): void {
  if (file === undefined) return;
  const written = file.serializeToBytes();
  const reread = DetachedTimestampFile.deserialize(written);
  expect(reread.equals(file)).toBe(true);
  expect(file.equals(reread)).toBe(true);
  expect(bytesToHex(reread.serializeToBytes())).toBe(bytesToHex(written));
  expect(attestationsOf(reread.timestamp)).toEqual(attestationsOf(file.timestamp));
}

// Whole pieces of the format (a sibling marker, an attestation, an operation) with some noise
// in between: most bodies are almost a tree, so the reader gets deep before it accepts or refuses.
const hex = (text: string) => Uint8Array.from(Buffer.from(text.replaceAll(' ', ''), 'hex'));
const formatBytes = fc.oneof(
  { weight: 4, arbitrary: fc.constant(hex('ff')) },
  {
    weight: 4,
    arbitrary: fc.nat({ max: 127 }).map((height) => concat(hex('00 0588960d73d71901 01'), Uint8Array.of(height))),
  },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom('00 83dfe30d2ef90c8e 03 026162', '00 06869a0d73d71b45 01 07', '00 0102030405060708 00')
      .map(hex),
  },
  {
    weight: 4,
    arbitrary: fc.constantFrom('f0 01 41', 'f1 01 41', 'f0 02 4142', 'f2', 'f3', '08', '02', '03', '67').map(hex),
  },
  { weight: 1, arbitrary: fc.uint8Array({ maxLength: 4 }) },
);
const fileBody = fc
  .tuple(
    fc.constantFrom([0x08, 32], [0x02, 20], [0x03, 20], [0x67, 32], [0x08, 31]),
    fc.uint8Array({ minLength: 32, maxLength: 32 }),
    fc.array(formatBytes, { maxLength: 40 }),
  )
  .map(([[hashTag, digestLength], digest, chunks]) =>
    concat(HEADER, Uint8Array.of(hashTag), digest.subarray(0, digestLength), ...chunks),
  );

describe('reading a .ots file from untrusted bytes', () => {
  it('gives a file that round-trips or an OtsError, for any body after a valid header', () => {
    fc.assert(
      fc.property(fileBody, (bytes) => expectStable(readFile(bytes))),
      { numRuns: 500 },
    );
  });

  // The properties around this one take the reader's word for what is a file. Here the bytes are
  // put together by hand from the format's tags, and what must come out is worked out with plain
  // concatenation: a reader that refused them, or dropped a step, would not get away with it.
  it('reads a file written by hand as the digest, the steps and the heights that were put in it', () => {
    const step = fc.tuple(fc.constantFrom('append', 'prepend'), fc.uint8Array({ minLength: 1, maxLength: 8 }));
    const heights = fc.uniqueArray(fc.nat({ max: 127 }), { minLength: 1, maxLength: 3 });
    fc.assert(
      fc.property(
        fc.uint8Array({ minLength: 32, maxLength: 32 }),
        fc.array(step, { maxLength: 6 }),
        heights,
        (digest, steps, blocks) => {
          let msg = digest;
          const body = [HEADER, hex('08'), digest];
          for (const [side, arg] of steps) {
            body.push(hex(side === 'append' ? 'f0' : 'f1'), Uint8Array.of(arg.length), arg);
            msg = side === 'append' ? concat(msg, arg) : concat(arg, msg);
          }
          // Every attestation but the last is announced by ff; a height under 128 is one byte.
          blocks.forEach((height, i) =>
            body.push(hex(i < blocks.length - 1 ? 'ff' : ''), hex('00 0588960d73d71901 01'), Uint8Array.of(height)),
          );

          const file = DetachedTimestampFile.deserialize(concat(...body));

          expect(file.fileHashOp.tagName).toBe('sha256');
          expect(bytesToHex(file.fileDigest())).toBe(bytesToHex(digest));
          const found = file.timestamp
            .allAttestations()
            .map(({ msg: at, attestation }) => [
              bytesToHex(at),
              attestation.kind,
              'height' in attestation && attestation.height,
            ]);
          expect(found.sort()).toEqual(blocks.map((height) => [bytesToHex(msg), 'bitcoin', height]).sort());
        },
      ),
      { numRuns: 300 },
    );
  });

  it('gives a file that round-trips or an OtsError, for any real file with a few bytes changed', () => {
    const edit = fc.tuple(fc.nat(), fc.constantFrom('flip', 'set', 'delete', 'insert'), fc.nat({ max: 255 }));
    fc.assert(
      fc.property(fc.constantFrom(...corpus), fc.array(edit, { minLength: 1, maxLength: 4 }), (file, edits) => {
        const bytes = [...file];
        for (const [position, kind, value] of edits) {
          const at = position % bytes.length;
          if (kind === 'flip') bytes[at] = bytes[at]! ^ (1 << (value % 8));
          else if (kind === 'set') bytes[at] = value;
          else if (kind === 'delete') bytes.splice(at, 1);
          else bytes.splice(at, 0, value);
        }
        expectStable(readFile(Uint8Array.from(bytes)));
      }),
      { numRuns: 500 },
    );
  });

  it('refuses a valid file cut anywhere before its end', () => {
    fc.assert(
      fc.property(fc.constantFrom(...validCorpus), fc.nat(), (file, cut) => {
        expect(readFile(file.subarray(0, cut % file.length))).toBeUndefined();
      }),
      { numRuns: 300 },
    );
  });

  it('refuses a valid file with anything after its end, as trailing garbage', () => {
    fc.assert(
      fc.property(fc.constantFrom(...validCorpus), fc.uint8Array({ minLength: 1, maxLength: 8 }), (file, extra) => {
        expect(() => DetachedTimestampFile.deserialize(concat(file, extra))).toThrow(
          expect.objectContaining({ code: 'OTS_TRAILING_GARBAGE' }),
        );
      }),
      { numRuns: 300 },
    );
  });
});

// ---- generated trees -------------------------------------------------------------------------

/** What to hang from a node. The tree is built from it through the public API, in the order given. */
interface Shape {
  attestations: readonly Attestation[];
  branches: ReadonlyArray<readonly [Op, Shape]>;
}

const argument = fc.uint8Array({ minLength: 1, maxLength: 12 });
const operation: fc.Arbitrary<Op> = fc.oneof(
  argument.map((arg) => new OpAppend(arg)),
  argument.map((arg) => new OpPrepend(arg)),
  // Few arguments on purpose: siblings that share a prefix, and the same op arriving twice.
  fc.constantFrom('41', '4142', '414243').map((arg) => new OpAppend(hex(arg))),
  fc.constantFrom(OpReverse, OpHexlify, OpSHA1, OpRIPEMD160, OpSHA256, OpKECCAK256).map((UnaryOp) => new UnaryOp()),
);
const height = fc.oneof(fc.nat({ max: 3 }), fc.integer({ min: 0, max: 2 ** 32 - 1 }));
const attestation: fc.Arbitrary<Attestation> = fc.oneof(
  height.map(makeBitcoin),
  height.map(makeLitecoin),
  fc.constantFrom('https://a.example', 'https://a.example/b', 'x').map(makePending),
  fc
    .tuple(fc.constantFrom('0102030405060708', '30fe8087b5c7ead7'), fc.uint8Array({ maxLength: 12 }))
    .map(([tag, payload]) => makeUnknown(hex(tag), payload)),
);
const shape = fc.letrec<{ node: Shape }>((tie) => ({
  node: fc.record({
    attestations: fc.array(attestation, { maxLength: 3 }),
    branches: fc.oneof(
      { depthSize: 'small', maxDepth: 5, withCrossShrink: true },
      fc.constant([]),
      fc.array(fc.tuple(operation, tie('node')), { maxLength: 3 }),
    ),
  }),
})).node;
const message = fc.uint8Array({ minLength: 1, maxLength: 40 });

function grow(node: Timestamp, { attestations, branches }: Shape): void {
  for (const each of attestations) node.addAttestation(each);
  for (const [op, below] of branches) grow(node.add(op), below);
}

/** A node with nothing on it cannot be written: every leaf left bare gets one attestation. */
function seal(node: Timestamp): void {
  if (node.attestations.length + node.branches.length === 0) node.addAttestation(makeBitcoin(0));
  for (const { stamp } of node.branches) seal(stamp);
}

function build(msg: Uint8Array, ...shapes: Shape[]): Timestamp {
  const root = new Timestamp(msg);
  for (const each of shapes) grow(root, each);
  seal(root);
  return root;
}

function write(timestamp: Timestamp): Uint8Array {
  const ctx = new StreamSerializationContext();
  writeTimestamp(ctx, timestamp);
  return ctx.getOutput();
}

const reversed = ({ attestations, branches }: Shape): Shape => ({
  attestations: [...attestations].reverse(),
  branches: [...branches].reverse().map(([op, below]) => [op, reversed(below)]),
});

describe('a tree built through the API', () => {
  it('is read back as the same tree from the bytes it writes, and those bytes are written again', () => {
    fc.assert(
      fc.property(message, shape, (msg, description) => {
        const tree = build(msg, description);
        const written = write(tree);
        const ctx = new StreamDeserializationContext(written);
        const reread = readTimestamp(ctx, msg);
        ctx.assertEof();
        expect(reread.equals(tree)).toBe(true);
        expect(tree.equals(reread)).toBe(true);
        expect(bytesToHex(write(reread))).toBe(bytesToHex(written));
        expect(attestationsOf(reread)).toEqual(attestationsOf(tree));
      }),
      { numRuns: 300 },
    );
  });

  it('writes the same bytes whatever the order its attestations and branches were added in', () => {
    fc.assert(
      fc.property(message, shape, (msg, description) => {
        expect(bytesToHex(write(build(msg, reversed(description))))).toBe(bytesToHex(write(build(msg, description))));
      }),
      { numRuns: 300 },
    );
  });

  it('ends exactly where it was written, so the next tree in the same stream is read whole', () => {
    fc.assert(
      fc.property(message, shape, message, shape, (firstMsg, first, secondMsg, second) => {
        const [a, b] = [build(firstMsg, first), build(secondMsg, second)];
        const ctx = new StreamDeserializationContext(concat(write(a), write(b)));
        expect(readTimestamp(ctx, firstMsg).equals(a)).toBe(true);
        expect(readTimestamp(ctx, secondMsg).equals(b)).toBe(true);
        ctx.assertEof();
      }),
      { numRuns: 300 },
    );
  });
});

// Trees that share no node: each side of a comparison is built on its own. A node that two
// branches share (the Merkle cross-link) is written once per path, and is not covered here.
describe('merging trees of the same message', () => {
  const merged = (msg: Uint8Array, into: Shape, ...others: Shape[]): Timestamp => {
    const tree = build(msg, into);
    for (const other of others) tree.merge(build(msg, other));
    return tree;
  };

  it('changes nothing when a tree is merged with a copy of itself', () => {
    fc.assert(
      fc.property(message, shape, (msg, a) => {
        expect(bytesToHex(write(merged(msg, a, a)))).toBe(bytesToHex(write(build(msg, a))));
      }),
      { numRuns: 300 },
    );
  });

  it('gives the same tree whichever of the two is merged into the other', () => {
    fc.assert(
      fc.property(message, shape, shape, (msg, a, b) => {
        const [ab, ba] = [merged(msg, a, b), merged(msg, b, a)];
        expect(ab.equals(ba)).toBe(true);
        expect(bytesToHex(write(ab))).toBe(bytesToHex(write(ba)));
      }),
      { numRuns: 300 },
    );
  });

  it('gives the same tree however three are grouped', () => {
    fc.assert(
      fc.property(message, shape, shape, shape, (msg, a, b, c) => {
        const grouped = build(msg, a);
        grouped.merge(merged(msg, b, c));
        expect(bytesToHex(write(grouped))).toBe(bytesToHex(write(merged(msg, a, b, c))));
      }),
      { numRuns: 300 },
    );
  });

  it('keeps every attestation of both trees under the message it had', () => {
    fc.assert(
      fc.property(message, shape, shape, (msg, a, b) => {
        // As sets: two paths can reach the same message (append 41 then 42, or append 4142).
        const all = (tree: Timestamp) => new Set(attestationsOf(tree));
        expect(all(merged(msg, a, b))).toEqual(new Set([...all(build(msg, a)), ...all(build(msg, b))]));
      }),
      { numRuns: 300 },
    );
  });

  it('leaves the merged tree as it was, also after the result keeps growing', () => {
    fc.assert(
      fc.property(message, shape, shape, shape, (msg, a, b, c) => {
        const [result, source] = [build(msg, a), build(msg, b)];
        const before = bytesToHex(write(source));
        result.merge(source);
        result.merge(build(msg, c));
        expect(bytesToHex(write(source))).toBe(before);
      }),
      { numRuns: 300 },
    );
  });
});
