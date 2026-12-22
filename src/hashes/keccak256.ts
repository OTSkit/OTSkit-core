// src/hashes/keccak256.ts

// Keccak-256 as submitted to the SHA-3 competition (the one Ethereum uses), pure
// synchronous TypeScript. NOT SHA3-256: same Keccak-f[1600] permutation, rate and
// capacity (FIPS 202), but the padding starts with 0x01 instead of 0x06.
//
// ponytail: 64-bit lanes as BigInt — the simplest form of the spec, a few ms for the
// 4096-byte maximum an op receives. Split lanes into 32-bit halves if this ever
// hashes whole files.
const RATE = 136; // bytes per block: (1600 - 2 * 256) / 8
const MASK = (1n << 64n) - 1n;

const ROUND_CONSTANTS = [
  0x0000000000000001n,
  0x0000000000008082n,
  0x800000000000808an,
  0x8000000080008000n,
  0x000000000000808bn,
  0x0000000080000001n,
  0x8000000080008081n,
  0x8000000000008009n,
  0x000000000000008an,
  0x0000000000000088n,
  0x0000000080008009n,
  0x000000008000000an,
  0x000000008000808bn,
  0x800000000000008bn,
  0x8000000000008089n,
  0x8000000000008003n,
  0x8000000000008002n,
  0x8000000000000080n,
  0x000000000000800an,
  0x800000008000000an,
  0x8000000080008081n,
  0x8000000000008080n,
  0x0000000080000001n,
  0x8000000080008008n,
];

const rol = (x: bigint, n: number): bigint => ((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK;

/** Keccak-f[1600] in place. Lane (x, y) lives at index x + 5 * y. */
function permute(s: bigint[]): void {
  for (const rc of ROUND_CONSTANTS) {
    // θ
    const c = [0, 1, 2, 3, 4].map((x) => s[x]! ^ s[x + 5]! ^ s[x + 10]! ^ s[x + 15]! ^ s[x + 20]!);
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5]! ^ rol(c[(x + 1) % 5]!, 1);
      for (let y = 0; y < 25; y += 5) s[x + y] = s[x + y]! ^ d;
    }
    // ρ and π
    let x = 1;
    let y = 0;
    let current = s[1]!;
    for (let t = 0; t < 24; t++) {
      [x, y] = [y, (2 * x + 3 * y) % 5];
      const next = s[x + 5 * y]!;
      s[x + 5 * y] = rol(current, (((t + 1) * (t + 2)) / 2) % 64);
      current = next;
    }
    // χ
    for (let row = 0; row < 25; row += 5) {
      const t = s.slice(row, row + 5);
      for (let i = 0; i < 5; i++) s[row + i] = t[i]! ^ ((t[(i + 1) % 5]! ^ MASK) & t[(i + 2) % 5]!);
    }
    // ι
    s[0] = s[0]! ^ rc;
  }
}

export function keccak256(msg: Uint8Array): Uint8Array<ArrayBuffer> {
  // Padding 10*1 with the first bit in the byte right after the message and the
  // last one in the top bit of the block (both land in one byte when they must).
  const padded = new Uint8Array((Math.floor(msg.length / RATE) + 1) * RATE);
  padded.set(msg, 0);
  padded[msg.length] = 0x01;
  padded[padded.length - 1]! |= 0x80;
  const dv = new DataView(padded.buffer);

  const state = new Array<bigint>(25).fill(0n);
  for (let off = 0; off < padded.length; off += RATE) {
    for (let i = 0; i < RATE / 8; i++) state[i] = state[i]! ^ dv.getBigUint64(off + i * 8, true);
    permute(state);
  }

  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) odv.setBigUint64(i * 8, state[i]!, true);
  return out;
}
