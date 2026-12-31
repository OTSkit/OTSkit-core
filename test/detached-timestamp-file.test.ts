import { createHash } from 'node:crypto'; // test oracle only
import { runInNewContext } from 'node:vm';
import { describe, it, expect } from 'vitest';
import { DetachedTimestampFile } from '../src/detached-timestamp-file.js';
import { OpSHA256, OpSHA1, OpRIPEMD160, OpReverse } from '../src/ops.js';
import { Timestamp } from '../src/timestamp.js';
import { makePending, makeBitcoin } from '../src/notary.js';
import { hexToBytes, bytesToHex } from '../src/utils.js';
import {
  BadMagicError,
  UnsupportedVersionError,
  TrailingGarbageError,
  TruncatedStreamError,
  DeserializationError,
  WeakHashError,
} from '../src/errors.js';

// --- CANONICAL .ots vector (121 bytes), derived from the real format (NOT from this library) ---
// notary.js serialize: tag[8] + writeVarbytes(payload); payload pending = writeVarbytes(uri).
// timestamp.js serialize: a single element '00 <attestation>' (1 attestation only, no 0xff).
// Byte by byte:
//   004f...e89294            (31)  magic header
//   01                       ( 1)  major version = 1
//   08                       ( 1)  op tag = SHA256
//   aa × 32                  (32)  file digest (0xaa repeated)
//   00                       ( 1)  attestation marker
//   83dfe30d2ef90c8e         ( 8)  tag pending
//   2e                       ( 1)  varbytes(payload): length 46
//   2d                       ( 1)  varbytes(uri): length 45
//   687474...6f7267          (45)  "https://alice.btc.calendar.opentimestamps.org"
const URI = 'https://alice.btc.calendar.opentimestamps.org';
const CANONICAL_OTS_HEX =
  '004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e892940108' +
  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' +
  '0083dfe30d2ef90c8e2e2d' +
  '68747470733a2f2f616c6963652e6274632e63616c656e6461722e6f70656e74696d657374616d70732e6f7267';

const canonicalDtf = (): DetachedTimestampFile => {
  const ts = new Timestamp(new Uint8Array(32).fill(0xaa));
  ts.addAttestation(makePending(URI));
  return new DetachedTimestampFile(new OpSHA256(), ts);
};

describe('DetachedTimestampFile — constructor', () => {
  it('accepts a CryptOp and a Timestamp of matching lengths', () => {
    const ts = new Timestamp(new Uint8Array(32));
    const dtf = new DetachedTimestampFile(new OpSHA256(), ts);
    expect(dtf.fileHashOp).toBeInstanceOf(OpSHA256);
    expect(dtf.timestamp).toBe(ts);
  });

  it('rejects a fileHashOp that is not a CryptOp', () => {
    // @ts-expect-error OpReverse is not a CryptOp
    expect(() => new DetachedTimestampFile(new OpReverse(), new Timestamp(new Uint8Array(32)))).toThrow(TypeError);
  });

  it('rejects a timestamp that is not a Timestamp', () => {
    // @ts-expect-error deliberately invalid input
    expect(() => new DetachedTimestampFile(new OpSHA256(), {})).toThrow(TypeError);
  });

  it('rejects a digest length that does not match the op (SHA256 → 32, given 20)', () => {
    expect(() => new DetachedTimestampFile(new OpSHA256(), new Timestamp(new Uint8Array(20)))).toThrow(TypeError);
  });

  it('fileDigest returns a copy (changing it does not change the object)', () => {
    const dtf = new DetachedTimestampFile(new OpSHA256(), new Timestamp(new Uint8Array(32)));
    const d = dtf.fileDigest();
    d[0] = 0xff;
    expect(dtf.fileDigest()[0]).toBe(0);
  });
});

describe('DetachedTimestampFile — serialize', () => {
  it('serializeToBytes reproduces the canonical vector byte for byte', () => {
    expect(bytesToHex(canonicalDtf().serializeToBytes())).toBe(CANONICAL_OTS_HEX);
  });
});

