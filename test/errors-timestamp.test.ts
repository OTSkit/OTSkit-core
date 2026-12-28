// test/errors-timestamp.test.ts
import { describe, it, expect } from 'vitest';
import { EmptyTimestampError, MergeError } from '../src/errors.js';

describe('timestamp errors', () => {
  it('EmptyTimestampError is an Error with its own name', () => {
    const e = new EmptyTimestampError('empty');
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(EmptyTimestampError);
    expect(e.name).toBe('EmptyTimestampError');
  });

  it('MergeError is an Error with its own name', () => {
    const e = new MergeError('bad merge');
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(MergeError);
    expect(e.name).toBe('MergeError');
  });
});
