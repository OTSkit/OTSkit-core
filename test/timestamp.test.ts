// test/timestamp.test.ts
import { describe, it, expect } from 'vitest';
import { Timestamp } from '../src/timestamp.js';
// @ts-expect-error BlockHeaderProvider is gone with verifyBitcoin; this line fails typecheck if it comes back
import type { BlockHeaderProvider as _BlockHeaderProvider } from '../src/index.js';
import { Op, OpSHA256, OpSHA1, OpAppend, OpPrepend, OpReverse } from '../src/ops.js';
import { StreamDeserializationContext, StreamSerializationContext } from '../src/context.js';
import {
  makePending,
  makeBitcoin,
  makeLitecoin,
  makeUnknown,
  serializeAttestation,
  verifyAgainstRawHeader,
} from '../src/notary.js';
import type { Attestation } from '../src/notary.js';
import { bytesToHex, hexToBytes } from '../src/utils.js';
import {
  TruncatedStreamError,
  OversizedDataError,
  TreeTooDeepError,
  ResultTooLongError,
  DeserializationError,
  EmptyTimestampError,
  MergeError,
  VerificationError,
} from '../src/errors.js';

// ─── helpers de test ───────────────────────────────────────────────────────────

const MSG32 = new Uint8Array(32);

const de = (bytes: number[] | Uint8Array) =>
  new StreamDeserializationContext(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));

const reserialize = (ts: Timestamp): number[] => {
  const sc = new StreamSerializationContext();
  ts.serialize(sc);
  return Array.from(sc.getOutput());
};

const pendingBytes = (uri: string): number[] => {
  const sc = new StreamSerializationContext();
  serializeAttestation(sc, makePending(uri));
  return Array.from(sc.getOutput());
};

// ─── L2: addAttestation / attestations inmutables ────────────────────────────

describe('Timestamp — addAttestation / attestations inmutables (L2)', () => {
  it('addAttestation adds a valid attestation, visible through the getter', () => {
    const ts = new Timestamp(new Uint8Array(32));
    ts.addAttestation(makeBitcoin(100));
    expect(ts.attestations.length).toBe(1);
    expect(ts.attestations[0]?.kind).toBe('bitcoin');
  });

  it('addAttestation with an empty object throws TypeError', () => {
    // @ts-expect-error invalid attestation deliberada
    expect(() => new Timestamp(new Uint8Array(32)).addAttestation({})).toThrow(TypeError);
  });

  it('addAttestation with null throws TypeError (line 78)', () => {
    // @ts-expect-error null deliberado
    expect(() => new Timestamp(new Uint8Array(32)).addAttestation(null)).toThrow(TypeError);
  });

  it('attestations no muta: push() sobre el getter lanza TypeError en runtime', () => {
    const ts = new Timestamp(new Uint8Array(32));
    ts.addAttestation(makeBitcoin(1));
    expect(() => (ts.attestations as Attestation[]).push(makeBitcoin(2))).toThrow(TypeError);
    expect(ts.attestations.length).toBe(1);
  });
});

// ─── Task 3: constructor ───────────────────────────────────────────────────────

describe('Timestamp — constructor', () => {
  it('acepta un Uint8Array y expone el digest (copia defensiva)', () => {
    const msg = new Uint8Array([1, 2, 3]);
    const ts = new Timestamp(msg);
    expect(Array.from(ts.getDigest())).toEqual([1, 2, 3]);
    msg[0] = 0xff; // mutar el original no afecta al timestamp
    expect(ts.getDigest()[0]).toBe(1);
  });

  it('rechaza un Array plano con TypeError (S4)', () => {
    // @ts-expect-error deliberately invalid input
    expect(() => new Timestamp([1, 2, 3])).toThrow(TypeError);
  });

  it('an empty msg is valid', () => {
    expect(() => new Timestamp(new Uint8Array(0))).not.toThrow();
  });

  it('rechaza msg mayor que MAX_MSG_LENGTH', () => {
    expect(() => new Timestamp(new Uint8Array(Op.MAX_MSG_LENGTH + 1))).toThrow(TypeError);
  });

  it('a freshly created timestamp has no branches and no attestations', () => {
    const ts = new Timestamp(new Uint8Array([1]));
    expect(ts.branches).toEqual([]);
    expect(ts.attestations).toEqual([]);
  });

  it('getDigest() devuelve una copia: mutar el resultado no afecta al nodo', () => {
    const ts = new Timestamp(new Uint8Array([1, 2, 3]));
    const digest = ts.getDigest();
    digest[0] = 0xff;
    expect(ts.getDigest()[0]).toBe(1);
  });
});

// ─── Task 4: serialize / deserialize ──────────────────────────────────────────

