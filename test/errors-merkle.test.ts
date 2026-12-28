import { describe, it, expect } from 'vitest';
import { EmptyMerkleTreeError } from '../src/errors.js';

describe('merkle errors', () => {
  it('EmptyMerkleTreeError is an Error with its own name', () => {
    const e = new EmptyMerkleTreeError('empty');
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(EmptyMerkleTreeError);
    expect(e.name).toBe('EmptyMerkleTreeError');
  });
});
