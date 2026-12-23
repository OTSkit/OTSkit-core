// test/context.test.ts
import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { runInNewContext } from 'node:vm';
import { StreamDeserializationContext, StreamSerializationContext } from '../src/context.js';
import {
  TruncatedStreamError,
  OversizedDataError,
  UndersizedDataError,
  VaruintOverflowError,
  BadMagicError,
  TrailingGarbageError,
} from '../src/errors.js';

const ser = () => new StreamSerializationContext();
const de = (b: Uint8Array) => new StreamDeserializationContext(b);

describe('readVaruint (LEB128)', () => {
  it.each([
    [0, [0x00]],
    [1, [0x01]],
    [127, [0x7f]],
    [128, [0x80, 0x01]],
    [16383, [0xff, 0x7f]],
  ])('decodifica %i', (value, bytes) => {
    expect(de(new Uint8Array(bytes)).readVaruint()).toBe(value);
  });

  it('roundtrip writeVaruint→readVaruint (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), (n) => {
        const s = ser();
        s.writeVaruint(n);
        expect(de(s.getOutput()).readVaruint()).toBe(n);
      }),
    );
  });

  it('lanza VaruintOverflowError si excede MAX_SAFE_INTEGER', () => {
    // 9 bytes of 0xff force a value above the safe-integer limit
    const bytes = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f]);
    expect(() => de(bytes).readVaruint()).toThrow(VaruintOverflowError);
  });

  it('lanza TruncatedStreamError si el varuint no termina', () => {
    expect(() => de(new Uint8Array([0x80])).readVaruint()).toThrow(TruncatedStreamError);
  });

  it('roundtrip exacto de MAX_SAFE_INTEGER', () => {
    const s = ser();
    s.writeVaruint(Number.MAX_SAFE_INTEGER);
    expect(de(s.getOutput()).readVaruint()).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('writeVaruint rechaza MAX_SAFE_INTEGER + 1', () => {
    expect(() => ser().writeVaruint(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
  });
});

describe('read / readVarbytes', () => {
  it('read past the end throws TruncatedStreamError', () => {
    expect(() => de(new Uint8Array([0x01])).read(2)).toThrow(TruncatedStreamError);
  });

  it('readVarbytes respeta maxLen', () => {
    const s = ser();
    s.writeVarbytes(new Uint8Array([1, 2, 3]));
    expect(de(s.getOutput()).readVarbytes(8)).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('readVarbytes excediendo maxLen lanza OversizedDataError', () => {
    const s = ser();
    s.writeVaruint(100); // declara 100 bytes
    expect(() => de(s.getOutput()).readVarbytes(10)).toThrow(OversizedDataError);
  });

  it('readVarbytes(maxLen=0): longitud 0 OK, longitud 1 lanza OversizedDataError', () => {
    const s0 = ser();
    s0.writeVarbytes(new Uint8Array(0));
    expect(de(s0.getOutput()).readVarbytes(0)).toEqual(new Uint8Array(0));
    const s1 = ser();
    s1.writeVarbytes(new Uint8Array([1]));
    expect(() => de(s1.getOutput()).readVarbytes(0)).toThrow(OversizedDataError);
  });
});

describe('assertMagic / assertEof', () => {
  it('magic correcto no lanza', () => {
    const magic = new Uint8Array([0x4f, 0x54, 0x53]);
    expect(() => de(magic).assertMagic(magic)).not.toThrow();
  });

  it('magic incorrecto lanza BadMagicError', () => {
    expect(() => de(new Uint8Array([1, 2, 3])).assertMagic(new Uint8Array([9, 9, 9]))).toThrow(BadMagicError);
  });

  it('magic truncado lanza TruncatedStreamError', () => {
    expect(() => de(new Uint8Array([1])).assertMagic(new Uint8Array([1, 2, 3]))).toThrow(TruncatedStreamError);
  });

  it('assertEof lanza TrailingGarbageError si quedan bytes', () => {
    const ctx = de(new Uint8Array([1, 2]));
    ctx.read(1);
    expect(() => ctx.assertEof()).toThrow(TrailingGarbageError);
  });

  it('assertEof no lanza al final exacto', () => {
    const ctx = de(new Uint8Array([1]));
    ctx.read(1);
    expect(() => ctx.assertEof()).not.toThrow();
  });
});

describe('byte serialization', () => {
  it('rechaza entrada que no es Uint8Array', () => {
    // @ts-expect-error deliberately invalid input
    expect(() => new StreamDeserializationContext([1, 2, 3])).toThrow(/Uint8Array/);
  });

  it('writeVarbytes→readVarbytes roundtrip (property)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
        const s = ser();
        s.writeVarbytes(bytes);
        expect(de(s.getOutput()).readVarbytes(64)).toEqual(bytes);
      }),
    );
  });
});

