// test/error-codes.test.ts
// A wrong call keeps its native class (TypeError / RangeError / Error) and also carries a code.
import { describe, it, expect } from 'vitest';
import { StreamDeserializationContext, StreamSerializationContext } from '../src/context.js';
import { DetachedTimestampFile } from '../src/detached-timestamp-file.js';
import { catSha256, makeMerkleTree } from '../src/merkle.js';
import { makeBitcoin, makeLitecoin, makeUnknown } from '../src/notary.js';
import { OpAppend, OpSHA256, buildTagTable } from '../src/ops.js';
import { Timestamp } from '../src/timestamp.js';
import { hexToBytes } from '../src/utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const bad = (value: unknown): any => value;
const D32 = new Uint8Array(32);
const ts = () => new Timestamp(D32);
const TAG = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const BITCOIN_TAG = hexToBytes('0588960d73d71901');

const CASES: ReadonlyArray<readonly [string, () => unknown, ErrorConstructor, string]> = [
  [
    'reading from something that is not bytes',
    () => new StreamDeserializationContext(bad('x')),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'reading a negative number of bytes',
    () => new StreamDeserializationContext(D32).read(-1),
    RangeError,
    'OTS_OUT_OF_RANGE',
  ],
  [
    'reading a number of bytes that is not a number',
    () => new StreamDeserializationContext(D32).read(bad('2')),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'reading a block with a minimum above its maximum',
    () => new StreamDeserializationContext(D32).readVarbytes(2, 5),
    RangeError,
    'OTS_OUT_OF_RANGE',
  ],
  [
    'checking a magic that is not bytes',
    () => new StreamDeserializationContext(D32).assertMagic(bad([0])),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['writing a byte over 255', () => new StreamSerializationContext().writeByte(256), RangeError, 'OTS_OUT_OF_RANGE'],
  [
    'writing a negative varuint',
    () => new StreamSerializationContext().writeVaruint(-1),
    RangeError,
    'OTS_OUT_OF_RANGE',
  ],
  [
    'a file whose hash operation is not a hash',
    () => new DetachedTimestampFile(bad({}), ts()),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'a file whose timestamp is not a Timestamp',
    () => new DetachedTimestampFile(new OpSHA256(), bad({})),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'a file whose digest length does not match its hash',
    () => new DetachedTimestampFile(new OpSHA256(), new Timestamp(new Uint8Array(20))),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'deserializing a file from something that is not bytes',
    () => DetachedTimestampFile.deserialize(bad('x')),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'fromBytes without a hash operation',
    () => DetachedTimestampFile.fromBytes(bad({}), D32),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'fromBytes without a hash operation',
    () => DetachedTimestampFile.fromBytes(bad({}), D32),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['joining two things that are not Timestamps', () => catSha256(bad({}), ts()), TypeError, 'OTS_INVALID_ARGUMENT'],
  [
    'a merkle tree of things that are not Timestamps',
    () => makeMerkleTree([bad({})]),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['a negative Bitcoin block height', () => makeBitcoin(-1), RangeError, 'OTS_OUT_OF_RANGE'],
  ['a Litecoin block height over 2^32 - 1', () => makeLitecoin(2 ** 32), RangeError, 'OTS_OUT_OF_RANGE'],
  [
    'an unknown attestation payload over 8192 bytes',
    () => makeUnknown(TAG, new Uint8Array(8193)),
    RangeError,
    'OTS_OUT_OF_RANGE',
  ],
  ['an unknown attestation tag of 7 bytes', () => makeUnknown(TAG.subarray(1), D32), RangeError, 'OTS_OUT_OF_RANGE'],
  ['an unknown attestation with the Bitcoin tag', () => makeUnknown(BITCOIN_TAG, D32), RangeError, 'OTS_OUT_OF_RANGE'],
  [
    'an unknown attestation tag that is a string of 8 characters',
    () => makeUnknown(bad('12345678'), D32),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['an unknown attestation tag that is null', () => makeUnknown(bad(null), D32), TypeError, 'OTS_INVALID_ARGUMENT'],
  [
    'an unknown attestation tag that is an array of 8 numbers',
    () => makeUnknown(bad([1, 2, 3, 4, 5, 6, 7, 8]), D32),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'an unknown attestation whose tag and payload are both not bytes: the tag is reported',
    () => makeUnknown(bad('12345678'), bad('x')),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'an unknown attestation tag of 7 bytes with a payload that is not bytes: the tag is reported',
    () => makeUnknown(TAG.subarray(1), bad('x')),
    RangeError,
    'OTS_OUT_OF_RANGE',
  ],
  [
    'an unknown attestation payload that is not bytes',
    () => makeUnknown(TAG, bad('x')),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['an append whose argument is not bytes', () => new OpAppend(bad('x')), TypeError, 'OTS_INVALID_ARGUMENT'],
  [
    'hashing a file that is not bytes',
    () => DetachedTimestampFile.fromBytes(new OpSHA256(), bad('x')),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['a Timestamp whose message is not bytes', () => new Timestamp(bad('x')), TypeError, 'OTS_INVALID_ARGUMENT'],
  [
    'a Timestamp whose message is over 4096 bytes',
    () => new Timestamp(new Uint8Array(4097)),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'adding an attestation that is not an object',
    () => ts().addAttestation(bad(null)),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  [
    'adding an attestation of an unknown kind',
    () => ts().addAttestation(bad({ kind: 'x' })),
    TypeError,
    'OTS_INVALID_ARGUMENT',
  ],
  ['hex of odd length', () => hexToBytes('abc'), Error, 'OTS_INVALID_ARGUMENT'],
  ['hex with other characters', () => hexToBytes('zz'), Error, 'OTS_INVALID_ARGUMENT'],
  [
    'two operations registered with one tag',
    () =>
      buildTagTable([
        [1, bad(null)],
        [1, bad(null)],
      ]),
    Error,
    'OTS_INTERNAL_ERROR',
  ],
];

describe('a wrong call keeps its native error class and carries a code', () => {
  it.each(CASES)('%s', (_rule, call, NativeClass, code) => {
    let caught: unknown;
    try {
      call();
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(NativeClass);
    expect((caught as { code?: unknown }).code).toBe(code);
  });
});
