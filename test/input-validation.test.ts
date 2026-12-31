// test/input-validation.test.ts
// What enters through the public API is checked at the door: nothing is written that
// the reader refuses or reads back as something else, and a wrong type is an error, not a result.
import { runInNewContext } from 'node:vm';
import { describe, it, expect } from 'vitest';
import { StreamDeserializationContext, StreamSerializationContext } from '../src/context.js';
import { DetachedTimestampFile } from '../src/detached-timestamp-file.js';
import { PendingUriError, VerificationError, WeakHashError } from '../src/errors.js';
import { makeMerkleTree } from '../src/merkle.js';
import {
  type Attestation,
  makeBitcoin,
  makeLitecoin,
  makePending,
  makeUnknown,
  writeAttestation,
  parseAttestation,
  verifyAgainstBlockheader,
  verifyAgainstRawHeader,
} from '../src/notary.js';
import { OpAppend, OpHexlify, OpKECCAK256, OpPrepend, OpReverse, OpRIPEMD160, OpSHA1, OpSHA256 } from '../src/ops.js';
import { Timestamp, readTimestamp, writeTimestamp } from '../src/timestamp.js';
import { bytesToHex, hexToBytes, textToBytes } from '../src/utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const bad = (value: unknown): any => value;
const D32 = new Uint8Array(32).fill(7);
const PENDING = makePending('https://a.example').tag;
const BITCOIN = makeBitcoin(1).tag;
const LITECOIN = makeLitecoin(1).tag;
const OTHER = new Uint8Array(8).fill(9);
const uri = (text: string) => ({ uri: text, uriBytes: textToBytes(text) });

function thrown(call: () => unknown): { name?: string; code?: string } | undefined {
  try {
    call();
  } catch (e) {
    return e as { name?: string; code?: string };
  }
  return undefined;
}

type Rejected = readonly [rule: string, att: unknown, errorClass: new (...args: any[]) => Error, code: string];