describe('DetachedTimestampFile — deserialize / compatibility', () => {
  it('deserializes the canonical vector and reproduces its bytes (byte-exact round-trip)', () => {
    const bytes = hexToBytes(CANONICAL_OTS_HEX);
    const dtf = DetachedTimestampFile.deserialize(bytes);
    expect(dtf.fileHashOp).toBeInstanceOf(OpSHA256);
    expect(bytesToHex(dtf.fileDigest())).toBe('aa'.repeat(32));
    expect(dtf.timestamp.attestations.length).toBe(1);
    const att = dtf.timestamp.attestations[0]!;
    expect(att.kind).toBe('pending');
    if (att.kind === 'pending') {
      expect(att.uri).toBe(URI);
    }
    expect(bytesToHex(dtf.serializeToBytes())).toBe(CANONICAL_OTS_HEX);
  });

  it('semantic round-trip: deserialize(serialize(x)).equals(x)', () => {
    const dtf = canonicalDtf();
    const back = DetachedTimestampFile.deserialize(dtf.serializeToBytes());
    expect(back.equals(dtf)).toBe(true);
  });

  it('rejects input that is not a Uint8Array', () => {
    // @ts-expect-error deliberately invalid input
    expect(() => DetachedTimestampFile.deserialize([1, 2, 3])).toThrow(TypeError);
  });

  it('wrong magic header → BadMagicError', () => {
    const bad = hexToBytes('ff' + CANONICAL_OTS_HEX.slice(2));
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(BadMagicError);
  });

  it('major version ≠ 1 → UnsupportedVersionError', () => {
    // the version byte is hex chars 62-63 (after the 31 magic bytes)
    const bad = hexToBytes(CANONICAL_OTS_HEX.slice(0, 62) + '02' + CANONICAL_OTS_HEX.slice(64));
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(UnsupportedVersionError);
  });

  it('a file op that is not a CryptOp → DeserializationError', () => {
    // magic + version 01 + 0xf2 (OpReverse, unary, no arg) → not a CryptOp
    const bad = hexToBytes(CANONICAL_OTS_HEX.slice(0, 64) + 'f2');
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(DeserializationError);
  });

  it('keccak256 as the file hash operation → DeserializationError', () => {
    // magic + version 01 + 0x67 + a 32-byte digest + a Bitcoin attestation
    const bad = hexToBytes(CANONICAL_OTS_HEX.slice(0, 64) + '67' + '00'.repeat(32) + '000588960d73d719010105');
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(DeserializationError);
  });

  it('extra bytes at the end → TrailingGarbageError', () => {
    const bad = hexToBytes(CANONICAL_OTS_HEX + '00');
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(TrailingGarbageError);
  });

  it('a file whose tree repeats an operation in a node cannot be opened', () => {
    // header + digest (130 hex chars), then: ff 08 <pending> 08 <pending>
    const leaf = CANONICAL_OTS_HEX.slice(130);
    const bad = hexToBytes(CANONICAL_OTS_HEX.slice(0, 130) + 'ff08' + leaf + '08' + leaf);
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(DeserializationError);
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(/repeated/);
  });

  it('a truncated file (incomplete URI) → TruncatedStreamError', () => {
    const bad = hexToBytes(CANONICAL_OTS_HEX.slice(0, -4));
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(TruncatedStreamError);
  });

  it('a truncated digest → TruncatedStreamError', () => {
    // magic + 01 + 08 (SHA256) + only 4 bytes of digest instead of 32
    const bad = hexToBytes(CANONICAL_OTS_HEX.slice(0, 66) + 'aaaaaaaa');
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(TruncatedStreamError);
  });
});

