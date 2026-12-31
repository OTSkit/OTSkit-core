// test/ops.test.ts
import { describe, it, expect } from 'vitest';
import {
  type Op,
  OpAppend,
  OpPrepend,
  OpReverse,
  OpHexlify,
  OpSHA1,
  OpRIPEMD160,
  OpSHA256,
  CryptOp,
  buildTagTable,
  compareOps,
  hashFile,
  readOp,
  writeOp,
  MAX_MSG_LENGTH,
} from '../src/ops.js';
import { OpKECCAK256 } from '../src/index.js';
import {
  OpExecutionError,
  ResultTooLongError,
  MessageTooLongError,
  UnknownOperationError,
  OversizedDataError,
  UndersizedDataError,
  TruncatedStreamError,
} from '../src/errors.js';
import { StreamSerializationContext, StreamDeserializationContext } from '../src/context.js';
import { bytesToHex } from '../src/utils.js';
import { Timestamp } from '../src/timestamp.js';

const readFirstOp = (ctx: StreamDeserializationContext): Op => readOp(ctx, ctx.readByte());

const out = (op: Op) => {
  const c = new StreamSerializationContext();
  writeOp(c, op);
  return Array.from(c.getOutput());
};

function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected a throw');
}

describe('OpAppend', () => {
  it('TAG and tagName', () => {
    expect(OpAppend.TAG).toBe(0xf0);
    expect(new OpAppend(new Uint8Array([1])).tagName).toBe('append');
  });
  it('call appends the suffix', () => {
    expect(Array.from(new OpAppend(new Uint8Array([3, 4])).call(new Uint8Array([1, 2])))).toEqual([1, 2, 3, 4]);
  });
  it('serialize → [tag, varbytes(arg)]', () => {
    expect(out(new OpAppend(new Uint8Array([0xde, 0xad])))).toEqual([0xf0, 0x02, 0xde, 0xad]);
  });
  it('equals compares type and arg', () => {
    expect(new OpAppend(new Uint8Array([1])).equals(new OpAppend(new Uint8Array([1])))).toBe(true);
    expect(new OpAppend(new Uint8Array([1])).equals(new OpAppend(new Uint8Array([2])))).toBe(false);
    expect(new OpAppend(new Uint8Array([1])).equals(new OpPrepend(new Uint8Array([1])))).toBe(false);
  });
  it('rejects an arg that is not a Uint8Array', () => {
    // @ts-expect-error invalid arg
    expect(() => new OpAppend([1, 2])).toThrow(/Uint8Array/);
  });
  it('a message that is too long throws MessageTooLongError', () => {
    expect(() => new OpAppend(new Uint8Array([1])).call(new Uint8Array(4097))).toThrow(MessageTooLongError);
  });
  it('a result that is too long throws ResultTooLongError', () => {
    expect(() => new OpAppend(new Uint8Array(4000)).call(new Uint8Array(4000))).toThrow(ResultTooLongError);
  });
  it('defensive copy: changing the original arg does not change the op', () => {
    const arg = new Uint8Array([0xde, 0xad]);
    const op = new OpAppend(arg);
    arg[0] = 0x00;
    expect(out(op)).toEqual([0xf0, 0x02, 0xde, 0xad]);
    expect(Array.from(op.call(new Uint8Array([1])))).toEqual([1, 0xde, 0xad]);
  });
});

describe('OpPrepend', () => {
  it('TAG', () => {
    expect(OpPrepend.TAG).toBe(0xf1);
  });
  it('call prepends the prefix', () => {
    expect(Array.from(new OpPrepend(new Uint8Array([3, 4])).call(new Uint8Array([1, 2])))).toEqual([3, 4, 1, 2]);
  });
  it('serialize', () => {
    expect(out(new OpPrepend(new Uint8Array([0xaa, 0xbb])))).toEqual([0xf1, 0x02, 0xaa, 0xbb]);
  });
  it('equals compares type and arg', () => {
    expect(new OpPrepend(new Uint8Array([1])).equals(new OpPrepend(new Uint8Array([1])))).toBe(true);
    expect(new OpPrepend(new Uint8Array([1])).equals(new OpPrepend(new Uint8Array([2])))).toBe(false);
    expect(new OpPrepend(new Uint8Array([1])).equals(new OpAppend(new Uint8Array([1])))).toBe(false);
  });
});

