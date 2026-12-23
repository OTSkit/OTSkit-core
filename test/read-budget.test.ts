// test/read-budget.test.ts
// R7: what one read may cost is bounded, whatever the bytes say.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Timestamp } from '../src/timestamp.js';
import { DetachedTimestampFile } from '../src/detached-timestamp-file.js';
import { StreamDeserializationContext, READ_BUDGET } from '../src/context.js';
import { DeserializationError } from '../src/errors.js';

const LEAF = [0x00, 1, 2, 3, 4, 5, 6, 7, 8, 0x00]; // unknown attestation, empty payload

/** `chains` sibling branches: append two bytes, then `body`, then a leaf. */
const comb = (chains: number, body: number[]): Uint8Array => {
  const out: number[] = [];
  for (let c = 0; c < chains; c++) {
    if (c < chains - 1) out.push(0xff);
    out.push(0xf0, 0x02, c >> 8, c & 0xff, ...body, ...LEAF);
  }
  return Uint8Array.from(out);
};

const code = (attempt: () => unknown): unknown => {
  try {
    attempt();
  } catch (err) {
    return (err as { code?: unknown }).code;
  }
  return 'read';
};

describe('a read that would cost far more than its bytes is refused', () => {
  it('80 kB of one-byte operations over 4096-byte messages do not become 300 MB of tree', () => {
    const bytes = comb(300, new Array<number>(253).fill(0xf2)); // reverse x253
    expect(bytes.length).toBeLessThan(85_000);
    expect(code(() => Timestamp.deserialize(bytes, new Uint8Array(4094)))).toBe('OTS_READ_BUDGET_EXCEEDED');
  });

  it('160 kB of one-byte operations over tiny messages do not become 150 000 nodes', () => {
    const bytes = comb(600, new Array<number>(254).fill(0xf2));
    expect(bytes.length).toBeLessThan(170_000);
    expect(code(() => Timestamp.deserialize(bytes, new Uint8Array(1)))).toBe('OTS_READ_BUDGET_EXCEEDED');
  });

  it('75 kB asking for a keccak256 of 4096 bytes every 15 bytes stop before the work is done', () => {
    const bytes = comb(5000, [0x67]);
    expect(bytes.length).toBeLessThan(80_000);
    expect(code(() => Timestamp.deserialize(bytes, new Uint8Array(4094)))).toBe('OTS_READ_BUDGET_EXCEEDED');
  });
});

describe('what real tools write stays far inside the budget', () => {
  it('the longest path the format allows, over the longest message, is read', () => {
    const bytes = Uint8Array.from([...new Array<number>(255).fill(0xf2), ...LEAF]);
    expect(code(() => Timestamp.deserialize(bytes, new Uint8Array(4096)))).toBe('read');
  });
});

describe('a proof of 1 MiB shaped like a real one', () => {
  it('is read: 60 000 nodes of prepend-and-hash, as a calendar builds them', () => {
    const step = [0xf1, 0x20, ...new Array<number>(32).fill(7), 0x08]; // prepend 32 bytes, sha256
    const body = Array.from({ length: 100 }, () => step).flat();
    const bytes = comb(298, body);
    expect(bytes.length).toBeGreaterThan(1_000_000);
    expect(code(() => Timestamp.deserialize(bytes, new Uint8Array(32)))).toBe('read');
  });

  it('once read, it is merged into another node: a merge may spend what a read may', () => {
    const step = [0xf1, 0x20, ...new Array<number>(32).fill(7), 0x08];
    const bytes = comb(298, Array.from({ length: 100 }, () => step).flat());
    const read = Timestamp.deserialize(bytes, new Uint8Array(32));
    const node = new Timestamp(new Uint8Array(32));
    node.merge(read);
    expect(node.serializeToBytes()).toEqual(bytes);
  });
});

describe('the budget of a read', () => {
  it('can be spent to the last byte, and one more is refused as bytes that are not a valid proof', () => {
    const ctx = new StreamDeserializationContext(new Uint8Array(0));
    ctx.charge(READ_BUDGET - 1);
    ctx.charge(1);
    let error: unknown;
    try {
      ctx.charge(1);
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(DeserializationError);
    expect(error).toMatchObject({ name: 'ReadBudgetError', code: 'OTS_READ_BUDGET_EXCEEDED' });
  });
});

describe('each read has its own budget', () => {
  it('two reads that each spend more than half of it both succeed', () => {
    const bytes = comb(18, new Array<number>(253).fill(0xf2)); // about 40 MiB of budget
    const root = new Uint8Array(4094);
    expect(code(() => Timestamp.deserialize(bytes, root))).toBe('read');
    expect(code(() => Timestamp.deserialize(bytes, root))).toBe('read');
    expect(code(() => Timestamp.deserialize(comb(36, new Array<number>(253).fill(0xf2)), root))).toBe(
      'OTS_READ_BUDGET_EXCEEDED',
    );
  });
});

describe('a .ots file has the budget of its tree', () => {
  it('the same tree is refused inside a file', () => {
    const header = readFileSync(new URL('./fixtures/ots/opentimestamps-client/hello-world.txt.ots', import.meta.url));
    const bytes = Uint8Array.from([
      ...header.subarray(0, 31), // magic
      0x01, // version
      0x08, // sha256
      ...new Uint8Array(32), // file digest
      0xf0,
      0xde,
      0x1f,
      ...new Uint8Array(4062), // append 4062 bytes: a 4094-byte message
      ...comb(300, new Array<number>(252).fill(0xf2)),
    ]);
    expect(code(() => DetachedTimestampFile.deserialize(bytes))).toBe('OTS_READ_BUDGET_EXCEEDED');
  });
});

describe('attestations count too', () => {
  it('1.5 MB of one attestation repeated 140 000 times is refused, though the node would keep one', () => {
    const bytes = new Uint8Array(140_000 * 11 - 1);
    for (let i = 0; i < 140_000; i++) bytes.set(i < 139_999 ? [0xff, ...LEAF] : LEAF, i * 11);
    expect(code(() => Timestamp.deserialize(bytes, new Uint8Array(32)))).toBe('OTS_READ_BUDGET_EXCEEDED');
  });
});
