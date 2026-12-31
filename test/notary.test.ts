// test/notary.test.ts
import { describe, it, expect } from 'vitest';
import { bytesToHex, hexToBytes } from '../src/utils.js';
import { InvalidUriError, OtsError, PendingUriError, VerificationError } from '../src/errors.js';
import {
  makePending,
  makeBitcoin,
  makeLitecoin,
  makeUnknown,
  deserializeAttestation,
  writeAttestation,
  parseAttestation,
  compareAttestations,
  verifyAgainstBlockheader,
  verifyAgainstRawHeader,
} from '../src/notary.js';
import { StreamDeserializationContext, StreamSerializationContext } from '../src/context.js';
import { TruncatedStreamError, OversizedDataError, TrailingGarbageError, DeserializationError } from '../src/errors.js';
import type { Attestation } from '../src/notary.js';

/** The door a hand-written attestation goes through before it is written. */
const serializeAttestation = (ctx: StreamSerializationContext, att: Attestation): void =>
  writeAttestation(ctx, parseAttestation(att));

describe('factories', () => {
  it('makePending sets the right tag and keeps uri/uriBytes', () => {
    const att = makePending('https://a.pool.opentimestamps.org');
    expect(att.kind).toBe('pending');
    expect(bytesToHex(att.tag)).toBe('83dfe30d2ef90c8e');
    expect(att.uri).toBe('https://a.pool.opentimestamps.org');
    expect(Array.from(att.uriBytes)).toEqual(Array.from(new TextEncoder().encode(att.uri)));
  });

  it('makePending keeps an empty URI, as the reference does', () => {
    const att = makePending('');
    expect(att.uri).toBe('');
    expect(att.uriBytes.length).toBe(0);
  });

  it.each(['has space', 'a\nb', 'a?b', 'a#b', 'a%b', 'a@b', 'a\\b', 'a"b', 'a\x00b', 'a\x7fb', 'a\x80b', 'a\xffb'])(
    'makePending rejects a URI with an invalid character (%j)',
    (uri) => {
      expect(() => makePending(uri)).toThrow(PendingUriError);
    },
  );

  it('makeBitcoin / makeLitecoin set tag and height', () => {
    const b = makeBitcoin(500);
    expect(b.kind).toBe('bitcoin');
    expect(bytesToHex(b.tag)).toBe('0588960d73d71901');
    expect(b.height).toBe(500);
    const l = makeLitecoin(0);
    expect(l.kind).toBe('litecoin');
    expect(bytesToHex(l.tag)).toBe('06869a0d73d71b45');
    expect(l.height).toBe(0);
  });

  it('makeBitcoin rejects invalid heights', () => {
    expect(() => makeBitcoin(-1)).toThrow(RangeError);
    expect(() => makeBitcoin(1.5)).toThrow(RangeError);
    expect(() => makeBitcoin(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });

  it('makeUnknown requires an 8-byte tag', () => {
    const att = makeUnknown(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), new Uint8Array([9, 9]));
    expect(att.kind).toBe('unknown');
    expect(Array.from(att.payload)).toEqual([9, 9]);
    expect(() => makeUnknown(new Uint8Array(7), new Uint8Array(0))).toThrow(/8 bytes/);
  });

  it('makeUnknown rejects the known tags (keeps the invariant of compareAttestations)', () => {
    const bitcoinTag = new Uint8Array([0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01]);
    const pendingTag = new Uint8Array([0x83, 0xdf, 0xe3, 0x0d, 0x2e, 0xf9, 0x0c, 0x8e]);
    expect(() => makeUnknown(bitcoinTag, new Uint8Array(0))).toThrow(/known/);
    expect(() => makeUnknown(pendingTag, new Uint8Array(0))).toThrow(/known/);
  });

  it('makeUnknown rejects a payload that is not a Uint8Array', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => makeUnknown(new Uint8Array(8), 'not-a-uint8array' as any)).toThrow(TypeError);
  });

  it('a bad URI given to makePending is a wrong call, not bytes that failed to read', () => {
    const failure = (() => {
      try {
        makePending('a b');
      } catch (e) {
        return e as OtsError;
      }
    })();
    expect(failure).toBeInstanceOf(OtsError);
    expect(failure).not.toBeInstanceOf(DeserializationError);
    expect(failure?.code).toBe('OTS_INVALID_URI');
  });

  it('makePending accepts a 1000-byte URI and rejects 1001 (PendingUriError)', () => {
    const ok = 'a'.repeat(1000);
    expect(makePending(ok).uri).toBe(ok);
    expect(() => makePending('a'.repeat(1001))).toThrow(PendingUriError);
  });
});