describe('StreamSerializationContext extras', () => {
  it('getter length refleja los bytes escritos', () => {
    const s = ser();
    expect(s.length).toBe(0);
    s.writeByte(0x01);
    expect(s.length).toBe(1);
  });

  it('writeByte lanza RangeError con valor fuera de 0..255', () => {
    expect(() => ser().writeByte(-1)).toThrow(RangeError);
    expect(() => ser().writeByte(256)).toThrow(RangeError);
  });

  it('the buffer grows automatically past 4096 bytes', () => {
    const s = ser();
    for (let i = 0; i < 4097; i++) s.writeByte(0xaa);
    expect(s.length).toBe(4097);
    expect(s.getOutput()[4096]).toBe(0xaa);
  });
});

describe('a padded varuint', () => {
  it.each([
    [0, [0x80, 0x00]],
    [127, [0xff, 0x00]],
    [128, [0x80, 0x81, 0x00]],
    [1, [0x81, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00]],
  ])('a padded encoding of %i is read with its value (A6)', (value, bytes) => {
    const reader = de(new Uint8Array(bytes));
    expect(reader.readVaruint()).toBe(value);
    expect(reader.counter).toBe(bytes.length);
  });

  it('a truncated or overflowing varuint is reported as such (A6)', () => {
    expect(() => de(new Uint8Array([0x80])).readVaruint()).toThrow(TruncatedStreamError);
    const tenBytes = new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x00]);
    expect(() => de(tenBytes).readVaruint()).toThrow(VaruintOverflowError);
  });

  it('any padding keeps the value (property, A6)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 32 }), fc.integer({ min: 1, max: 4 }), (n, padding) => {
        const s = ser();
        s.writeVaruint(n);
        const minimal = s.getOutput();
        const padded = new Uint8Array(minimal.length + padding).fill(0x80, minimal.length - 1);
        padded.set(minimal.subarray(0, -1));
        padded[minimal.length - 1] = minimal[minimal.length - 1]! | 0x80;
        padded[padded.length - 1] = 0x00;
        expect(de(padded).readVaruint()).toBe(n);
      }),
    );
  });
});

describe('read con length negativo', () => {
  it('lanza RangeError si length < 0', () => {
    expect(() => de(new Uint8Array([1])).read(-1)).toThrow(RangeError);
  });
});

