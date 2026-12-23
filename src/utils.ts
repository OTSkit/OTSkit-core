import { coded } from './coded.js';
// src/utils.ts — internal helpers, not exported by the package.

// The getter is taken off its prototype on purpose, to be called on any value.
// eslint-disable-next-line @typescript-eslint/unbound-method
const typedArrayName = Object.getOwnPropertyDescriptor(
  Object.getPrototypeOf(Uint8Array.prototype) as object,
  Symbol.toStringTag,
)!.get as (this: unknown) => unknown;

/**
 * True for a Uint8Array of any realm (a Node.js Buffer is one). `instanceof` fails for bytes
 * made in an iframe or a test sandbox and passes for an object that borrows the prototype;
 * this reads the type the engine recorded (ECMA-262, get %TypedArray%.prototype[@@toStringTag]).
 */
export function isBytes(value: unknown): value is Uint8Array {
  return typedArrayName.call(value) === 'Uint8Array';
}

const HEX_RE = /^[0-9a-fA-F]*$/;

/** Converts a hex string into bytes. Requires even length and hex digits only. */
export function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw coded(new Error(`hex string must have even length; got ${hex.length}`), 'OTS_INVALID_ARGUMENT');
  }
  if (!HEX_RE.test(hex)) {
    throw coded(new Error('hex string contains non-hex characters'), 'OTS_INVALID_ARGUMENT');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

const HEX_TABLE = Array.from({ length: 256 }, (_, b) => b.toString(16).padStart(2, '0'));

/** Converts bytes into a lowercase hex string. */
export function bytesToHex(bytes: Uint8Array): string {
  let s = '';
  for (const byte of bytes) {
    s += HEX_TABLE[byte];
  }
  return s;
}

const encoder = new TextEncoder();
/** Text → UTF-8 bytes. */
export function textToBytes(text: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(text);
}

/** Byte equality in content-dependent time (not constant-time). */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/** Lexicographic byte order: <0, 0, >0. */
export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const min = Math.min(a.length, b.length);
  for (let i = 0; i < min; i++) {
    const d = a[i]! - b[i]!;
    if (d !== 0) return d;
  }
  return a.length - b.length;
}
