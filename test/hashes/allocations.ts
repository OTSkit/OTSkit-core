// test/hashes/allocations.ts

/** Length of the largest Uint8Array made while `run` executes. */
export function largestUint8ArrayMadeBy(run: () => void): number {
  const Real = globalThis.Uint8Array;
  let largest = 0;
  globalThis.Uint8Array = new Proxy(Real, {
    construct(target, args: unknown[], newTarget) {
      const made = Reflect.construct(target, args, newTarget) as Uint8Array;
      largest = Math.max(largest, made.length);
      return made;
    },
  });
  try {
    run();
  } finally {
    globalThis.Uint8Array = Real;
  }
  return largest;
}

/** Lengths on both sides of every padding boundary of a 64-byte block hash. */
export const BOUNDARY_LENGTHS = [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 121, 127, 128, 129, 1000];

/** `length` bytes that sit in the middle of a larger buffer, with other bytes before and after. */
export function viewInsideBuffer(length: number): Uint8Array {
  const buffer = Uint8Array.from({ length: length + 150 }, (_, i) => (i * 7 + 3) % 256);
  return buffer.subarray(77, 77 + length);
}