describe('coverage edge cases', () => {
  it('counter refleja los bytes consumidos', () => {
    const ctx = de(new Uint8Array([1, 2, 3]));
    expect(ctx.counter).toBe(0);
    ctx.read(2);
    expect(ctx.counter).toBe(2);
  });

  it('readVaruint throws VaruintOverflowError for shift > 56 (10 continuation bytes)', () => {
    // 9 bytes with continuation bit (0x80, value 0) + 1 final byte: shift reaches 63 > 56
    const bytes = new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]);
    expect(() => de(bytes).readVaruint()).toThrow(VaruintOverflowError);
  });

  it('a length below the minimum is too short, not too long', () => {
    const s = ser();
    s.writeVarbytes(new Uint8Array([1, 2])); // longitud declarada = 2
    const read = () => de(s.getOutput()).readVarbytes(10, 5);
    expect(read).toThrow(UndersizedDataError);
    expect(read).not.toThrow(OversizedDataError);
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const bad = (value: unknown): any => value;
const NOT_A_NUMBER: ReadonlyArray<readonly [string, unknown]> = [
  ['undefined', undefined],
  ['null', null],
  ['a numeric string', '2'],
  ['true', true],
  ['a bigint', 2n],
  ['an array', [2]],
  ['an object', {}],
  ['a symbol', Symbol('2')],
];
const NOT_A_LENGTH: ReadonlyArray<readonly [string, number]> = [
  ['NaN', NaN],
  ['a fraction', 1.5],
  ['a negative', -1],
  ['Infinity', Infinity],
  ['-Infinity', -Infinity],
  ['2**53', 2 ** 53],
];
const EIGHT = () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

/** Runs `call` on a fresh reader and on one that has already read a byte; the cursor must not move. */
function expectRefused(call: (ctx: StreamDeserializationContext) => unknown, type: ErrorConstructor, code: string) {
  for (const skip of [0, 1]) {
    const ctx = de(EIGHT());
    ctx.read(skip);
    let thrown: unknown;
    try {
      call(ctx);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(type);
    expect((thrown as { code?: string }).code).toBe(code);
    expect(ctx.counter).toBe(skip);
    expect(ctx.readByte()).toBe(skip + 1);
  }
}

describe('a reader only moves by whole bytes (B6)', () => {
  it.each(NOT_A_NUMBER)('read refuses %s as a length and stays where it was', (_name, value) => {
    expectRefused((ctx) => ctx.read(bad(value)), TypeError, 'OTS_INVALID_ARGUMENT');
  });

  it.each(NOT_A_LENGTH)('read refuses %s as a length and stays where it was', (_name, value) => {
    expectRefused((ctx) => ctx.read(value), RangeError, 'OTS_OUT_OF_RANGE');
  });

  it('read accepts -0 as zero and the largest safe integer as a length the stream cannot satisfy', () => {
    const ctx = de(EIGHT());
    expect(ctx.read(-0)).toEqual(new Uint8Array(0));
    expect(Object.is(ctx.counter, 0)).toBe(true);
    expect(() => ctx.read(Number.MAX_SAFE_INTEGER)).toThrow(TruncatedStreamError);
    expect(ctx.read(8)).toEqual(EIGHT());
    expect(() => ctx.read(1)).toThrow(TruncatedStreamError);
    expect(ctx.counter).toBe(8);
  });

  it.each(NOT_A_NUMBER.filter(([name]) => name !== 'undefined'))(
    'readVarbytes refuses %s as either bound before reading the length prefix',
    (_name, value) => {
      expectRefused((ctx) => ctx.readVarbytes(bad(value)), TypeError, 'OTS_INVALID_ARGUMENT');
      expectRefused((ctx) => ctx.readVarbytes(8, bad(value)), TypeError, 'OTS_INVALID_ARGUMENT');
    },
  );

  it('readVarbytes needs a maximum, and an omitted minimum is zero', () => {
    expectRefused((ctx) => ctx.readVarbytes(bad(undefined)), TypeError, 'OTS_INVALID_ARGUMENT');
    expect(de(new Uint8Array([0])).readVarbytes(8, undefined)).toEqual(new Uint8Array(0));
  });

  it.each(NOT_A_LENGTH)('readVarbytes refuses %s as either bound before reading the length prefix', (_name, value) => {
    expectRefused((ctx) => ctx.readVarbytes(value), RangeError, 'OTS_OUT_OF_RANGE');
    expectRefused((ctx) => ctx.readVarbytes(8, value), RangeError, 'OTS_OUT_OF_RANGE');
  });

  it('readVarbytes refuses a minimum above the maximum as a wrong call, whatever the stream holds', () => {
    expectRefused((ctx) => ctx.readVarbytes(2, 5), RangeError, 'OTS_OUT_OF_RANGE');
    const empty = de(new Uint8Array(0));
    expect(() => empty.readVarbytes(2, 5)).toThrow(RangeError);
    expect(empty.counter).toBe(0);
  });

  it('readVarbytes with equal bounds reads exactly that length', () => {
    expect(de(new Uint8Array([2, 7, 9])).readVarbytes(2, 2)).toEqual(new Uint8Array([7, 9]));
    expect(() => de(new Uint8Array([1, 7])).readVarbytes(2, 2)).toThrow(UndersizedDataError);
    expect(() => de(new Uint8Array([3, 7, 9, 1])).readVarbytes(2, 2)).toThrow(OversizedDataError);
  });

  it.each([
    ['an array of the same bytes', [1, 2]],
    ['a string', 'ab'],
    ['null', null],
    ['undefined', undefined],
    ['an object with a length', { length: 2 }],
  ])('assertMagic refuses %s as the expected magic and stays where it was', (_name, value) => {
    expectRefused((ctx) => ctx.assertMagic(bad(value)), TypeError, 'OTS_INVALID_ARGUMENT');
  });

  it('assertMagic takes a Buffer like any other Uint8Array', () => {
    const ctx = de(EIGHT());
    ctx.assertMagic(Buffer.from([1, 2]));
    expect(ctx.counter).toBe(2);
    expect(() => ctx.assertMagic(Buffer.from([9]))).toThrow(BadMagicError);
  });

  it('every valid read returns exactly the bytes asked for and moves by that many (property)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), fc.array(fc.nat({ max: 80 })), (bytes, lengths) => {
        const ctx = de(bytes);
        let at = 0;
        for (const n of lengths) {
          if (n > bytes.length - at) {
            expect(() => ctx.read(n)).toThrow(TruncatedStreamError);
          } else {
            expect(ctx.read(n)).toEqual(bytes.subarray(at, at + n));
            at += n;
          }
          expect(ctx.counter).toBe(at);
        }
      }),
    );
  });

  it('a length that is not a whole non-negative number never moves the reader (property)', () => {
    const notWhole = fc.oneof(
      fc.double().filter((n) => !Number.isSafeInteger(n) || n < 0),
      fc.integer({ max: -1 }),
    );
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 16 }), fc.nat({ max: 16 }), notWhole, (bytes, skip, length) => {
        const ctx = de(bytes);
        const start = Math.min(skip, bytes.length);
        ctx.read(start);
        expect(() => ctx.read(length)).toThrow(RangeError);
        expect(ctx.counter).toBe(start);
      }),
    );
  });
});