const REJECTED: readonly Rejected[] = [
  ['a bitcoin attestation without a tag', { kind: 'bitcoin', height: 5 }, TypeError, 'OTS_INVALID_ARGUMENT'],
  ['a tag that is a number', { kind: 'bitcoin', tag: 8, height: 5 }, TypeError, 'OTS_INVALID_ARGUMENT'],
  ['a tag that is a plain array', { kind: 'bitcoin', tag: [...BITCOIN], height: 5 }, TypeError, 'OTS_INVALID_ARGUMENT'],
  ['a tag of 3 bytes', { kind: 'bitcoin', tag: BITCOIN.subarray(0, 3), height: 5 }, TypeError, 'OTS_INVALID_ARGUMENT'],
  [
    'bitcoin carrying the litecoin tag',
    { kind: 'bitcoin', tag: LITECOIN, height: 5 },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['bitcoin carrying the pending tag', { kind: 'bitcoin', tag: PENDING, height: 5 }, TypeError, 'OTS_INVALID_ARGUMENT'],
  [
    'litecoin carrying the bitcoin tag',
    { kind: 'litecoin', tag: BITCOIN, height: 5 },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['bitcoin without a height', { kind: 'bitcoin', tag: BITCOIN }, RangeError, 'OTS_OUT_OF_RANGE'],
  ['a height that is a string', { kind: 'bitcoin', tag: BITCOIN, height: '5' }, RangeError, 'OTS_OUT_OF_RANGE'],
  [
    'pending carrying the bitcoin tag',
    { kind: 'pending', tag: BITCOIN, ...uri('https://a.example') },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'pending without uriBytes',
    { kind: 'pending', tag: PENDING, uri: 'https://a.example' },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'uriBytes that is a string',
    { kind: 'pending', tag: PENDING, uri: 'x', uriBytes: 'x' },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'uriBytes that is a number',
    { kind: 'pending', tag: PENDING, uri: 'x', uriBytes: 5 },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'a uri next to empty uriBytes',
    { kind: 'pending', tag: PENDING, uri: 'x', uriBytes: new Uint8Array(0) },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'a URI of 1001 bytes',
    { kind: 'pending', tag: PENDING, ...uri('a'.repeat(1001)) },
    PendingUriError,
    'OTS_INVALID_URI',
  ],
  ['a URI with a space', { kind: 'pending', tag: PENDING, ...uri('a b') }, PendingUriError, 'OTS_INVALID_URI'],
  [
    'a uri that is not what uriBytes spell',
    { kind: 'pending', tag: PENDING, uri: 'https://good.example', uriBytes: textToBytes('https://other.example') },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'a uri that is a number',
    { kind: 'pending', tag: PENDING, uri: 42, uriBytes: textToBytes('42') },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'unknown carrying the bitcoin tag',
    { kind: 'unknown', tag: BITCOIN, payload: new Uint8Array([5]) },
    RangeError,
    'OTS_OUT_OF_RANGE',
  ],
  [
    'unknown with a tag of 7 bytes',
    { kind: 'unknown', tag: new Uint8Array(7), payload: new Uint8Array(1) },
    RangeError,
    'OTS_OUT_OF_RANGE',
  ],
  [
    'unknown with a tag that is a string of 8 characters',
    { kind: 'unknown', tag: '12345678', payload: new Uint8Array(1) },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['unknown without a tag', { kind: 'unknown', payload: new Uint8Array(1) }, TypeError, 'OTS_INVALID_ARGUMENT'],
  [
    'unknown with a tag that is an array of 8 numbers',
    { kind: 'unknown', tag: [1, 2, 3, 4, 5, 6, 7, 8], payload: new Uint8Array(1) },
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['unknown without a payload', { kind: 'unknown', tag: OTHER }, TypeError, 'OTS_INVALID_ARGUMENT'],
  [
    'unknown with a payload of 8193 bytes',
    { kind: 'unknown', tag: OTHER, payload: new Uint8Array(8193) },
    RangeError,
    'OTS_OUT_OF_RANGE',
  ],
  ['a kind that does not exist', { kind: 'x', tag: BITCOIN }, TypeError, 'OTS_INVALID_ARGUMENT'],
  ['something that is not an object', null, TypeError, 'OTS_INVALID_ARGUMENT'],
];

const ACCEPTED: ReadonlyArray<readonly [string, Attestation]> = [
  ['pending', { kind: 'pending', tag: PENDING, ...uri('https://a.example') }],
  ['pending with an empty URI', { kind: 'pending', tag: PENDING, ...uri('') }],
  ['pending with a URI of 1 byte', { kind: 'pending', tag: PENDING, ...uri('a') }],
  ['pending with a URI of 1000 bytes', { kind: 'pending', tag: PENDING, ...uri('a'.repeat(1000)) }],
  ['bitcoin', { kind: 'bitcoin', tag: BITCOIN, height: 5 }],
  ['litecoin at the highest height', { kind: 'litecoin', tag: LITECOIN, height: 2 ** 32 - 1 }],
  ['unknown with an empty payload', { kind: 'unknown', tag: OTHER, payload: new Uint8Array(0) }],
  ['unknown with a payload of 8192 bytes', { kind: 'unknown', tag: OTHER, payload: new Uint8Array(8192) }],
];

/** The door a hand-written attestation goes through before it is written. */
const serializeAttestation = (ctx: StreamSerializationContext, att: Attestation): void =>
  writeAttestation(ctx, parseAttestation(att));

describe('an attestation written by hand', () => {
  it.each(REJECTED)('addAttestation refuses %s and leaves the node as it was', (_rule, att, errorClass, code) => {
    const ts = new Timestamp(D32);
    ts.addAttestation(makeBitcoin(1));
    const error = thrown(() => ts.addAttestation(bad(att)));
    expect(error).toBeInstanceOf(errorClass);
    expect(error?.code).toBe(code);
    expect(ts.attestations).toEqual([makeBitcoin(1)]);
  });

  it.each(REJECTED)('serializeAttestation refuses %s and writes nothing', (_rule, att, errorClass, code) => {
    const ctx = new StreamSerializationContext();
    const error = thrown(() => serializeAttestation(ctx, bad(att)));
    expect(error).toBeInstanceOf(errorClass);
    expect(error?.code).toBe(code);
    expect(ctx.getOutput().length).toBe(0);
  });

  it.each(ACCEPTED)('a well-formed %s is kept and reads back field by field', (_rule, att) => {
    const file = DetachedTimestampFile.fromHash(new OpSHA256(), D32);
    file.timestamp.addAttestation(att);
    expect(file.timestamp.attestations).toEqual([att]);
    const reread = DetachedTimestampFile.deserialize(file.serializeToBytes());
    expect(reread.timestamp.attestations).toEqual([att]);
  });

  it('a field the format does not have is not kept', () => {
    const ts = new Timestamp(D32);
    ts.addAttestation(bad({ kind: 'bitcoin', tag: BITCOIN, height: 5, extra: 1 }));
    expect(Object.keys(ts.attestations[0]!)).toEqual(['kind', 'tag', 'height']);
  });

  it('makePending refuses a URI that is not a string', () => {
    const error = thrown(() => makePending(bad(5)));
    expect(error).toBeInstanceOf(TypeError);
    expect(error?.code).toBe('OTS_INVALID_ARGUMENT');
  });
});

describe('the argument of append and prepend is 1 to 4096 bytes, what the reader accepts', () => {
  it.each([
    ['append', OpAppend],
    ['prepend', OpPrepend],
  ] as const)('%s', (_name, OpClass) => {
    for (const length of [0, 4097]) {
      const error = thrown(() => new OpClass(new Uint8Array(length)));
      expect(error).toBeInstanceOf(RangeError);
      expect(error?.code).toBe('OTS_OUT_OF_RANGE');
    }
    for (const length of [1, 4096]) {
      const ts = new Timestamp(new Uint8Array(0));
      ts.add(new OpClass(new Uint8Array(length))).addAttestation(makeBitcoin(1));
      const ctx = new StreamSerializationContext();
      writeTimestamp(ctx, ts);
      const reread = readTimestamp(new StreamDeserializationContext(ctx.getOutput()), new Uint8Array(0));
      expect(reread.equals(ts)).toBe(true);
    }
  });
});

describe('a file hashed with SHA-1 or RIPEMD-160 is only built with the explicit legacy option', () => {
  const weak = [
    ['sha1', () => new OpSHA1()],
    ['ripemd160', () => new OpRIPEMD160()],
  ] as const;
  const D20 = new Uint8Array(20).fill(1);
  const yes = { allowWeakHashForLegacyInterop: true };
  const builders: ReadonlyArray<
    readonly [string, (op: OpSHA1 | OpRIPEMD160, options?: unknown) => DetachedTimestampFile]
  > = [
    ['fromHash', (op, options) => DetachedTimestampFile.fromHash(op, D20, bad(options))],
    ['the constructor', (op, options) => new DetachedTimestampFile(op, new Timestamp(D20), bad(options))],
    ['fromBytes', (op, options) => DetachedTimestampFile.fromBytes(op, D20, bad(options))],
  ];

  describe.each(weak)('%s', (name, makeOp) => {
    it.each(builders)('%s refuses it without the option', (_builder, build) => {
      for (const options of [undefined, {}, { allowWeakHashForLegacyInterop: false }]) {
        const error = thrown(() => build(makeOp(), options));
        expect(error).toBeInstanceOf(WeakHashError);
        expect(error?.code).toBe('OTS_WEAK_HASH');
      }
    });

    it.each(builders)('%s refuses an option that is not exactly true', (_builder, build) => {
      for (const value of ['no', 1, {}]) {
        expect(thrown(() => build(makeOp(), { allowWeakHashForLegacyInterop: value }))).toBeInstanceOf(WeakHashError);
      }
    });

    it.each(builders)('%s builds it with the option', (_builder, build) => {
      expect(build(makeOp(), yes).fileHashOp.tagName).toBe(name);
    });

    it('fromHash refuses it before it looks at the digest', () => {
      for (const digest of ['abc', new Uint8Array(4097)]) {
        const error = thrown(() => DetachedTimestampFile.fromHash(makeOp(), bad(digest)));
        expect(error).toBeInstanceOf(WeakHashError);
        expect(error?.code).toBe('OTS_WEAK_HASH');
      }
    });

    it('fromBytes never builds it', () => {
      expect(thrown(() => DetachedTimestampFile.fromBytes(makeOp(), D20))).toBeInstanceOf(WeakHashError);
    });

    it('a file that already carries it is still read and rewritten', () => {
      const file = DetachedTimestampFile.fromHash(makeOp(), D20, yes);
      file.timestamp.addAttestation(makeBitcoin(1));
      const bytes = file.serializeToBytes();
      const reread = DetachedTimestampFile.deserialize(bytes);
      expect(reread.fileHashOp.tagName).toBe(name);
      expect(reread.serializeToBytes()).toEqual(bytes);
    });
  });

  it('SHA-256 needs no option', () => {
    expect(DetachedTimestampFile.fromHash(new OpSHA256(), D32).fileHashOp.tagName).toBe('sha256');
  });

  it('fromHash refuses what is not a file hash before it looks at the digest', () => {
    // Both refusals carry the same code: only the message tells which argument was looked at first.
    for (const digest of ['abc', new Uint8Array(4097)]) {
      for (const op of [new OpReverse(), null]) {
        const error = thrown(() => DetachedTimestampFile.fromHash(bad(op), bad(digest))) as Error & { code?: string };
        expect(error.code).toBe('OTS_INVALID_ARGUMENT');
        expect(error.message).toContain('fileHashOp');
      }
    }
  });
});

describe('a value of the wrong type is an error with a code, never a result', () => {
  const ts = () => new Timestamp(D32);
  const header = new Uint8Array(80);
  const block = { merkleroot: '00'.repeat(32), time: 1 };

  const INVALID_ARGUMENT: ReadonlyArray<readonly [string, () => unknown]> = [
    ...[new OpSHA256(), new OpSHA1(), new OpRIPEMD160(), new OpKECCAK256(), new OpReverse(), new OpHexlify()].map(
      (op) => [`${op.tagName} applied to a string`, () => op.call(bad('abc'))] as const,
    ),
    ['append applied to a plain array', () => new OpAppend(new Uint8Array([1])).call(bad([1, 2]))],
    ['prepend applied to nothing', () => new OpPrepend(new Uint8Array([1])).call(bad(undefined))],
    ['add with something that is not an operation', () => ts().add(bad({}))],
    ['add with null', () => ts().add(bad(null))],
    ['a Merkle tree of something that is not an array', () => makeMerkleTree(bad(null))],
  ];

  it.each(INVALID_ARGUMENT)('%s', (_rule, call) => {
    const error = thrown(call);
    expect(error).toBeInstanceOf(TypeError);
    expect(error?.code).toBe('OTS_INVALID_ARGUMENT');
  });

  const NOT_VERIFIED: ReadonlyArray<readonly [string, () => unknown]> = [
    ['a raw header checked against a digest that is null', () => verifyAgainstRawHeader(bad(null), header)],
    [
      'a raw header checked against a digest that is a plain array',
      () => verifyAgainstRawHeader(bad(Array(32).fill(0)), header),
    ],
    ['a block checked against a digest that is null', () => verifyAgainstBlockheader(bad(null), block)],
    [
      'a block checked against a digest that is a plain array',
      () => verifyAgainstBlockheader(bad(Array(32).fill(0)), block),
    ],
    ['a block that is null', () => verifyAgainstBlockheader(new Uint8Array(32), bad(null))],
  ];

  it.each(NOT_VERIFIED)('%s does not verify', (_rule, call) => {
    const error = thrown(call);
    expect(error).toBeInstanceOf(VerificationError);
    expect(error?.code).toBe('OTS_VERIFICATION_FAILED');
  });

  it('makeUnknown still builds what a hand-written unknown may hold', () => {
    expect(makeUnknown(OTHER, new Uint8Array(0)).payload.length).toBe(0);
  });
});

// Another realm (an iframe, a jsdom or vm test sandbox) has its own Uint8Array constructor.
describe('bytes of another realm are bytes', () => {
  const foreign = (bytes: Uint8Array): Uint8Array =>
    runInNewContext('new Uint8Array(bytes)', { bytes: [...bytes] }) as Uint8Array;
  const hex = (bytes: Uint8Array) => bytesToHex(new Uint8Array(bytes));
  const treeBytes = (stamp: Timestamp) => hex(stamp.serializeToBytes());
  const withAttestation = (att: Attestation) => {
    const stamp = new Timestamp(D32);
    stamp.addAttestation(att);
    return treeBytes(stamp);
  };
  const ARG = new Uint8Array([1, 2, 3]);
  const BARE_TREE = new Timestamp(D32);
  BARE_TREE.add(new OpSHA256()).addAttestation(makeBitcoin(5));
  const TREE_BYTES = BARE_TREE.serializeToBytes();
  // Block 358391, the one hello-world.txt.ots is attested in.
  const ROOT = hexToBytes('007ee445d23ad061af4a36b809501fab1ac4f2d7e7a739817dd0cbb7ec661b8a');
  const HEADER = new Uint8Array(80);
  HEADER.set(ROOT, 36);
  HEADER.set([0x5e, 0x39, 0x67, 0x55], 68);

  const SAME_RESULT: ReadonlyArray<readonly [string, (wrap: (b: Uint8Array) => Uint8Array) => unknown]> = [
    ['the message of a tree', (w) => hex(new Timestamp(w(D32)).msg)],
    ['the digest of a file', (w) => hex(DetachedTimestampFile.fromHash(new OpSHA256(), w(D32)).fileDigest())],
    ['the content of a file', (w) => hex(DetachedTimestampFile.fromBytes(new OpSHA256(), w(D32)).fileDigest())],
    ['a bare tree', (w) => treeBytes(Timestamp.deserialize(w(TREE_BYTES), D32))],
    ['the message a bare tree starts from', (w) => treeBytes(Timestamp.deserialize(TREE_BYTES, w(D32)))],
    ['the argument of append', (w) => hex(new OpAppend(w(ARG)).call(D32))],
    ['the argument of prepend', (w) => hex(new OpPrepend(w(ARG)).call(D32))],
    ...[
      new OpAppend(ARG),
      new OpPrepend(ARG),
      new OpReverse(),
      new OpHexlify(),
      new OpSHA1(),
      new OpRIPEMD160(),
      new OpSHA256(),
      new OpKECCAK256(),
    ].map(
      (op) =>
        [`the message ${op.tagName} applies to`, (w: (b: Uint8Array) => Uint8Array) => hex(op.call(w(D32)))] as const,
    ),
    ['the tag of an unknown attestation', (w) => withAttestation(makeUnknown(w(OTHER), ARG))],
    ['the payload of an unknown attestation', (w) => withAttestation(makeUnknown(OTHER, w(ARG)))],
    [
      'the tag of a hand-written Bitcoin attestation',
      (w) => withAttestation({ kind: 'bitcoin', tag: w(BITCOIN), height: 5 }),
    ],
    [
      'the tag of a hand-written Litecoin attestation',
      (w) => withAttestation({ kind: 'litecoin', tag: w(LITECOIN), height: 5 }),
    ],
    [
      'the tag and URI of a hand-written pending attestation',
      (w) =>
        withAttestation({
          kind: 'pending',
          tag: w(PENDING),
          uri: 'https://a.example',
          uriBytes: w(textToBytes('https://a.example')),
        }),
    ],
    [
      'the tag and payload of a hand-written unknown attestation',
      (w) => withAttestation({ kind: 'unknown', tag: w(OTHER), payload: w(ARG) }),
    ],
    ['the digest checked against a raw header', (w) => verifyAgainstRawHeader(w(ROOT), HEADER)],
    ['the raw header a digest is checked against', (w) => verifyAgainstRawHeader(ROOT, w(HEADER))],
    [
      'the digest checked against a block',
      (w) => verifyAgainstBlockheader(w(ROOT), { merkleroot: bytesToHex(ROOT.slice().reverse()), time: 1432827678 }),
    ],
  ];

  it.each(SAME_RESULT)('%s gives the same result from another realm', (_rule, run) => {
    expect(run(foreign)).toEqual(run((bytes) => bytes));
  });
});

describe('only a real Uint8Array is bytes', () => {
  const NOT_BYTES: ReadonlyArray<readonly [string, unknown]> = [
    ['an ArrayBuffer', new ArrayBuffer(32)],
    ['a DataView', new DataView(new ArrayBuffer(32))],
    ['a Uint16Array', new Uint16Array(16)],
    ['a Uint8ClampedArray', new Uint8ClampedArray(32)],
    ['a Uint16Array of another realm', runInNewContext('new Uint16Array(16)')],
    ['a plain array', Array(32).fill(0)],
    ['an object that names itself Uint8Array', { [Symbol.toStringTag]: 'Uint8Array', length: 32 }],
  ];

  it.each(NOT_BYTES)('%s is refused', (_rule, value) => {
    const error = thrown(() => new Timestamp(bad(value)));
    expect(error).toBeInstanceOf(TypeError);
    expect(error?.code).toBe('OTS_INVALID_ARGUMENT');
  });

  it('an object that borrows the Uint8Array prototype is refused with a code', () => {
    const error = thrown(() => new Timestamp(bad(Object.create(Uint8Array.prototype))));
    expect(error).toBeInstanceOf(TypeError);
    expect(error?.code).toBe('OTS_INVALID_ARGUMENT');
  });
});