describe('DetachedTimestampFile — a pending attestation with an empty URI', () => {
  // The tree bytes are the ones python-opentimestamps 0.5.0 writes for
  // BitcoinBlockHeaderAttestation(5) next to PendingAttestation(''), not what this library gives.
  const HEAD = CANONICAL_OTS_HEX.slice(0, 64) + '08' + 'ab'.repeat(32);
  const PYTHON_TREE = 'ff00' + '0588960d73d71901' + '0105' + '00' + '83dfe30d2ef90c8e' + '0100';

  it('a file with a Bitcoin attestation next to an empty pending one opens and is rewritten byte for byte', () => {
    const file = DetachedTimestampFile.deserialize(hexToBytes(HEAD + PYTHON_TREE));
    expect(file.timestamp.attestations).toEqual([makeBitcoin(5), makePending('')]);
    expect(bytesToHex(file.serializeToBytes())).toBe(HEAD + PYTHON_TREE);
  });

  it('an empty pending attestation read from a file can be added to another tree', () => {
    const [, pending] = DetachedTimestampFile.deserialize(hexToBytes(HEAD + PYTHON_TREE)).timestamp.attestations;
    const other = DetachedTimestampFile.fromHash(new OpSHA256(), new Uint8Array(32).fill(0xab));
    other.timestamp.addAttestation(pending!);
    expect(bytesToHex(other.serializeToBytes())).toBe(HEAD + '00' + '83dfe30d2ef90c8e' + '0100');
  });

  it('a pending payload without the length of its URI is still a truncated file', () => {
    const bad = hexToBytes(HEAD + '00' + '83dfe30d2ef90c8e' + '00');
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(TruncatedStreamError);
  });
});

describe('DetachedTimestampFile — fromBytes / fromHash', () => {
  it('fromBytes hashes the whole content (larger than 4096) to the right digest', () => {
    const big = new Uint8Array(10000).fill(0x41);
    const dtf = DetachedTimestampFile.fromBytes(new OpSHA256(), big);
    expect(dtf.fileDigest().length).toBe(32);
    expect(bytesToHex(dtf.fileDigest())).toBe(createHash('sha256').update(big).digest('hex'));
  });

  it('fromBytes rejects a fileHashOp that is not a CryptOp', () => {
    // @ts-expect-error OpReverse is not a CryptOp
    expect(() => DetachedTimestampFile.fromBytes(new OpReverse(), new Uint8Array(4))).toThrow(TypeError);
  });

  it('fromBytes rejects ArrayBuffer (avoids silently hashing nothing)', () => {
    // @ts-expect-error an ArrayBuffer is not a Uint8Array
    expect(() => DetachedTimestampFile.fromBytes(new OpSHA256(), new ArrayBuffer(8))).toThrow(TypeError);
  });

  it('fromHash builds from a digest already computed', () => {
    const dtf = DetachedTimestampFile.fromHash(new OpSHA256(), new Uint8Array(32).fill(0x11));
    expect(bytesToHex(dtf.fileDigest())).toBe('11'.repeat(32));
  });

  it('fromHash checks the digest length against the op', () => {
    expect(() => DetachedTimestampFile.fromHash(new OpSHA256(), new Uint8Array(20))).toThrow(TypeError);
  });
});