// ─── deserializeAttestation ────────────────────────────────────────────

const PENDING_TAG_BYTES = [0x83, 0xdf, 0xe3, 0x0d, 0x2e, 0xf9, 0x0c, 0x8e];
const BITCOIN_TAG_BYTES = [0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01];
const LITECOIN_TAG_BYTES = [0x06, 0x86, 0x9a, 0x0d, 0x73, 0xd7, 0x1b, 0x45];

const de = (bytes: number[]) => new StreamDeserializationContext(new Uint8Array(bytes));

describe('deserializeAttestation', () => {
  it('pending: tag + varbytes(uri)', () => {
    // payload = varbytes("ab") = [0x02, 0x61, 0x62]; the outer varbytes wraps that → [0x03, ...]
    const att = deserializeAttestation(de([...PENDING_TAG_BYTES, 0x03, 0x02, 0x61, 0x62]));
    expect(att.kind).toBe('pending');
    if (att.kind === 'pending') expect(att.uri).toBe('ab');
  });

  it('bitcoin: tag + varbytes(varuint(height))', () => {
    // payload = varuint(128) = [0x80, 0x01]; outer = [0x02, 0x80, 0x01]
    const att = deserializeAttestation(de([...BITCOIN_TAG_BYTES, 0x02, 0x80, 0x01]));
    expect(att.kind).toBe('bitcoin');
    if (att.kind === 'bitcoin') expect(att.height).toBe(128);
  });

  it('litecoin', () => {
    const att = deserializeAttestation(de([...LITECOIN_TAG_BYTES, 0x01, 0x05]));
    expect(att.kind).toBe('litecoin');
    if (att.kind === 'litecoin') expect(att.height).toBe(5);
  });

  it('an unknown tag → kind unknown with an opaque payload', () => {
    const att = deserializeAttestation(de([1, 2, 3, 4, 5, 6, 7, 8, 0x02, 0xaa, 0xbb]));
    expect(att.kind).toBe('unknown');
    if (att.kind === 'unknown') {
      expect(Array.from(att.tag)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(Array.from(att.payload)).toEqual([0xaa, 0xbb]);
    }
  });

  it('a truncated tag (<8 bytes) → TruncatedStreamError', () => {
    expect(() => deserializeAttestation(de([1, 2, 3]))).toThrow(TruncatedStreamError);
  });

  it('a truncated payload length (varuint) → TruncatedStreamError', () => {
    expect(() => deserializeAttestation(de([...BITCOIN_TAG_BYTES, 0x80]))).toThrow(TruncatedStreamError);
  });

  it('unterminated length varuint → error, not a loop', () => {
    expect(() => deserializeAttestation(de([...BITCOIN_TAG_BYTES, 0x80, 0x80, 0x80]))).toThrow(TruncatedStreamError);
  });

  it('payload declaring more bytes than present → TruncatedStreamError', () => {
    expect(() => deserializeAttestation(de([...PENDING_TAG_BYTES, 0x05, 0x01, 0x02]))).toThrow(TruncatedStreamError);
  });

  it('payload oversized (>8192) → OversizedDataError', () => {
    // outer length varuint = 8193 = [0x81, 0x40]
    expect(() => deserializeAttestation(de([1, 2, 3, 4, 5, 6, 7, 8, 0x81, 0x40]))).toThrow(OversizedDataError);
  });

  it('a known type with extra bytes after its payload → TrailingGarbageError', () => {
    // payload bitcoin = varuint(1) + garbage [0xff] → [0x01, 0xff], outer = [0x02, 0x01, 0xff]
    expect(() => deserializeAttestation(de([...BITCOIN_TAG_BYTES, 0x02, 0x01, 0xff]))).toThrow(TrailingGarbageError);
  });

  it('invalid URI in pending → InvalidUriError (not undefined)', () => {
    // payload = varbytes(" ") = [0x01, 0x20] (a space is not allowed); outer = [0x02, 0x01, 0x20]
    expect(() => deserializeAttestation(de([...PENDING_TAG_BYTES, 0x02, 0x01, 0x20]))).toThrow(InvalidUriError);
  });
});

// ─── serializeAttestation / round-trip ─────────────────────────────────

function MAX_PAYLOAD_SIZE_FOR_TEST(): number {
  return 8192;
}

const roundtrip = (att: Attestation): Attestation => {
  const sc = new StreamSerializationContext();
  serializeAttestation(sc, att);
  return deserializeAttestation(new StreamDeserializationContext(sc.getOutput()));
};

// ─── a block height fits in 32 bits ───────────────────────────────────────
// Vectors run through python-opentimestamps 0.5.0: 2**32 - 1 is read, 2**32 and
// 2**40 raise DeserializationError ("Block height too large").

describe('block height limit', () => {
  const HEIGHT_2_32 = [0x05, 0x80, 0x80, 0x80, 0x80, 0x10];

  it('a bitcoin attestation with height 2**32 is rejected when read', () => {
    expect(() => deserializeAttestation(de([...BITCOIN_TAG_BYTES, ...HEIGHT_2_32]))).toThrow(DeserializationError);
    expect(() => deserializeAttestation(de([...BITCOIN_TAG_BYTES, ...HEIGHT_2_32]))).toThrow(/block height/);
  });

  it('a litecoin attestation with height 2**32 is rejected when read', () => {
    expect(() => deserializeAttestation(de([...LITECOIN_TAG_BYTES, ...HEIGHT_2_32]))).toThrow(DeserializationError);
    expect(() => deserializeAttestation(de([...LITECOIN_TAG_BYTES, ...HEIGHT_2_32]))).toThrow(/block height/);
  });

  it('height 2**32 - 1 is still read on both chains', () => {
    const max = [0x05, 0xff, 0xff, 0xff, 0xff, 0x0f];
    expect(deserializeAttestation(de([...BITCOIN_TAG_BYTES, ...max]))).toEqual(makeBitcoin(2 ** 32 - 1));
    expect(deserializeAttestation(de([...LITECOIN_TAG_BYTES, ...max]))).toEqual(makeLitecoin(2 ** 32 - 1));
  });

  it('makeBitcoin and makeLitecoin reject a height of 2**32', () => {
    expect(() => makeBitcoin(2 ** 32)).toThrow(RangeError);
    expect(() => makeLitecoin(2 ** 32)).toThrow(RangeError);
  });

  it('a height that cannot be turned into text is still refused with the range code', () => {
    const height = Symbol('height') as unknown as number;
    const refused = expect.objectContaining({ name: 'RangeError', code: 'OTS_OUT_OF_RANGE' });
    expect(() => makeBitcoin(height)).toThrow(refused);
    expect(() => makeLitecoin(height)).toThrow(refused);
    expect(() => parseAttestation({ ...makeBitcoin(1), height })).toThrow(refused);
  });

  it('an attestation built by hand with a height above the limit is not written', () => {
    const tag = makeBitcoin(0).tag;
    const sc = new StreamSerializationContext();
    expect(() => serializeAttestation(sc, { kind: 'bitcoin', tag, height: 2 ** 40 })).toThrow(RangeError);
    expect(() => serializeAttestation(sc, { kind: 'litecoin', tag: makeLitecoin(0).tag, height: 2 ** 32 })).toThrow(
      RangeError,
    );
  });
});

describe('serializeAttestation / round-trip', () => {
  it('pending byte-exacto', () => {
    const sc = new StreamSerializationContext();
    serializeAttestation(sc, makePending('ab'));
    // tag(8) + outer varbytes([0x02,'a','b']) = [0x03, 0x02, 0x61, 0x62]
    expect(Array.from(sc.getOutput())).toEqual([...PENDING_TAG_BYTES, 0x03, 0x02, 0x61, 0x62]);
  });

  it('round-trip pending', () => {
    const back = roundtrip(makePending('https://b.pool.opentimestamps.org'));
    expect(back.kind).toBe('pending');
    if (back.kind === 'pending') expect(back.uri).toBe('https://b.pool.opentimestamps.org');
  });

  it.each([0, 1, 127, 128, 65535, 2 ** 32 - 1])('round-trip bitcoin height %i', (h) => {
    const back = roundtrip(makeBitcoin(h));
    expect(back.kind).toBe('bitcoin');
    if (back.kind === 'bitcoin') expect(back.height).toBe(h);
  });

  it.each([0, 1, 127, 128, 65535, 2 ** 32 - 1])('round-trip litecoin height %i', (h) => {
    const back = roundtrip(makeLitecoin(h));
    expect(back.kind).toBe('litecoin');
    if (back.kind === 'litecoin') expect(back.height).toBe(h);
  });

  it.each([0, 1, 100, MAX_PAYLOAD_SIZE_FOR_TEST()])('round-trip unknown payload of %i bytes', (n) => {
    const back = roundtrip(makeUnknown(new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]), new Uint8Array(n)));
    expect(back.kind).toBe('unknown');
    if (back.kind === 'unknown') expect(back.payload.length).toBe(n);
  });

  // The writer never produces a payload its own reader rejects.
  it('makeUnknown rejects a payload of 8193 bytes', () => {
    expect(() => makeUnknown(new Uint8Array(8), new Uint8Array(8193))).toThrow(RangeError);
  });

  it('an unknown payload of 8192 bytes is written and read back byte for byte', () => {
    const tag = new Uint8Array([9, 8, 7, 6, 5, 4, 3, 2]);
    const payload = Uint8Array.from({ length: 8192 }, (_, i) => (i * 7 + 3) % 256);
    expect(roundtrip(makeUnknown(tag, payload))).toEqual({ kind: 'unknown', tag, payload });
  });

  it('an unknown attestation built by hand with 8193 bytes is not written, and the output keeps what it had', () => {
    const sc = new StreamSerializationContext();
    sc.writeBytes(new Uint8Array([0xaa]));
    const att: Attestation = { kind: 'unknown', tag: new Uint8Array(8).fill(1), payload: new Uint8Array(8193) };
    expect(() => serializeAttestation(sc, att)).toThrow(RangeError);
    expect(Array.from(sc.getOutput())).toEqual([0xaa]);
  });
});