describe('OpReverse', () => {
  it('TAG and tagName', () => {
    expect(OpReverse.TAG).toBe(0xf2);
    expect(new OpReverse().tagName).toBe('reverse');
  });
  it('call reverses the bytes', () => {
    expect(Array.from(new OpReverse().call(new Uint8Array([1, 2, 3])))).toEqual([3, 2, 1]);
  });
  it('serialize → [tag]', () => {
    expect(out(new OpReverse())).toEqual([0xf2]);
  });
  it('an empty message is refused: the result would be the message itself', () => {
    const error = thrownBy(() => new OpReverse().call(new Uint8Array(0)));
    expect(error).toBeInstanceOf(OpExecutionError);
    expect(error).toMatchObject({ code: 'OTS_OP_EXECUTION_FAILED' });
  });
  it('a one-byte message is reversed to itself', () => {
    expect(Array.from(new OpReverse().call(new Uint8Array([7])))).toEqual([7]);
  });
  it('equals by type alone', () => {
    expect(new OpReverse().equals(new OpReverse())).toBe(true);
    expect(new OpReverse().equals(new OpHexlify())).toBe(false);
  });
});

describe('OpHexlify', () => {
  it('TAG', () => {
    expect(OpHexlify.TAG).toBe(0xf3);
  });
  it('call produces the ASCII hex representation', () => {
    expect(Array.from(new OpHexlify().call(new Uint8Array([0xde, 0xad])))).toEqual([0x64, 0x65, 0x61, 0x64]);
  });
  it('serialize → [tag]', () => {
    expect(out(new OpHexlify())).toEqual([0xf3]);
  });
  it('an empty message is refused: the result would be the message itself', () => {
    const error = thrownBy(() => new OpHexlify().call(new Uint8Array(0)));
    expect(error).toBeInstanceOf(OpExecutionError);
    expect(error).toMatchObject({ code: 'OTS_OP_EXECUTION_FAILED' });
  });
  it('rejects messages > 2048 bytes (own limit)', () => {
    expect(() => new OpHexlify().call(new Uint8Array(2049))).toThrow(/exceeds/);
  });
  it('equals by type', () => {
    expect(new OpHexlify().equals(new OpHexlify())).toBe(true);
    expect(new OpHexlify().equals(new OpReverse())).toBe(false);
  });
});

