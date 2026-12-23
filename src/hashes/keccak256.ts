// src/hashes/keccak256.ts

// Keccak-256 as submitted to the SHA-3 competition (the one Ethereum uses), pure
// synchronous TypeScript. NOT SHA3-256: same Keccak-f[1600] permutation, rate and
// capacity (FIPS 202), but the padding starts with 0x01 instead of 0x06.
//
// Each 64-bit lane is two 32-bit words (low, then high), so the engine stays in 32-bit
// integer arithmetic: a proof may ask for thousands of these, and BigInt lanes took
// about a millisecond for each 4096-byte message.
const RATE = 136; // bytes per block: (1600 - 2 * 256) / 8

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

const RC_LOW = Uint32Array.from(ROUND_CONSTANTS, (rc) => Number(rc & 0xffffffffn));
const RC_HIGH = Uint32Array.from(ROUND_CONSTANTS, (rc) => Number(rc >> 32n));

/** Where each lane goes in ρ and π (as a word index) and how far it is rotated, in the order the walk visits them. */
const PI: number[] = [];
const RHO: number[] = [];
for (let t = 0, x = 1, y = 0; t < 24; t++) {
  [x, y] = [y, (2 * x + 3 * y) % 5];
  PI.push(2 * (x + 5 * y));
  RHO.push((((t + 1) * (t + 2)) / 2) % 64); // never 0 nor 32
}

/** Keccak-f[1600] in place. Lane (x, y) is the words 2 * (x + 5 * y) (low) and the next one (high). */
function permute(s: Uint32Array): void {
  const c = new Uint32Array(10);
  for (let round = 0; round < 24; round++) {
    // θ
    for (let i = 0; i < 10; i++) c[i] = s[i]! ^ s[i + 10]! ^ s[i + 20]! ^ s[i + 30]! ^ s[i + 40]!;
    for (let x = 0; x < 10; x += 2) {
      const low = c[(x + 2) % 10]!;
      const high = c[((x + 2) % 10) + 1]!;
      const dLow = c[(x + 8) % 10]! ^ ((low << 1) | (high >>> 31));
      const dHigh = c[((x + 8) % 10) + 1]! ^ ((high << 1) | (low >>> 31));
      for (let y = 0; y < 50; y += 10) {
        s[x + y]! ^= dLow;
        s[x + y + 1]! ^= dHigh;
      }
    }
    // ρ and π
    let low = s[2]!;
    let high = s[3]!;
    for (let t = 0; t < 24; t++) {
      const to = PI[t]!;
      const nextLow = s[to]!;
      const nextHigh = s[to + 1]!;
      const r = RHO[t]!;
      if (r < 32) {
        s[to] = (low << r) | (high >>> (32 - r));
        s[to + 1] = (high << r) | (low >>> (32 - r));
      } else {
        s[to] = (high << (r - 32)) | (low >>> (64 - r));
        s[to + 1] = (low << (r - 32)) | (high >>> (64 - r));
      }
      low = nextLow;
      high = nextHigh;
    }
    // χ
    for (let i = 0; i < 50; i += i % 10 === 1 ? 9 : 1) {
      // One half (low or high) of the five lanes of a row.
      const a0 = s[i]!;
      const a1 = s[i + 2]!;
      const a2 = s[i + 4]!;
      const a3 = s[i + 6]!;
      const a4 = s[i + 8]!;
      s[i] = a0 ^ (~a1 & a2);
      s[i + 2] = a1 ^ (~a2 & a3);
      s[i + 4] = a2 ^ (~a3 & a4);
      s[i + 6] = a3 ^ (~a4 & a0);
      s[i + 8] = a4 ^ (~a0 & a1);
    }
    // ι
    s[0]! ^= RC_LOW[round]!;
    s[1]! ^= RC_HIGH[round]!;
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

  const state = new Uint32Array(50);
  for (let off = 0; off < padded.length; off += RATE) {
    for (let i = 0; i < RATE / 4; i++) state[i]! ^= dv.getUint32(off + i * 4, true);
    permute(state);
  }

  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, state[i]!, true);
  return out;
}