// ─── compareAttestations ───────────────────────────

describe('compareAttestations', () => {
  it('orders by tag across types', () => {
    // bitcoin tag (0x05...) < litecoin tag (0x06...) < pending tag (0x83...)
    expect(compareAttestations(makeBitcoin(9), makeLitecoin(0))).toBeLessThan(0);
    expect(compareAttestations(makePending('a'), makeBitcoin(0))).toBeGreaterThan(0);
  });

  it('with the same tag, bitcoin orders by height', () => {
    expect(compareAttestations(makeBitcoin(100), makeBitcoin(200))).toBeLessThan(0);
    expect(compareAttestations(makeBitcoin(200), makeBitcoin(100))).toBeGreaterThan(0);
    expect(compareAttestations(makeBitcoin(50), makeBitcoin(50))).toBe(0);
  });

  it('litecoin orders by height', () => {
    expect(compareAttestations(makeLitecoin(1), makeLitecoin(2))).toBeLessThan(0);
  });

  it('pending orders by uriBytes', () => {
    expect(compareAttestations(makePending('a'), makePending('b'))).toBeLessThan(0);
    expect(compareAttestations(makePending('a'), makePending('a'))).toBe(0);
  });

  it('unknown orders by payload when the tag is the same', () => {
    const tag = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(
      compareAttestations(makeUnknown(tag, new Uint8Array([1])), makeUnknown(tag, new Uint8Array([2]))),
    ).toBeLessThan(0);
  });
});

