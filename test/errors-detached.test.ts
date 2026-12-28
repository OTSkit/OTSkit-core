import { describe, it, expect } from 'vitest';
import { DeserializationError, UnsupportedVersionError } from '../src/errors.js';

describe('detached file errors', () => {
  it('UnsupportedVersionError is a DeserializationError with its own name', () => {
    const e = new UnsupportedVersionError('version 2 not supported');
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(DeserializationError);
    expect(e.name).toBe('UnsupportedVersionError');
  });
});