describe('a writer takes whole blocks of bytes (R9)', () => {
  const NOT_BYTES = [[17], 'ab', new Uint16Array([17]), new ArrayBuffer(1), Object.create(Uint8Array.prototype)];

  it.each(NOT_BYTES)('writeVarbytes refuses what is not bytes and writes no length prefix (%#)', (value) => {
    const ctx = ser();
    ctx.writeByte(7);
    expect(() => ctx.writeVarbytes(value as Uint8Array)).toThrow(
      expect.objectContaining({ name: 'TypeError', code: 'OTS_INVALID_ARGUMENT' }),
    );
    expect(Array.from(ctx.getOutput())).toEqual([7]);
  });

  it.each(NOT_BYTES)('writeBytes refuses what is not bytes and writes nothing (%#)', (value) => {
    const ctx = ser();
    ctx.writeByte(7);
    expect(() => ctx.writeBytes(value as Uint8Array)).toThrow(
      expect.objectContaining({ name: 'TypeError', code: 'OTS_INVALID_ARGUMENT' }),
    );
    expect(Array.from(ctx.getOutput())).toEqual([7]);
  });

  it('one block larger than several doublings of the buffer is written whole, after what was there', () => {
    const block = Uint8Array.from({ length: 40_000 }, (_, i) => i % 251);
    const ctx = ser();
    ctx.writeByte(7);
    ctx.writeBytes(block);
    ctx.writeByte(9);
    const out = ctx.getOutput();
    expect(out.length).toBe(40_002);
    expect(out[0]).toBe(7);
    expect(Array.from(out.subarray(1, 40_001))).toEqual(Array.from(block));
    expect(out[40_001]).toBe(9);
  });

  it.each([4095, 4096, 4097])(
    'a block that ends at %i bytes keeps every byte on both sides of the first growth',
    (total) => {
      const ctx = ser();
      ctx.writeBytes(new Uint8Array(total - 2).fill(1));
      ctx.writeBytes(new Uint8Array([2, 3]));
      ctx.writeBytes(new Uint8Array([4]));
      const out = ctx.getOutput();
      expect(out.length).toBe(total + 1);
      expect(Array.from(out.subarray(total - 3))).toEqual([1, 2, 3, 4]);
    },
  );

  it('an empty block writes nothing', () => {
    const ctx = ser();
    ctx.writeBytes(new Uint8Array(0));
    expect(ctx.length).toBe(0);
  });

  it('a Buffer with an offset and bytes of another realm are written like any other bytes', () => {
    const ctx = ser();
    ctx.writeBytes(Buffer.from([0, 1, 2, 3, 4]).subarray(1, 4));
    ctx.writeVarbytes(runInNewContext('new Uint8Array([5, 6])') as Uint8Array);
    expect(Array.from(ctx.getOutput())).toEqual([1, 2, 3, 2, 5, 6]);
  });

  it('changing the block afterwards, or the output, does not change what the writer holds', () => {
    const block = new Uint8Array([1, 2, 3]);
    const ctx = ser();
    ctx.writeBytes(block);
    block[0] = 0xff;
    const out = ctx.getOutput();
    out[1] = 0xff;
    expect(Array.from(ctx.getOutput())).toEqual([1, 2, 3]);
    expect(ctx.getOutput()).not.toBe(out);
  });
});