// ─── verifyAgainstRawHeader — explicit endianness ─────────────────────────

// Bitcoin genesis block header (80 bytes):
//   version:      01000000  (little-endian)
//   prev_hash:    0000...0000  (32 zero bytes)
//   merkle_root:  3ba3edfd...e4a  (internal order, 32 bytes)
//   time:         29ab5f49  (LE) = 1231006505
//   bits:         ffff001d
//   nonce:        1dac2b7c
const GENESIS_RAW_HEADER_HEX =
  '01000000' +
  '0000000000000000000000000000000000000000000000000000000000000000' +
  '3ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a' +
  '29ab5f49' +
  'ffff001d' +
  '1dac2b7c';

describe('verifyAgainstRawHeader', () => {
  it('genesis block: verifies with the merkle root in internal order', () => {
    const rawHeader = hexToBytes(GENESIS_RAW_HEADER_HEX);
    const merkleRootInternal = hexToBytes('3ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a');
    expect(verifyAgainstRawHeader(merkleRootInternal, rawHeader)).toBe(1231006505);
  });

  it('fails with the merkle root in display order (reversed): catches an endianness bug', () => {
    const rawHeader = hexToBytes(GENESIS_RAW_HEADER_HEX);
    // Display order = the bytes of the internal order, reversed
    const merkleRootDisplay = hexToBytes('4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b');
    expect(() => verifyAgainstRawHeader(merkleRootDisplay, rawHeader)).toThrow(VerificationError);
  });

  it('a header that is not 80 bytes → VerificationError', () => {
    expect(() => verifyAgainstRawHeader(new Uint8Array(32), new Uint8Array(79))).toThrow(VerificationError);
  });

  it('a digest that is not 32 bytes → VerificationError', () => {
    expect(() => verifyAgainstRawHeader(new Uint8Array(31), new Uint8Array(80))).toThrow(VerificationError);
  });
});

