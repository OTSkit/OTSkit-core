// test/input-validation.test.ts
// What enters through the public API is checked at the door: nothing is written that
// the reader refuses or reads back as something else, and a wrong type is an error, not a result.
import { describe, it, expect } from 'vitest';
import { StreamDeserializationContext, StreamSerializationContext } from '../src/context.js';
import { DetachedTimestampFile } from '../src/detached-timestamp-file.js';
import { InvalidUriError, VerificationError, WeakHashError } from '../src/errors.js';
import { makeMerkleTree } from '../src/merkle.js';
import {
  type Attestation,
  makeBitcoin,
  makeLitecoin,
  makePending,
  makeUnknown,
  serializeAttestation,
  verifyAgainstBlockheader,
  verifyAgainstRawHeader,
  verifyBitcoinAttestation,
} from '../src/notary.js';
import { OpAppend, OpHexlify, OpKECCAK256, OpPrepend, OpReverse, OpRIPEMD160, OpSHA1, OpSHA256 } from '../src/ops.js';
import { Timestamp } from '../src/timestamp.js';
import { textToBytes } from '../src/utils.js';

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
  ['an empty URI', { kind: 'pending', tag: PENDING, ...uri('') }, InvalidUriError, 'OTS_INVALID_URI'],
  [
    'a URI of 1001 bytes',
    { kind: 'pending', tag: PENDING, ...uri('a'.repeat(1001)) },
    InvalidUriError,
    'OTS_INVALID_URI',
  ],
  ['a URI with a space', { kind: 'pending', tag: PENDING, ...uri('a b') }, InvalidUriError, 'OTS_INVALID_URI'],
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
  ['pending with a URI of 1 byte', { kind: 'pending', tag: PENDING, ...uri('a') }],
  ['pending with a URI of 1000 bytes', { kind: 'pending', tag: PENDING, ...uri('a'.repeat(1000)) }],
  ['bitcoin', { kind: 'bitcoin', tag: BITCOIN, height: 5 }],
  ['litecoin at the highest height', { kind: 'litecoin', tag: LITECOIN, height: 2 ** 32 - 1 }],
  ['unknown with an empty payload', { kind: 'unknown', tag: OTHER, payload: new Uint8Array(0) }],
  ['unknown with a payload of 8192 bytes', { kind: 'unknown', tag: OTHER, payload: new Uint8Array(8192) }],
];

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
      ts.serialize(ctx);
      const reread = Timestamp.deserialize(new StreamDeserializationContext(ctx.getOutput()), new Uint8Array(0));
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
    ['fromBytesWithHashOp', (op, options) => DetachedTimestampFile.fromBytesWithHashOp(op, D20, bad(options))],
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
    ['addExisting with something that is not an operation', () => ts().addExisting(bad(null), ts())],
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
    ['an attestation that is null', () => verifyBitcoinAttestation(new Uint8Array(32), bad(null), header, 1)],
    [
      'an attestation that is not a bitcoin one',
      () => verifyBitcoinAttestation(new Uint8Array(32), bad(makeLitecoin(1)), header, 1),
    ],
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
