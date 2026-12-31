// test/errors-notary.test.ts
import { describe, it, expect } from 'vitest';
import { DeserializationError, InvalidUriError, VerificationError } from '../src/errors.js';

describe('attestation errors', () => {
  it('InvalidUriError is a DeserializationError', () => {
    const e = new InvalidUriError('bad uri');
    expect(e).toBeInstanceOf(DeserializationError);
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('InvalidUriError');
    expect(e.message).toBe('bad uri');
  });

  it('VerificationError is an Error but NOT a DeserializationError', () => {
    const e = new VerificationError('mismatch');
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(DeserializationError);
    expect(e.name).toBe('VerificationError');
  });
});