// ─── verifyAgainstBlockheader ──────────────────────────────────────────

// Block 358391, the one that seals hello-world.txt.ots. MSG is the message of its Bitcoin
// attestation (bytes 36..68 of the header); ROOT is the merkle root as Bitcoin Core's RPC,
// blockstream.info and mempool.space print it.
const MSG = '007ee445d23ad061af4a36b809501fab1ac4f2d7e7a739817dd0cbb7ec661b8a';
const ROOT = '8a1b66ecb7cbd07d8139a7e7d7f2c41aab1f5009b8364aaf61d03ad245e47e00';
const digestOk = hexToBytes(MSG);

describe('verifyAgainstBlockheader', () => {
  it('the attestation message verifies against the merkle root as a node or explorer prints it', () => {
    expect(verifyAgainstBlockheader(digestOk, { merkleroot: ROOT, time: 1432827678 })).toBe(1432827678);
  });

  it('a 31-byte digest → VerificationError', () => {
    expect(() => verifyAgainstBlockheader(new Uint8Array(31), { merkleroot: ROOT, time: 1 })).toThrow(
      VerificationError,
    );
  });

  it('a 33-byte digest → VerificationError', () => {
    expect(() => verifyAgainstBlockheader(new Uint8Array(33), { merkleroot: ROOT, time: 1 })).toThrow(
      VerificationError,
    );
  });

  it('a merkleroot that is not 64 hex characters → VerificationError', () => {
    expect(() => verifyAgainstBlockheader(digestOk, { merkleroot: 'zz', time: 1 })).toThrow(VerificationError);
    expect(() => verifyAgainstBlockheader(digestOk, { merkleroot: 'a'.repeat(63), time: 1 })).toThrow(
      VerificationError,
    );
  });

  it('a block.time that is not a positive integer → VerificationError', () => {
    expect(() => verifyAgainstBlockheader(digestOk, { merkleroot: ROOT, time: 1.5 })).toThrow(VerificationError);
    expect(() => verifyAgainstBlockheader(digestOk, { merkleroot: ROOT, time: 0 })).toThrow(VerificationError);
  });

  it('a block time is the 32-bit field of a header: 2**32 - 1 is the last one accepted', () => {
    expect(verifyAgainstBlockheader(digestOk, { merkleroot: ROOT, time: 2 ** 32 - 1 })).toBe(2 ** 32 - 1);
    expect(() => verifyAgainstBlockheader(digestOk, { merkleroot: ROOT, time: 2 ** 32 })).toThrow(VerificationError);
  });

  it('a digest that differs from the merkleroot → VerificationError', () => {
    const other = hexToBytes('b'.repeat(64));
    expect(() => verifyAgainstBlockheader(other, { merkleroot: ROOT, time: 1 })).toThrow(VerificationError);
  });

  it('a message reversed by the caller is rejected', () => {
    const reversed = hexToBytes(MSG).reverse();
    expect(() => verifyAgainstBlockheader(reversed, { merkleroot: ROOT, time: 1 })).toThrow(VerificationError);
  });

  it('a merkle root given in the byte order of the raw header is rejected', () => {
    expect(() => verifyAgainstBlockheader(digestOk, { merkleroot: MSG, time: 1 })).toThrow(VerificationError);
  });

  it('the message is left untouched, whether it verifies or not', () => {
    const msg = hexToBytes(MSG);
    verifyAgainstBlockheader(msg, { merkleroot: ROOT, time: 1 });
    expect(() => verifyAgainstBlockheader(msg, { merkleroot: MSG, time: 1 })).toThrow(VerificationError);
    expect(bytesToHex(msg)).toBe(MSG);
  });

  it('a merkle root in uppercase hex verifies', () => {
    expect(verifyAgainstBlockheader(digestOk, { merkleroot: ROOT.toUpperCase(), time: 7 })).toBe(7);
  });
});