describe('DetachedTimestampFile — SHA-1/RIPEMD-160 blocked at creation', () => {
  it('fromBytes with OpSHA1 throws WeakHashError', () => {
    expect(() => DetachedTimestampFile.fromBytes(new OpSHA1(), new Uint8Array(10))).toThrow(WeakHashError);
  });

  it('fromBytes with OpRIPEMD160 throws WeakHashError', () => {
    expect(() => DetachedTimestampFile.fromBytes(new OpRIPEMD160(), new Uint8Array(10))).toThrow(WeakHashError);
  });

  it('fromBytes with OpSHA1 and no flag throws WeakHashError', () => {
    expect(() => DetachedTimestampFile.fromBytes(new OpSHA1(), new Uint8Array(10))).toThrow(WeakHashError);
  });

  it('fromBytes with a non-CryptOp throws TypeError (line 116)', () => {
    // @ts-expect-error deliberately invalid argument
    expect(() => DetachedTimestampFile.fromBytes({}, new Uint8Array(10))).toThrow(TypeError);
  });

  it('fromBytes with OpSHA1 and allowWeakHashForLegacyInterop:true builds the file', () => {
    const dtf = DetachedTimestampFile.fromBytes(new OpSHA1(), new Uint8Array(10), {
      allowWeakHashForLegacyInterop: true,
    });
    expect(dtf.fileHashOp).toBeInstanceOf(OpSHA1);
    expect(dtf.fileDigest().length).toBe(20);
  });

  it('fromBytes with OpRIPEMD160 and allowWeakHashForLegacyInterop:true builds the file', () => {
    const dtf = DetachedTimestampFile.fromBytes(new OpRIPEMD160(), new Uint8Array(10), {
      allowWeakHashForLegacyInterop: true,
    });
    expect(dtf.fileHashOp).toBeInstanceOf(OpRIPEMD160);
  });

  it('fromBytes with OpSHA256 still works (strong hash)', () => {
    const dtf = DetachedTimestampFile.fromBytes(new OpSHA256(), new Uint8Array(32));
    expect(dtf.fileHashOp).toBeInstanceOf(OpSHA256);
  });
});

describe('DetachedTimestampFile — repeated attestation', () => {
  it('a file that writes the same attestation twice is read as one and written back as the canonical file', () => {
    const header = CANONICAL_OTS_HEX.slice(0, 33 * 2 + 32 * 2);
    const attestation = CANONICAL_OTS_HEX.slice(header.length);
    const twice = hexToBytes(header + 'ff' + attestation + attestation);
    const dtf = DetachedTimestampFile.deserialize(twice);
    expect(dtf.timestamp.attestations.length).toBe(1);
    expect(bytesToHex(dtf.serializeToBytes())).toBe(CANONICAL_OTS_HEX);
    expect(dtf.equals(canonicalDtf())).toBe(true);
  });
});

describe('DetachedTimestampFile — block height limit', () => {
  const header = CANONICAL_OTS_HEX.slice(0, 33 * 2 + 32 * 2);
  const bitcoin = (heightPayload: string) => hexToBytes(header + '00' + '0588960d73d71901' + heightPayload);

  it('a file whose bitcoin attestation has height 2**32 is rejected', () => {
    expect(() => DetachedTimestampFile.deserialize(bitcoin('058080808010'))).toThrow(DeserializationError);
    expect(() => DetachedTimestampFile.deserialize(bitcoin('058080808010'))).toThrow(/block height/);
  });

  it('the same file with height 2**32 - 1 is read', () => {
    const dtf = DetachedTimestampFile.deserialize(bitcoin('05ffffffff0f'));
    expect(dtf.timestamp.attestations).toEqual([makeBitcoin(2 ** 32 - 1)]);
  });
});

describe('DetachedTimestampFile — major version is a single byte', () => {
  const MAGIC_HEX = CANONICAL_OTS_HEX.slice(0, 62);
  const BODY_HEX = CANONICAL_OTS_HEX.slice(64);

  it('a version 1 spelled with a continuation byte is read as version 129 and rejected', () => {
    const bad = hexToBytes(MAGIC_HEX + '8100' + BODY_HEX);
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(UnsupportedVersionError);
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(/version 129/);
  });

  it('a lone 0x80 after the magic is version 128, not a truncated number', () => {
    const bad = hexToBytes(MAGIC_HEX + '80');
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(UnsupportedVersionError);
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(/version 128/);
  });

  it('version 0 is rejected', () => {
    const bad = hexToBytes(MAGIC_HEX + '00' + BODY_HEX);
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(/version 0/);
  });

  it('a file that ends right after the magic is truncated, not a bad version', () => {
    const bad = hexToBytes(MAGIC_HEX);
    expect(() => DetachedTimestampFile.deserialize(bad)).toThrow(TruncatedStreamError);
  });

  it('a version 1 file is written with the single byte 0x01 after the magic', () => {
    const bytes = DetachedTimestampFile.deserialize(hexToBytes(CANONICAL_OTS_HEX)).serializeToBytes();
    expect(bytesToHex(bytes).slice(62, 64)).toBe('01');
  });
});

