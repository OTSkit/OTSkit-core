// src/coded.ts — internal, not exported from index.ts.
import type { OtsErrorCode } from './errors.js';

/**
 * Stamps a stable code on a native error. A wrong call stays a `TypeError` / `RangeError`, as
 * callers expect of any JavaScript API, and can still be told apart without reading its message.
 */
export function coded<E extends Error>(error: E, code: OtsErrorCode): E & { readonly code: OtsErrorCode } {
  return Object.assign(error, { code });
}