describe('verifyAgainstRawHeader — block time zero', () => {
  it('throws VerificationError when block time is zero (line 285)', () => {
    const rawHeader = new Uint8Array(80);
    const digest = new Uint8Array(32);
    expect(() => verifyAgainstRawHeader(digest, rawHeader)).toThrow(VerificationError);
  });

  it('throws VerificationError when rawHeader is not a Uint8Array (non-Uint8Array branch, line 275)', () => {
    const digest = new Uint8Array(32);
    // @ts-expect-error deliberately invalid argument
    expect(() => verifyAgainstRawHeader(digest, 'not-a-uint8array')).toThrow(VerificationError);
  });
});

// ─── attestation bytes are copies, whatever array type they come from ──────

describe('an attestation does not share memory with what it was built or read from', () => {
  it('makeUnknown does not follow later writes to a Node Buffer payload or tag', () => {
    const tag = Buffer.alloc(8, 9);
    const payload = Buffer.from([1, 2, 3]);
    const att = makeUnknown(tag, payload);
    tag[0] = 0xff;
    payload[0] = 0xff;
    expect(bytesToHex(att.tag)).toBe('09'.repeat(8));
    expect(Array.from(att.payload)).toEqual([1, 2, 3]);
  });

  for (const [name, hex, field] of [
    ['pending', '83dfe30d2ef90c8e' + '0403' + '613a62', 'uriBytes'],
    ['bitcoin', '0588960d73d71901' + '0105', 'tag'],
    ['unknown', '0909090909090909' + '03010203', 'payload'],
  ] as const) {
    it(`a ${name} attestation read from a Node Buffer does not write back into it`, () => {
      const file = Buffer.from(hexToBytes(hex));
      const att = deserializeAttestation(new StreamDeserializationContext(file)) as unknown as Record<
        string,
        Uint8Array
      >;
      att.tag![0] = 0x55;
      att[field]![0] = 0x55;
      expect(bytesToHex(file)).toBe(hex);
    });
  }
});