describe('DetachedTimestampFile — equals', () => {
  it('ficheros iguales → true', () => {
    const mk = () => {
      const t = new Timestamp(new Uint8Array(32).fill(0x07));
      t.addAttestation(makeBitcoin(1));
      return new DetachedTimestampFile(new OpSHA256(), t);
    };
    expect(mk().equals(mk())).toBe(true);
  });

  it('a different fileHashOp → false (SHA1 vs RIPEMD160, both 20-byte digests)', () => {
    const mk = (op: OpSHA1 | OpRIPEMD160) => {
      const t = new Timestamp(new Uint8Array(20));
      t.addAttestation(makePending('https://a.org'));
      return new DetachedTimestampFile(op, t, { allowWeakHashForLegacyInterop: true });
    };
    expect(mk(new OpSHA1()).equals(mk(new OpRIPEMD160()))).toBe(false);
  });

  it('a different timestamp → false', () => {
    const a = new DetachedTimestampFile(new OpSHA256(), new Timestamp(new Uint8Array(32).fill(1)));
    const b = new DetachedTimestampFile(new OpSHA256(), new Timestamp(new Uint8Array(32).fill(2)));
    expect(a.equals(b)).toBe(false);
  });

  it('something that is not a DetachedTimestampFile → false', () => {
    const a = new DetachedTimestampFile(new OpSHA256(), new Timestamp(new Uint8Array(32)));
    expect(a.equals({})).toBe(false);
  });
});

// ─── nothing outside the file object can change what it holds ──────────────

describe('a detached timestamp file owns its state', () => {
  it('its hash operation and its timestamp cannot be replaced', () => {
    const file = DetachedTimestampFile.fromHash(new OpSHA256(), new Uint8Array(32)) as unknown as {
      fileHashOp: unknown;
      timestamp: unknown;
    };
    expect(() => {
      file.fileHashOp = new OpSHA1();
    }).toThrow(TypeError);
    expect(() => {
      file.timestamp = new Timestamp(new Uint8Array(20));
    }).toThrow(TypeError);
  });

  it('the digest does not follow later writes to the Node Buffer it was built from', () => {
    const digest = Buffer.alloc(32, 7);
    const file = DetachedTimestampFile.fromHash(new OpSHA256(), digest);
    digest[0] = 0xff;
    expect(bytesToHex(file.fileDigest())).toBe('07'.repeat(32));
  });

  it('writing into the digest of a file read from a Node Buffer does not change the buffer or the file', () => {
    const bytes = Buffer.from(hexToBytes(CANONICAL_OTS_HEX));
    const file = DetachedTimestampFile.deserialize(bytes);
    file.fileDigest()[0] = 0x55;
    file.timestamp.msg[1] = 0x55;
    expect(bytesToHex(bytes)).toBe(CANONICAL_OTS_HEX);
    expect(bytesToHex(file.serializeToBytes())).toBe(CANONICAL_OTS_HEX);
  });
});

// Another realm (an iframe, a jsdom or vm test sandbox) has its own Uint8Array: same bytes,
// another constructor, so `instanceof Uint8Array` is false for them here.
describe('DetachedTimestampFile — bytes created in another realm', () => {
  it('a .ots in a Uint8Array of another realm is read, rewritten identically and answered with bytes of this realm', () => {
    const foreign = runInNewContext('new Uint8Array(bytes)', {
      bytes: [...hexToBytes(CANONICAL_OTS_HEX)],
    }) as Uint8Array;
    expect(foreign instanceof Uint8Array).toBe(false);

    const dtf = DetachedTimestampFile.deserialize(foreign);

    expect(bytesToHex(dtf.serializeToBytes())).toBe(CANONICAL_OTS_HEX);
    expect(dtf.fileDigest()).toBeInstanceOf(Uint8Array);
    expect(dtf.serializeToBytes()).toBeInstanceOf(Uint8Array);
  });
});