describe('CryptOps', () => {
  it('tags and digestLength', () => {
    expect(OpSHA1.TAG).toBe(0x02);
    expect(OpRIPEMD160.TAG).toBe(0x03);
    expect(OpSHA256.TAG).toBe(0x08);
    expect(new OpSHA1().digestLength).toBe(20);
    expect(new OpRIPEMD160().digestLength).toBe(20);
    expect(new OpSHA256().digestLength).toBe(32);
  });
  it('son CryptOp', () => {
    expect(new OpSHA256()).toBeInstanceOf(CryptOp);
  });
  it('sha256("") vector', () => {
    expect(bytesToHex(new OpSHA256().call(new Uint8Array(0)))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });
  it('sha1("") vector', () => {
    expect(bytesToHex(new OpSHA1().call(new Uint8Array(0)))).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
  });
  it('ripemd160("") vector', () => {
    expect(bytesToHex(new OpRIPEMD160().call(new Uint8Array(0)))).toBe('9c1185a5c5e9fc54612808977ee8f548b2258d31');
  });
  it('serialize → [tag]', () => {
    expect(out(new OpSHA256())).toEqual([0x08]);
  });
  it('equals by type (SHA256)', () => {
    expect(new OpSHA256().equals(new OpSHA256())).toBe(true);
    expect(new OpSHA256().equals(new OpSHA1())).toBe(false);
  });
  it('equals by type (SHA1)', () => {
    expect(new OpSHA1().equals(new OpSHA1())).toBe(true);
    expect(new OpSHA1().equals(new OpSHA256())).toBe(false);
  });
  it('equals by type (RIPEMD160)', () => {
    expect(new OpRIPEMD160().equals(new OpRIPEMD160())).toBe(true);
    expect(new OpRIPEMD160().equals(new OpSHA256())).toBe(false);
  });
});

describe('OpKECCAK256', () => {
  it('has tag 0x67 and the name keccak256', () => {
    expect(OpKECCAK256.TAG).toBe(0x67);
    expect(new OpKECCAK256().tagName).toBe('keccak256');
  });
  it('is a tree operation, not a file hash operation', () => {
    expect(new OpKECCAK256()).not.toBeInstanceOf(CryptOp);
  });
  it('applies the original Keccak-256 to the message', () => {
    expect(bytesToHex(new OpKECCAK256().call(new Uint8Array(0)))).toBe(
      'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470',
    );
  });
  it('is written as the single byte 0x67', () => {
    expect(out(new OpKECCAK256())).toEqual([0x67]);
  });
  it('is read back from the byte 0x67', () => {
    expect(readFirstOp(new StreamDeserializationContext(new Uint8Array([0x67])))).toBeInstanceOf(OpKECCAK256);
  });
  it('equals another keccak256 and no other operation', () => {
    expect(new OpKECCAK256().equals(new OpKECCAK256())).toBe(true);
    expect(new OpKECCAK256().equals(new OpSHA256())).toBe(false);
  });
  it('accepts a 4096-byte message and rejects a 4097-byte one', () => {
    expect(new OpKECCAK256().call(new Uint8Array(4096)).length).toBe(32);
    expect(() => new OpKECCAK256().call(new Uint8Array(4097))).toThrow(MessageTooLongError);
  });
});

const de = (b: number[]) => new StreamDeserializationContext(new Uint8Array(b));

describe('reading an operation', () => {
  it('tag unario conocido → instancia correcta', () => {
    expect(readFirstOp(de([0xf2]))).toBeInstanceOf(OpReverse);
  });
  it('a known binary tag → reads the arg', () => {
    const op = readFirstOp(de([0xf0, 0x02, 0xde, 0xad]));
    expect(op).toBeInstanceOf(OpAppend);
    expect(Array.from((op as OpAppend).arg)).toEqual([0xde, 0xad]);
  });
  it('tag cripto conocido', () => {
    expect(readFirstOp(de([0x08]))).toBeInstanceOf(OpSHA256);
  });
  it('tag desconocido → UnknownOperationError', () => {
    expect(() => readFirstOp(de([0x99]))).toThrow(UnknownOperationError);
  });
  it('a binary op with an arg of length 0 → error', () => {
    expect(() => readFirstOp(de([0xf0, 0x00]))).toThrow(UndersizedDataError);
  });
  it('a binary op with an arg over 4096 → error', () => {
    // varuint 4097 = [0x81, 0x20]
    expect(() => readFirstOp(de([0xf0, 0x81, 0x20]))).toThrow(OversizedDataError);
  });
  it('a truncated stream → error', () => {
    expect(() => readFirstOp(de([]))).toThrow(TruncatedStreamError);
  });
  it('roundtrip serialize→deserialize (append)', () => {
    const original = new OpAppend(new Uint8Array([1, 2, 3]));
    const c = new StreamSerializationContext();
    writeOp(c, original);
    const back = readFirstOp(new StreamDeserializationContext(c.getOutput()));
    expect(original.equals(back)).toBe(true);
  });
});

it('buildTagTable rejects duplicate tags', () => {
  const f = () => new OpReverse();
  expect(() =>
    buildTagTable([
      [0x01, f],
      [0x01, f],
    ]),
  ).toThrow(/duplicate/);
});

describe('reading an operation whose tag is already taken', () => {
  it('dispatches with an already-read tag (binary)', () => {
    // 0xf0 = append; the ctx holds only the varbytes of the arg: [0x02, 0xde, 0xad]
    const ctx = new StreamDeserializationContext(new Uint8Array([0x02, 0xde, 0xad]));
    const op = readOp(ctx, 0xf0);
    expect(op).toBeInstanceOf(OpAppend);
    expect(Array.from((op as OpAppend).arg)).toEqual([0xde, 0xad]);
  });

  it('an unknown tag throws UnknownOperationError', () => {
    const ctx = new StreamDeserializationContext(new Uint8Array(0));
    expect(() => readOp(ctx, 0x99)).toThrow(UnknownOperationError);
  });
});

describe('CryptOp.hashFile', () => {
  it('hashes content larger than MAX_MSG_LENGTH (call does reject it)', () => {
    const big = new Uint8Array(MAX_MSG_LENGTH + 1000).fill(0x41);
    expect(() => new OpSHA256().call(big)).toThrow(MessageTooLongError);
    expect(hashFile(new OpSHA256(), big).length).toBe(32);
  });

  it('hashFile matches call for small messages', () => {
    const m = new Uint8Array([1, 2, 3]);
    expect(bytesToHex(hashFile(new OpSHA256(), m))).toEqual(bytesToHex(new OpSHA256().call(m)));
  });

  it('rejects input that is not a Uint8Array', () => {
    // @ts-expect-error deliberately invalid input
    expect(() => hashFile(new OpSHA256(), [1, 2, 3])).toThrow(TypeError);
  });
});

// ─── an operation is a value; nothing outside can change it ────────────────

describe('an operation cannot be changed after it is built', () => {
  const binaries = [OpAppend, OpPrepend] as const;
  const inputs: Array<[string, () => { input: Uint8Array; poke: () => void }]> = [
    [
      'a Uint8Array',
      () => {
        const b = new Uint8Array([0xaa]);
        return {
          input: b,
          poke: () => {
            b[0] = 0xbb;
          },
        };
      },
    ],
    [
      'a Node Buffer',
      () => {
        const b = Buffer.from([0xaa]);
        return {
          input: b,
          poke: () => {
            b[0] = 0xbb;
          },
        };
      },
    ],
    [
      'a view into a larger buffer',
      () => {
        const big = new Uint8Array([0, 0xaa, 0]);
        return {
          input: big.subarray(1, 2),
          poke: () => {
            big[1] = 0xbb;
          },
        };
      },
    ],
  ];

  for (const ctor of binaries) {
    for (const [name, make] of inputs) {
      it(`${ctor.name} does not follow later writes to ${name} it was built from`, () => {
        const { input, poke } = make();
        const op = new ctor(input);
        poke();
        expect(out(op)).toEqual([ctor.TAG, 1, 0xaa]);
      });
    }

    it(`${ctor.name}: writing into the argument it hands out leaves it alone`, () => {
      const op = new ctor(new Uint8Array([0xaa]));
      op.arg[0] = 0xbb;
      expect(Array.from(op.arg)).toEqual([0xaa]);
      expect(out(op)).toEqual([ctor.TAG, 1, 0xaa]);
    });

    it(`${ctor.name}: the argument cannot be replaced`, () => {
      const op = new ctor(new Uint8Array([0xaa]));
      expect(() => {
        (op as { arg: Uint8Array }).arg = new Uint8Array([0xbb]);
      }).toThrow(TypeError);
    });

    for (const size of [1, 32, 4096]) {
      it(`${ctor.name}: writing into a result or into the bytes written leaves a ${size}-byte argument alone`, () => {
        const arg = new Uint8Array(size).fill(0xaa);
        const op = new ctor(arg);
        op.call(new Uint8Array(0)).fill(0xbb);
        const ctx = new StreamSerializationContext();
        writeOp(ctx, op);
        const written = ctx.getOutput();
        written.fill(0xbb);
        ctx.getOutput().fill(0xbb);
        expect(op.arg).toEqual(arg);
        expect(op.call(new Uint8Array(0))).toEqual(arg);
        expect(op.equals(new ctor(arg))).toBe(true);
        expect(out(op).slice(-size)).toEqual(Array.from(arg));
      });
    }

    it(`${ctor.name}: a tree still finds its branch after every copy handed out has been written into`, () => {
      const source = Buffer.from([0xaa]);
      const op = new ctor(source);
      const root = new Timestamp(new Uint8Array([0x01]));
      const child = root.add(op);
      source[0] = 0xbb;
      op.arg[0] = 0xbb;
      op.call(new Uint8Array([0x01])).fill(0xbb);
      expect(root.add(new ctor(new Uint8Array([0xaa])))).toBe(child);
      expect(root.add(op)).toBe(child);
      expect(root.branches).toHaveLength(1);
    });

    it(`${ctor.name}: two 4096-byte arguments that differ in the last byte are told apart and ordered`, () => {
      const low = new Uint8Array(4096).fill(0x11);
      const high = new Uint8Array(low);
      high[4095] = 0x12;
      expect(new ctor(low).equals(new ctor(new Uint8Array(low)))).toBe(true);
      expect(new ctor(low).equals(new ctor(high))).toBe(false);
      expect(compareOps(new ctor(low), new ctor(high))).toBeLessThan(0);
      expect(compareOps(new ctor(high), new ctor(low))).toBeGreaterThan(0);
      expect(compareOps(new ctor(low), new ctor(new Uint8Array(low)))).toBe(0);
    });
  }

  const builtIn: Array<[string, () => Op]> = [
    ['append', () => new OpAppend(new Uint8Array([1]))],
    ['prepend', () => new OpPrepend(new Uint8Array([1]))],
    ['reverse', () => new OpReverse()],
    ['hexlify', () => new OpHexlify()],
    ['sha1', () => new OpSHA1()],
    ['ripemd160', () => new OpRIPEMD160()],
    ['sha256', () => new OpSHA256()],
    ['keccak256', () => new OpKECCAK256()],
  ];
  for (const [name, make] of builtIn) {
    it(`${name}: tag and name cannot be reassigned`, () => {
      const op = make() as unknown as { tag: number; tagName: string; digestLength?: number; extra?: number };
      const tag = op.tag;
      expect(() => {
        op.tag = 0x02;
      }).toThrow(TypeError);
      expect(() => {
        op.tagName = 'other';
      }).toThrow(TypeError);
      expect(() => {
        op.digestLength = 1;
      }).toThrow(TypeError);
      expect(() => {
        op.extra = 1;
      }).toThrow(TypeError);
      expect(op.tag).toBe(tag);
    });
  }
});

describe('an empty message', () => {
  it.each([
    ['append', () => new OpAppend(new Uint8Array([1])), '01'],
    ['prepend', () => new OpPrepend(new Uint8Array([1])), '01'],
    ['sha1', () => new OpSHA1(), 'da39a3ee5e6b4b0d3255bfef95601890afd80709'],
    ['ripemd160', () => new OpRIPEMD160(), '9c1185a5c5e9fc54612808977ee8f548b2258d31'],
    ['sha256', () => new OpSHA256(), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['keccak256', () => new OpKECCAK256(), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'],
  ] as const)('%s takes it, as python-opentimestamps does', (_name, make, expected) => {
    expect(bytesToHex(make().call(new Uint8Array(0)))).toBe(expected);
  });
});

describe('the tag of an operation is the one the format defines', () => {
  const tags = [
    ['OpAppend', OpAppend, 0xf0],
    ['OpPrepend', OpPrepend, 0xf1],
    ['OpReverse', OpReverse, 0xf2],
    ['OpHexlify', OpHexlify, 0xf3],
    ['OpSHA1', OpSHA1, 0x02],
    ['OpRIPEMD160', OpRIPEMD160, 0x03],
    ['OpSHA256', OpSHA256, 0x08],
    ['OpKECCAK256', OpKECCAK256, 0x67],
  ] as const;

  it.each(tags)('%s.TAG cannot be written or redefined, and keeps its value', (_name, ctor, tag) => {
    expect(Object.getOwnPropertyDescriptor(ctor, 'TAG')).toEqual({
      value: tag,
      writable: false,
      enumerable: true,
      configurable: false,
    });
    expect(() => {
      (ctor as { TAG: number }).TAG = 0x99;
    }).toThrow(TypeError);
    expect(ctor.TAG).toBe(tag);
  });
});