describe('Timestamp — serialize / deserialize', () => {
  it('an empty timestamp cannot be serialized', () => {
    expect(() => new Timestamp(MSG32).serialize(new StreamSerializationContext())).toThrow(EmptyTimestampError);
  });

  it('round-trip: una sola attestation', () => {
    const ts = new Timestamp(MSG32);
    ts.addAttestation(makeBitcoin(123));
    const back = Timestamp.deserialize(de(new Uint8Array(reserialize(ts))), MSG32);
    expect(reserialize(back)).toEqual(reserialize(ts));
  });

  it('round-trip: una sola rama (op) con attestation en la hoja', () => {
    const ts = new Timestamp(MSG32);
    const sub = ts.add(new OpSHA256());
    sub.addAttestation(makePending('https://a.pool.opentimestamps.org'));
    const back = Timestamp.deserialize(de(new Uint8Array(reserialize(ts))), MSG32);
    expect(reserialize(back)).toEqual(reserialize(ts));
  });

  it('round-trip: multiple branches (0xff fork) + attestation on the node', () => {
    const ts = new Timestamp(MSG32);
    ts.addAttestation(makeBitcoin(1));
    ts.add(new OpReverse()).addAttestation(makeBitcoin(2));
    ts.add(new OpSHA256()).addAttestation(makeBitcoin(3));
    const back = Timestamp.deserialize(de(new Uint8Array(reserialize(ts))), MSG32);
    expect(reserialize(back)).toEqual(reserialize(ts));
  });

  it('canonical order: op insertion order does not change the bytes (B3)', () => {
    const build = (order: 'ab' | 'ba'): Timestamp => {
      const t = new Timestamp(MSG32);
      const addRev = () => t.add(new OpReverse()).addAttestation(makeBitcoin(1));
      const addSha = () => t.add(new OpSHA256()).addAttestation(makeBitcoin(2));
      if (order === 'ab') {
        addRev();
        addSha();
      } else {
        addSha();
        addRev();
      }
      return t;
    };
    expect(reserialize(build('ab'))).toEqual(reserialize(build('ba')));
  });

  it('canonical order: attestation order does not change the bytes either', () => {
    const build = (order: 'ab' | 'ba'): Timestamp => {
      const t = new Timestamp(MSG32);
      if (order === 'ab') {
        t.addAttestation(makeBitcoin(1));
        t.addAttestation(makeBitcoin(2));
      } else {
        t.addAttestation(makeBitcoin(2));
        t.addAttestation(makeBitcoin(1));
      }
      return t;
    };
    expect(reserialize(build('ab'))).toEqual(reserialize(build('ba')));
  });

  // Leaf written by hand: 0x00 + Bitcoin tag + 1-byte payload holding the height.
  const btcLeaf = (height: number): number[] => [0x00, 0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01, 0x01, height];

  it('sibling appends are written by argument bytes, not by argument length', () => {
    const ts = new Timestamp(MSG32);
    ts.add(new OpAppend(new Uint8Array([0xff]))).addAttestation(makeBitcoin(1));
    ts.add(new OpAppend(new Uint8Array([0x00, 0x00]))).addAttestation(makeBitcoin(2));
    expect(reserialize(ts)).toEqual([0xff, 0xf0, 0x02, 0x00, 0x00, ...btcLeaf(2), 0xf0, 0x01, 0xff, ...btcLeaf(1)]);
  });

  it('sibling prepends are written by argument bytes, not by argument length', () => {
    const ts = new Timestamp(MSG32);
    ts.add(new OpPrepend(new Uint8Array([0xff]))).addAttestation(makeBitcoin(1));
    ts.add(new OpPrepend(new Uint8Array([0x00, 0x00]))).addAttestation(makeBitcoin(2));
    expect(reserialize(ts)).toEqual([0xff, 0xf1, 0x02, 0x00, 0x00, ...btcLeaf(2), 0xf1, 0x01, 0xff, ...btcLeaf(1)]);
  });

  it('an argument that is a prefix of its sibling is written first', () => {
    const ts = new Timestamp(MSG32);
    ts.add(new OpAppend(new Uint8Array([0x00, 0x00]))).addAttestation(makeBitcoin(2));
    ts.add(new OpAppend(new Uint8Array([0x00]))).addAttestation(makeBitcoin(1));
    expect(reserialize(ts)).toEqual([0xff, 0xf0, 0x01, 0x00, ...btcLeaf(1), 0xf0, 0x02, 0x00, 0x00, ...btcLeaf(2)]);
  });

  it('branches with different tags are written by tag before any argument', () => {
    const ts = new Timestamp(MSG32);
    ts.add(new OpPrepend(new Uint8Array([0x00]))).addAttestation(makeBitcoin(3));
    ts.add(new OpAppend(new Uint8Array([0xff]))).addAttestation(makeBitcoin(2));
    ts.add(new OpSHA256()).addAttestation(makeBitcoin(1));
    expect(reserialize(ts)).toEqual([
      0xff,
      0x08,
      ...btcLeaf(1),
      0xff,
      0xf0,
      0x01,
      0xff,
      ...btcLeaf(2),
      0xf1,
      0x01,
      0x00,
      ...btcLeaf(3),
    ]);
  });

  it('insertion order of appends of different lengths does not change the bytes', () => {
    const args = [[0xff], [0x00, 0x00], [0x80, 0x01, 0x02], [0x7f]];
    const build = (order: number[][]): number[] => {
      const ts = new Timestamp(MSG32);
      for (const arg of order) ts.add(new OpAppend(new Uint8Array(arg))).addAttestation(makeBitcoin(arg.length));
      return reserialize(ts);
    };
    expect(build([...args].reverse())).toEqual(build(args));
    expect(build(args).slice(0, 5)).toEqual([0xff, 0xf0, 0x02, 0x00, 0x00]);
  });

  it('two custom operations sharing a tag are written in a stable order', () => {
    class OpCustom extends Op {
      readonly tag = 0x99;
      readonly tagName = 'custom';
      readonly #suffix: number;
      constructor(suffix: number) {
        super();
        this.#suffix = suffix;
      }
      call(msg: Uint8Array): Uint8Array {
        return new Uint8Array([...msg, this.#suffix]);
      }
      serialize(ctx: StreamSerializationContext): void {
        ctx.writeByte(this.tag);
        ctx.writeByte(this.#suffix);
      }
      equals(other: Op): boolean {
        return other instanceof OpCustom && other.#suffix === this.#suffix;
      }
    }
    const build = (order: number[]): number[] => {
      const ts = new Timestamp(MSG32);
      for (const suffix of order) ts.add(new OpCustom(suffix)).addAttestation(makeBitcoin(suffix));
      return reserialize(ts);
    };
    expect(build([2, 1])).toEqual(build([1, 2]));
    expect(build([2, 1])).toEqual([0xff, 0x99, 0x01, ...btcLeaf(1), 0x99, 0x02, ...btcLeaf(2)]);
  });

  it('depth under the limit (256) → OK', () => {
    const bytes = new Uint8Array([...new Array(256).fill(0xf2), 0x00, ...pendingBytes('https://x.org')]);
    expect(() => Timestamp.deserialize(de(bytes), MSG32)).not.toThrow();
  });

  it('depth over the limit (257) → TreeTooDeepError, not a size error (S1)', () => {
    const bytes = new Uint8Array([...new Array(257).fill(0xf2), 0x00, ...pendingBytes('https://x.org')]);
    const read = () => Timestamp.deserialize(de(bytes), MSG32);
    expect(read).toThrow(TreeTooDeepError);
    expect(read).not.toThrow(OversizedDataError);
  });

  it('an operation that fails while reading keeps the failure as the cause', () => {
    // append of one byte over a 4096-byte message: the result exceeds the limit.
    let caught: unknown;
    try {
      Timestamp.deserialize(de([0xf0, 0x01, 0xaa, 0x00]), new Uint8Array(4096));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(DeserializationError);
    expect((caught as Error).cause).toBeInstanceOf(ResultTooLongError);
  });

  it('empty stream → TruncatedStreamError (B6)', () => {
    expect(() => Timestamp.deserialize(de([]), MSG32)).toThrow(TruncatedStreamError);
  });

  it('0xff as the last byte → TruncatedStreamError', () => {
    expect(() => Timestamp.deserialize(de([0xff]), MSG32)).toThrow(TruncatedStreamError);
  });

  it('0xff 0xff consecutivos → DeserializationError', () => {
    expect(() => Timestamp.deserialize(de([0xff, 0xff]), MSG32)).toThrow(DeserializationError);
  });

  it('attestation truncada → TruncatedStreamError', () => {
    expect(() => Timestamp.deserialize(de([0x00, 1, 2, 3]), MSG32)).toThrow(TruncatedStreamError);
  });

  it('op binaria truncada (arg incompleto) → TruncatedStreamError', () => {
    // 0xf0 = append; declara 5 bytes de arg pero no llegan
    expect(() => Timestamp.deserialize(de([0xf0, 0x05]), MSG32)).toThrow(TruncatedStreamError);
  });

  it('operation overflowing during deserialize → DeserializationError', () => {
    // 0xf0 append con arg de 4096 bytes → result 32+4096 > MAX_RESULT_LENGTH
    const arg = new Array(4096).fill(0x00);
    const bytes = new Uint8Array([0xf0, 0x80, 0x20, ...arg]);
    expect(() => Timestamp.deserialize(de(bytes), MSG32)).toThrow(DeserializationError);
  });

  // One branch as it is written alone: `op` followed by a Bitcoin attestation at `height`.
  const branch = (op: Op, height: number): number[] => {
    const ts = new Timestamp(MSG32);
    ts.add(op).addAttestation(makeBitcoin(height));
    return reserialize(ts);
  };

  it('a node that repeats an operation is rejected instead of keeping only one branch', () => {
    const bytes = [0xff, ...branch(new OpSHA256(), 5), ...branch(new OpSHA256(), 6)];
    expect(() => Timestamp.deserialize(de(bytes), MSG32)).toThrow(DeserializationError);
    expect(() => Timestamp.deserialize(de(bytes), MSG32)).toThrow(/repeated/);
  });

  it('a repeated operation is rejected even when both branches are identical', () => {
    const bytes = [0xff, ...branch(new OpSHA256(), 5), ...branch(new OpSHA256(), 5)];
    expect(() => Timestamp.deserialize(de(bytes), MSG32)).toThrow(/repeated/);
  });

  it('two appends with the same argument are the same operation, even with a branch between them', () => {
    const bytes = [
      0xff,
      ...branch(new OpAppend(new Uint8Array([0xaa])), 5),
      0xff,
      ...branch(new OpSHA256(), 6),
      ...branch(new OpAppend(new Uint8Array([0xaa])), 7),
    ];
    expect(() => Timestamp.deserialize(de(bytes), MSG32)).toThrow(/repeated/);
  });

  it('a repeated operation below the root is rejected too', () => {
    // reverse → { sha256 → btc 5, sha256 → btc 6 }
    const bytes = [0xf2, 0xff, ...branch(new OpSHA256(), 5), ...branch(new OpSHA256(), 6)];
    expect(() => Timestamp.deserialize(de(bytes), MSG32)).toThrow(/repeated/);
  });

  it('appends with different arguments are different operations and both branches are kept', () => {
    const bytes = [
      0xff,
      ...branch(new OpAppend(new Uint8Array([0xbb])), 5),
      ...branch(new OpAppend(new Uint8Array([0xaa])), 6),
    ];
    expect(Timestamp.deserialize(de(bytes), MSG32).branches.length).toBe(2);
  });

  it('the same operation twice in a chain is not a repetition', () => {
    // sha256 → sha256 → btc 5
    const bytes = [0x08, ...branch(new OpSHA256(), 5)];
    const ts = Timestamp.deserialize(de(bytes), MSG32);
    expect(ts.allAttestations().map(({ attestation }) => attestation)).toEqual([makeBitcoin(5)]);
  });
});

// ─── A4: a block height fits in 32 bits ───────────────────────────────────────

describe('Timestamp — keccak256 branches (A8)', () => {
  // msg cc → keccak256 (67) → Bitcoin attestation at height 5
  const TREE = hexToBytes('6700' + '0588960d73d71901' + '0105');

  it('reads a keccak256 branch and hashes the message with it', () => {
    const ts = Timestamp.deserialize(de(TREE), new Uint8Array([0xcc]));
    const [leaf] = ts.allAttestations();
    expect(Array.from(leaf!.msg)).toEqual(
      Array.from(hexToBytes('eead6dbfc7340a56caedc044696a168870549a6a7f6f56961e84a54bd9970b8a')),
    );
  });

  it('writes a keccak256 branch back with the same bytes', () => {
    const ts = Timestamp.deserialize(de(TREE), new Uint8Array([0xcc]));
    expect(reserialize(ts)).toEqual(Array.from(TREE));
  });
});

describe('Timestamp — padded varuints are read like the reference does (A6)', () => {
  const BITCOIN = '0588960d73d71901';
  const PENDING = '83dfe30d2ef90c8e';
  const URI = bytesToHex(new TextEncoder().encode('https://a.b'));

  it.each([
    ['block height', `00${BITCOIN}028100`, `00${BITCOIN}0101`],
    ['attestation payload length', `00${BITCOIN}810001`, `00${BITCOIN}0101`],
    ['append argument length', `f08100aa00${BITCOIN}0101`, `f001aa00${BITCOIN}0101`],
    ['pending URI length', `00${PENDING}0d8b00${URI}`, `00${PENDING}0c0b${URI}`],
  ])('a padded %s gives the same tree and is rewritten in minimal form', (_field, padded, minimal) => {
    const ctx = de(hexToBytes(padded));
    const ts = Timestamp.deserialize(ctx, MSG32);
    ctx.assertEof();
    expect(ts.equals(Timestamp.deserialize(de(hexToBytes(minimal)), MSG32))).toBe(true);
    expect(bytesToHex(new Uint8Array(reserialize(ts)))).toBe(minimal);
  });
});

describe('Timestamp — block height limit (A4)', () => {
  it('an attestation built by hand with a height of 2**32 is not added', () => {
    const ts = new Timestamp(MSG32);
    const tag = makeBitcoin(0).tag;
    expect(() => ts.addAttestation({ kind: 'bitcoin', tag, height: 2 ** 32 })).toThrow(RangeError);
    expect(ts.attestations).toEqual([]);
  });
});

// ─── A7: an unknown payload fits what the reader accepts ─────────────────────

describe('Timestamp — unknown payload limit (A7)', () => {
  it('an unknown attestation built by hand with 8193 bytes is not added', () => {
    const ts = new Timestamp(MSG32);
    const tag = new Uint8Array(8).fill(1);
    expect(() => ts.addAttestation({ kind: 'unknown', tag, payload: new Uint8Array(8193) })).toThrow(RangeError);
    expect(ts.attestations).toEqual([]);
  });
});

// ─── A3: a node holds each attestation once ───────────────────────────────────

describe('Timestamp — a node holds each attestation once (A3)', () => {
  it('adding the same attestation twice keeps one', () => {
    const ts = new Timestamp(MSG32);
    ts.addAttestation(makeBitcoin(5));
    ts.addAttestation(makeBitcoin(5));
    expect(ts.attestations).toEqual([makeBitcoin(5)]);
  });

  // Two copies of Bitcoin(5) in one node, and the bytes python-opentimestamps
  // (0.4.5 and 0.5.0) writes back after reading them.
  const TWICE = hexToBytes('ff000588960d73d719010105000588960d73d719010105');
  const ONCE = Array.from(hexToBytes('000588960d73d719010105'));

  it('a node written with the same attestation twice is read as one and written back once', () => {
    const ctx = de(TWICE);
    const ts = Timestamp.deserialize(ctx, MSG32);
    ctx.assertEof();
    expect(ts.attestations).toEqual([makeBitcoin(5)]);
    expect(reserialize(ts)).toEqual(ONCE);
  });

  it('the same node is equal and writes the same bytes whether it was added, read or merged', () => {
    const added = new Timestamp(MSG32);
    added.addAttestation(makeBitcoin(5));
    const read = Timestamp.deserialize(de(TWICE), MSG32);
    const merged = new Timestamp(MSG32);
    merged.merge(read);
    merged.merge(added);
    for (const ts of [read, merged]) {
      expect(ts.equals(added)).toBe(true);
      expect(added.equals(ts)).toBe(true);
      expect(reserialize(ts)).toEqual(ONCE);
    }
  });

  it('a repeated attestation is read as one even when another sits between the copies', () => {
    const att = (a: Attestation): number[] => {
      const sc = new StreamSerializationContext();
      serializeAttestation(sc, a);
      return [0x00, ...Array.from(sc.getOutput())];
    };
    const bytes = [0xff, ...att(makeBitcoin(5)), 0xff, ...att(makeBitcoin(6)), ...att(makeBitcoin(5))];
    expect(Timestamp.deserialize(de(bytes), MSG32).attestations).toEqual([makeBitcoin(5), makeBitcoin(6)]);
  });

  it('attestations that differ in chain, height, uri, tag or payload are all kept', () => {
    const tagA = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const tagB = new Uint8Array([8, 7, 6, 5, 4, 3, 2, 1]);
    const different = [
      makeBitcoin(5),
      makeBitcoin(6),
      makeLitecoin(5),
      makePending('https://a.example.com'),
      makePending('https://b.example.com'),
      makeUnknown(tagA, new Uint8Array([1])),
      makeUnknown(tagA, new Uint8Array([2])),
      makeUnknown(tagB, new Uint8Array([1])),
    ];
    const ts = new Timestamp(MSG32);
    for (const attestation of different) ts.addAttestation(attestation);
    expect(ts.attestations.length).toBe(different.length);
  });

  it('equal content in separate objects is the same attestation, for every kind', () => {
    const tag = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const makers = [
      () => makeLitecoin(5),
      () => makePending('https://a.example.com'),
      () => makeUnknown(tag, new Uint8Array([1])),
    ];
    for (const make of makers) {
      const ts = new Timestamp(MSG32);
      ts.addAttestation(make());
      ts.addAttestation(make());
      expect(ts.attestations).toEqual([make()]);
    }
  });

  it('the same attestation on two different nodes stays on both', () => {
    const ts = new Timestamp(MSG32);
    ts.addAttestation(makeBitcoin(5));
    ts.add(new OpSHA256()).addAttestation(makeBitcoin(5));
    expect(ts.allAttestations().length).toBe(2);
    expect(Timestamp.deserialize(de(reserialize(ts)), MSG32).allAttestations().length).toBe(2);
  });

  it('nodes holding different attestations are not equal', () => {
    const a = new Timestamp(MSG32);
    a.addAttestation(makeBitcoin(5));
    const b = new Timestamp(MSG32);
    b.addAttestation(makeBitcoin(6));
    expect(a.equals(b)).toBe(false);
  });
});

// ─── Task 5: merge / add ───────────────────────────────────────────────────────

describe('Timestamp — merge / add', () => {
  it('merge adds the other timestamp attestations without duplicating', () => {
    const m = new Uint8Array([9, 9]);
    const a = new Timestamp(m);
    a.addAttestation(makeBitcoin(1));
    const b = new Timestamp(m);
    b.addAttestation(makeBitcoin(1)); // duplicate → not added
    b.addAttestation(makeBitcoin(2)); // new → added
    a.merge(b);
    expect(a.attestations.length).toBe(2);
  });

  it('merge fusiona ops equivalentes con objetos distintos (B5)', () => {
    const m = new Uint8Array([1, 2, 3, 4]);
    const a = new Timestamp(m);
    a.add(new OpSHA256()).addAttestation(makeBitcoin(1));
    const b = new Timestamp(m);
    b.add(new OpSHA256()).addAttestation(makeBitcoin(2));
    a.merge(b);
    expect(a.branches.length).toBe(1); // una sola rama, no dos
    expect(a.branches[0]!.stamp.attestations.length).toBe(2);
  });

  it('merge creates the branch when it did not exist locally', () => {
    const m = new Uint8Array([1, 2, 3, 4]);
    const a = new Timestamp(m);
    const b = new Timestamp(m);
    b.add(new OpSHA256()).addAttestation(makeBitcoin(7));
    a.merge(b);
    expect(a.branches.length).toBe(1);
    expect(a.branches[0]!.stamp.attestations[0]).toEqual(makeBitcoin(7));
  });

  it('merge rechaza mensajes distintos', () => {
    expect(() => new Timestamp(new Uint8Array([1])).merge(new Timestamp(new Uint8Array([2])))).toThrow(MergeError);
  });

  it('merge rechaza algo que no es Timestamp', () => {
    // @ts-expect-error deliberately invalid type
    expect(() => new Timestamp(new Uint8Array([1])).merge({})).toThrow(MergeError);
  });

  it('add devuelve la misma sub-rama para una op equivalente', () => {
    const a = new Timestamp(new Uint8Array([5, 5]));
    const s1 = a.add(new OpSHA256());
    const s2 = a.add(new OpSHA256());
    expect(s1).toBe(s2);
    expect(a.branches.length).toBe(1);
  });
});

// ─── Task 6: tree traversals ──────────────────────────────────────────────────

describe('Timestamp — recorridos', () => {
  it('allAttestations conserva varias attestations del mismo nodo (B2)', () => {
    const t = new Timestamp(new Uint8Array([1]));
    t.addAttestation(makeBitcoin(1));
    t.addAttestation(makePending('https://a.org'));
    expect(t.allAttestations().length).toBe(2);
  });

  it('allAttestations traverses the sub-trees', () => {
    const t = new Timestamp(MSG32);
    t.add(new OpSHA256()).addAttestation(makeBitcoin(9));
    const entries = t.allAttestations();
    expect(entries.length).toBe(1);
    expect(entries[0]!.attestation.kind).toBe('bitcoin');
    expect(entries[0]!.msg.length).toBe(32); // el msg del sub-nodo
  });

  it('getAttestations returns every attestation in the tree', () => {
    const t = new Timestamp(new Uint8Array([1]));
    t.addAttestation(makeBitcoin(1));
    t.addAttestation(makeBitcoin(2));
    expect(t.getAttestations().length).toBe(2);
  });

  it("directlyVerified is gone: which calendars to ask is the caller's choice", () => {
    expect('directlyVerified' in new Timestamp(new Uint8Array(32))).toBe(false);
  });

  it('a pending attestation below another one is reached through branches, and a merge there survives a rewrite', () => {
    const root = new Timestamp(MSG32);
    root.addAttestation(makePending('https://alice.example'));
    root.add(new OpAppend(new Uint8Array([1]))).addAttestation(makePending('https://bob.example'));

    const lower = root.branches[0]!.stamp;
    expect(lower.attestations.map((a) => a.kind === 'pending' && a.uri)).toEqual(['https://bob.example']);

    const answer = new Timestamp(lower.msg);
    answer.add(new OpSHA256()).addAttestation(makeBitcoin(900000));
    lower.merge(answer);

    const sc = new StreamSerializationContext();
    root.serialize(sc);
    const reread = Timestamp.deserialize(new StreamDeserializationContext(sc.getOutput()), MSG32);
    const rereadLower = reread.branches[0]!.stamp;
    expect(reread.attestations.map((a) => a.kind)).toEqual(['pending']);
    expect(rereadLower.attestations.map((a) => a.kind)).toEqual(['pending']);
    expect(rereadLower.branches[0]!.stamp.attestations).toEqual([makeBitcoin(900000)]);
  });

  it('allTips: el msg de cada hoja sin ops', () => {
    const t = new Timestamp(MSG32);
    const sub = t.add(new OpSHA256());
    const tips = t.allTips();
    expect(tips.length).toBe(1);
    expect(Array.from(tips[0]!)).toEqual(Array.from(sub.msg));
  });

  it('allTips: un nodo sin ops es su propia punta', () => {
    const t = new Timestamp(new Uint8Array([1, 2]));
    expect(t.allTips().map((x) => Array.from(x))).toEqual([[1, 2]]);
  });
});

// ─── Task 7: equals ───────────────────────────────────────────────────────────

describe('Timestamp — equals', () => {
  const buildSha = (height: number): Timestamp => {
    const t = new Timestamp(new Uint8Array([1, 2, 3, 4]));
    t.add(new OpSHA256()).addAttestation(makeBitcoin(height));
    return t;
  };

  it('identical trees → true', () => {
    expect(buildSha(1).equals(buildSha(1))).toBe(true);
  });

  it('different ops with the same size → false (B1)', () => {
    const m = new Uint8Array([1, 2, 3, 4]);
    const a = new Timestamp(m);
    a.add(new OpSHA256()).addAttestation(makeBitcoin(1));
    const b = new Timestamp(m);
    b.add(new OpSHA1()).addAttestation(makeBitcoin(1));
    expect(a.equals(b)).toBe(false);
  });

  it('no-Timestamp → false', () => {
    expect(new Timestamp(new Uint8Array([1])).equals({})).toBe(false);
  });

  it('msg distinto → false', () => {
    expect(new Timestamp(new Uint8Array([1])).equals(new Timestamp(new Uint8Array([2])))).toBe(false);
  });

  it('different number of attestations → false', () => {
    const a = new Timestamp(new Uint8Array([1]));
    a.addAttestation(makeBitcoin(1));
    expect(a.equals(new Timestamp(new Uint8Array([1])))).toBe(false);
  });

  it('attestations distintas → false', () => {
    const a = new Timestamp(new Uint8Array([1]));
    a.addAttestation(makeBitcoin(1));
    const b = new Timestamp(new Uint8Array([1]));
    b.addAttestation(makeBitcoin(2));
    expect(a.equals(b)).toBe(false);
  });

  it('different number of ops → false', () => {
    const m = new Uint8Array([1, 2, 3, 4]);
    const a = new Timestamp(m);
    a.add(new OpSHA256());
    expect(a.equals(new Timestamp(m))).toBe(false);
  });

  it('sub-timestamp distinto → false', () => {
    expect(buildSha(1).equals(buildSha(2))).toBe(false);
  });
});

// ─── Task 8 (Fase 5): addExisting — cross-link Merkle ────────────────────────

describe('Timestamp — addExisting (cross-link Merkle)', () => {
  it('vincula una op a un sub-timestamp existente compartiendo el objeto', () => {
    const left = new Timestamp(new Uint8Array([0x11])); // L
    const right = new Timestamp(new Uint8Array([0x22])); // R
    // concat: prepend L a R → L ++ R
    const concat = right.add(new OpPrepend(left.msg));
    expect(Array.from(concat.msg)).toEqual([0x11, 0x22]);
    // left: append R → debe apuntar AL MISMO objeto concat
    const linked = left.addExisting(new OpAppend(right.msg), concat);
    expect(linked).toBe(concat);
    expect(left.branches.length).toBe(1);
    expect(left.branches[0]!.stamp).toBe(concat);
    // una attestation en concat es visible desde ambas hojas
    concat.addAttestation(makeBitcoin(1));
    expect(left.getAttestations().length).toBe(1);
    expect(right.getAttestations().length).toBe(1);
  });

  it('rechaza si el resultado de la op no coincide con el msg del stamp', () => {
    const left = new Timestamp(new Uint8Array([0x11]));
    const wrong = new Timestamp(new Uint8Array([0x99, 0x99])); // no es L ++ R
    expect(() => left.addExisting(new OpAppend(new Uint8Array([0x22])), wrong)).toThrow(MergeError);
  });

  it('rechaza un stamp que no es Timestamp', () => {
    const left = new Timestamp(new Uint8Array([0x11]));
    // @ts-expect-error deliberately invalid type
    expect(() => left.addExisting(new OpAppend(new Uint8Array([0x22])), {})).toThrow(TypeError);
  });
});

// ─── M2: hasBitcoinAttestation ────────────────────────────────

// Bitcoin genesis block (80 bytes, same vector as in notary.test.ts)
const GENESIS_RAW_HEADER_HEX_TS =
  '01000000' +
  '0000000000000000000000000000000000000000000000000000000000000000' +
  '3ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a' +
  '29ab5f49' +
  'ffff001d' +
  '1dac2b7c';
const GENESIS_RAW_HEADER = hexToBytes(GENESIS_RAW_HEADER_HEX_TS);
const GENESIS_MERKLE_ROOT_INTERNAL = hexToBytes('3ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a');
const GENESIS_TIME = 1231006505;

describe('Timestamp — hasBitcoinAttestation (M2)', () => {
  it('returns true when the tree holds a Bitcoin attestation', () => {
    const ts = new Timestamp(new Uint8Array(32));
    ts.addAttestation(makeBitcoin(100));
    expect(ts.hasBitcoinAttestation()).toBe(true);
  });

  it('devuelve false si solo hay attestations pending', () => {
    const ts = new Timestamp(new Uint8Array(32));
    ts.addAttestation(makePending('https://a.pool.opentimestamps.org'));
    expect(ts.hasBitcoinAttestation()).toBe(false);
  });

  it('a Litecoin attestation alone is not a Bitcoin attestation', () => {
    const ts = new Timestamp(new Uint8Array(32));
    ts.addAttestation(makeLitecoin(100));
    expect(ts.hasBitcoinAttestation()).toBe(false);
  });

  it('an attestation of an unknown kind alone is not a Bitcoin attestation', () => {
    const ts = new Timestamp(new Uint8Array(32));
    ts.addAttestation(makeUnknown(new Uint8Array(8).fill(7), new Uint8Array([1])));
    expect(ts.hasBitcoinAttestation()).toBe(false);
  });

  it('a Bitcoin attestation deep in the tree is found from the root', () => {
    const ts = new Timestamp(new Uint8Array(32));
    ts.add(new OpSHA256()).add(new OpSHA256()).addAttestation(makeBitcoin(100));
    expect(ts.hasBitcoinAttestation()).toBe(true);
  });

  it('isTimestampComplete is gone: it meant something different in every implementation', () => {
    expect('isTimestampComplete' in new Timestamp(new Uint8Array(32))).toBe(false);
  });
});

describe('Timestamp — checking a Bitcoin attestation is left to the caller', () => {
  it("verifyBitcoin is gone: which attestation to check, and in what order, is the caller's policy", () => {
    expect('verifyBitcoin' in new Timestamp(new Uint8Array(32))).toBe(false);
  });

  it('a valid attestation is found behind one that fails, with allAttestations and verifyAgainstRawHeader', () => {
    const ts = new Timestamp(GENESIS_MERKLE_ROOT_INTERNAL);
    ts.addAttestation(makeBitcoin(5));
    ts.addAttestation(makeBitcoin(0));
    const headers = new Map([
      [0, GENESIS_RAW_HEADER],
      [5, new Uint8Array(80).fill(1)],
    ]);

    const verified: { height: number; time: number }[] = [];
    const failed: number[] = [];
    for (const { msg, attestation } of ts.allAttestations()) {
      if (attestation.kind !== 'bitcoin') continue;
      try {
        const time = verifyAgainstRawHeader(msg, headers.get(attestation.height)!);
        verified.push({ height: attestation.height, time });
      } catch (err) {
        expect(err).toBeInstanceOf(VerificationError);
        failed.push(attestation.height);
      }
    }

    expect(verified).toEqual([{ height: 0, time: GENESIS_TIME }]);
    expect(failed).toEqual([5]);
  });
});

// ─── B3: nothing outside the tree can change what the tree holds ───────────────

describe('a timestamp owns its state', () => {
  const written = (ts: Timestamp) => {
    const ctx = new StreamSerializationContext();
    ts.serialize(ctx);
    return bytesToHex(ctx.getOutput());
  };
  const digest32 = () => new Uint8Array(32).fill(7);
  const inputs: Array<[string, () => { input: Uint8Array; poke: () => void }]> = [
    [
      'a Uint8Array',
      () => {
        const b = digest32();
        return {
          input: b,
          poke: () => {
            b[0] = 0xff;
          },
        };
      },
    ],
    [
      'a Node Buffer',
      () => {
        const b = Buffer.alloc(32, 7);
        return {
          input: b,
          poke: () => {
            b[0] = 0xff;
          },
        };
      },
    ],
    [
      'a view into a larger buffer',
      () => {
        const big = new Uint8Array(64).fill(7);
        return {
          input: big.subarray(16, 48),
          poke: () => {
            big[16] = 0xff;
          },
        };
      },
    ],
  ];

  for (const [name, make] of inputs) {
    it(`the digest does not follow later writes to ${name} it was built from`, () => {
      const { input, poke } = make();
      const ts = new Timestamp(input);
      poke();
      expect(bytesToHex(ts.getDigest())).toBe('07'.repeat(32));
    });

    it(`writing into the bytes it hands out leaves the digest alone (built from ${name})`, () => {
      const ts = new Timestamp(make().input);
      ts.add(new OpSHA256()).addAttestation(makeBitcoin(1));
      ts.msg[0] = 0xee;
      ts.getDigest()[0] = 0xee;
      ts.allTips()[0]!.fill(0xee);
      ts.allAttestations()[0]!.msg.fill(0xee);
      expect(bytesToHex(ts.msg)).toBe('07'.repeat(32));
      expect(bytesToHex(ts.allAttestations()[0]!.msg)).toBe(bytesToHex(new OpSHA256().call(digest32())));
    });
  }

  it('msg cannot be replaced', () => {
    const ts = new Timestamp(digest32());
    expect(() => {
      (ts as { msg: Uint8Array }).msg = new Uint8Array(32);
    }).toThrow(TypeError);
    expect(bytesToHex(ts.getDigest())).toBe('07'.repeat(32));
  });

  it('changing an attestation after adding it does not change what is written', () => {
    const ts = new Timestamp(digest32());
    const att = makeBitcoin(5) as { height: number; tag: Uint8Array };
    ts.addAttestation(att as Attestation);
    att.height = 9;
    att.tag[0] = 0xee;
    expect(written(ts)).toBe('000588960d73d719010105');
  });

  it('changing the bytes of a pending attestation after adding it keeps the file readable', () => {
    const ts = new Timestamp(digest32());
    const att = makePending('https://a.example');
    ts.addAttestation(att);
    att.uriBytes[0] = 0x20;
    const reread = Timestamp.deserialize(de(hexToBytes(written(ts))), digest32());
    expect(reread.attestations[0]).toMatchObject({ kind: 'pending', uri: 'https://a.example' });
  });

  it('changing the payload of an unknown attestation after adding it does not change what is written', () => {
    const ts = new Timestamp(digest32());
    const att = makeUnknown(new Uint8Array(8).fill(9), new Uint8Array([1, 2, 3]));
    ts.addAttestation(att);
    att.payload[0] = 0xff;
    expect(written(ts)).toBe('00' + '09'.repeat(8) + '03010203');
  });

  it('the attestations it hands out cannot be edited', () => {
    const ts = new Timestamp(digest32());
    ts.addAttestation(makeBitcoin(5));
    const stored = Timestamp.deserialize(de(hexToBytes(written(ts))), digest32());
    for (const node of [ts, stored]) {
      for (const handed of [
        node.attestations[0]!,
        node.allAttestations()[0]!.attestation,
        node.getAttestations()[0]!,
      ]) {
        expect(() => {
          (handed as { height: number }).height = 9;
        }).toThrow(TypeError);
        handed.tag[0] = 0xee;
      }
      expect(written(node)).toBe('000588960d73d719010105');
    }
  });

  it('an attestation edited after adding cannot come back as a duplicate', () => {
    const ts = new Timestamp(digest32());
    const att = makeBitcoin(5) as { height: number };
    ts.addAttestation(att as Attestation);
    att.height = 9;
    ts.addAttestation(makeBitcoin(9));
    ts.addAttestation(makeBitcoin(9));
    expect(ts.attestations.map((a) => (a as { height: number }).height).sort()).toEqual([5, 9]);
  });

  it('two timestamps that are equal write the same bytes even after outside edits', () => {
    const a = new Timestamp(digest32());
    const att = makeBitcoin(5) as { height: number };
    a.addAttestation(att as Attestation);
    const b = new Timestamp(digest32());
    b.addAttestation(makeBitcoin(5));
    att.height = 6;
    expect(a.equals(b)).toBe(true);
    expect(written(a)).toBe(written(b));
  });

  it('changing the argument an operation hands out does not change its branch', () => {
    const ts = new Timestamp(digest32());
    const op = new OpAppend(new Uint8Array([0xaa]));
    const child = ts.add(op);
    child.addAttestation(makeBitcoin(1));
    op.arg[0] = 0xbb;
    expect(written(ts)).toBe('f001aa000588960d73d719010101');
    expect(bytesToHex(child.msg)).toBe(bytesToHex(op.call(ts.msg)));
  });

  it('an operation already added cannot be turned into a second copy of another branch', () => {
    const ts = new Timestamp(digest32());
    const op = new OpAppend(new Uint8Array([0xaa]));
    ts.add(op).addAttestation(makeBitcoin(1));
    op.arg[0] = 0xbb;
    ts.add(new OpAppend(new Uint8Array([0xbb]))).addAttestation(makeBitcoin(2));
    const reread = Timestamp.deserialize(de(hexToBytes(written(ts))), digest32());
    expect(reread.branches.map((b) => bytesToHex((b.op as OpAppend).arg))).toEqual(['aa', 'bb']);
  });

  it('a branch it hands out cannot be pointed at another operation or timestamp', () => {
    const ts = new Timestamp(digest32());
    ts.add(new OpSHA256()).addAttestation(makeBitcoin(1));
    const before = written(ts);
    const branch = ts.branches[0]! as { op: Op; stamp: Timestamp };
    expect(() => {
      branch.stamp = new Timestamp(new Uint8Array(32));
    }).toThrow(TypeError);
    expect(() => {
      branch.op = new OpReverse();
    }).toThrow(TypeError);
    expect(() => {
      (ts.branches as Array<unknown>).pop();
    }).toThrow(TypeError);
    expect(written(ts)).toBe(before);
  });

  it('a branch it hands out still reaches the live sub-timestamp', () => {
    const ts = new Timestamp(digest32());
    const child = ts.add(new OpSHA256());
    expect(ts.branches[0]!.stamp).toBe(child);
  });

  it('after a merge, editing what the source was built with does not change the target', () => {
    const source = new Timestamp(digest32());
    const op = new OpAppend(new Uint8Array([0xaa]));
    const att = makeBitcoin(5) as { height: number };
    source.add(op).addAttestation(att as Attestation);
    const target = new Timestamp(digest32());
    target.merge(source);
    op.arg[0] = 0xbb;
    att.height = 9;
    expect(written(target)).toBe('f001aa000588960d73d719010105');
  });

  it('an operation written by someone else cannot edit the message through call()', () => {
    class Scribbler extends Op {
      readonly tag = 0x99;
      readonly tagName = 'scribbler';
      override call(msg: Uint8Array): Uint8Array {
        msg[0] = 0xff;
        return new Uint8Array([1]);
      }
      override serialize(ctx: StreamSerializationContext): void {
        ctx.writeByte(this.tag);
      }
      override equals(other: Op): boolean {
        return other instanceof Scribbler;
      }
    }
    const ts = new Timestamp(digest32());
    ts.add(new Scribbler());
    expect(bytesToHex(ts.getDigest())).toBe('07'.repeat(32));
  });

  it('the message limit does not follow a reassigned Op.MAX_MSG_LENGTH', () => {
    const holder = Op as unknown as { MAX_MSG_LENGTH: number };
    const original = holder.MAX_MSG_LENGTH;
    try {
      holder.MAX_MSG_LENGTH = 5;
      expect(new Timestamp(digest32()).msg.length).toBe(32);
    } finally {
      holder.MAX_MSG_LENGTH = original;
    }
  });
});
