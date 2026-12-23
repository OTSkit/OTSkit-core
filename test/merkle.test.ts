import { describe, it, expect } from 'vitest';
import { catSha256, makeMerkleTree } from '../src/merkle.js';
import { EmptyMerkleTreeError } from '../src/errors.js';
import { Timestamp } from '../src/timestamp.js';
import { OpAppend, OpPrepend, OpSHA256 } from '../src/ops.js';
import { makeBitcoin } from '../src/notary.js';
import { bytesToHex } from '../src/utils.js';

describe('catSha256', () => {
  it('la punta es SHA256(left.msg ++ right.msg)', () => {
    const left = new Timestamp(new Uint8Array([0x01]));
    const right = new Timestamp(new Uint8Array([0x02]));
    const tip = catSha256(left, right);
    const expected = new OpSHA256().call(new Uint8Array([0x01, 0x02]));
    expect(Array.from(tip.msg)).toEqual(Array.from(expected));
  });

  it('left and right share the same concatenation node', () => {
    const left = new Timestamp(new Uint8Array([0x01]));
    const right = new Timestamp(new Uint8Array([0x02]));
    catSha256(left, right);
    const leftConcat = left.branches[0]!.stamp;
    const rightConcat = right.branches[0]!.stamp;
    expect(leftConcat).toBe(rightConcat); // MISMO objeto (cross-link)
    expect(Array.from(leftConcat.msg)).toEqual([0x01, 0x02]);
  });

  it('left obtiene OpAppend(right.msg) y right obtiene OpPrepend(left.msg)', () => {
    const left = new Timestamp(new Uint8Array([0xaa]));
    const right = new Timestamp(new Uint8Array([0xbb]));
    catSha256(left, right);
    expect(left.branches[0]!.op).toBeInstanceOf(OpAppend);
    expect(Array.from((left.branches[0]!.op as OpAppend).arg)).toEqual([0xbb]);
    expect(right.branches[0]!.op).toBeInstanceOf(OpPrepend);
    expect(Array.from((right.branches[0]!.op as OpPrepend).arg)).toEqual([0xaa]);
  });

  it('una attestation en la punta completa ambas hojas', () => {
    const left = new Timestamp(new Uint8Array([0x01]));
    const right = new Timestamp(new Uint8Array([0x02]));
    const tip = catSha256(left, right);
    tip.addAttestation(makeBitcoin(5));
    expect(left.hasBitcoinAttestation()).toBe(true);
    expect(right.hasBitcoinAttestation()).toBe(true);
  });

  it('rechaza argumentos que no son Timestamp', () => {
    const t = new Timestamp(new Uint8Array([0x01]));
    // @ts-expect-error deliberately invalid input
    expect(() => catSha256(t, {})).toThrow(TypeError);
    // @ts-expect-error deliberately invalid input
    expect(() => catSha256({}, t)).toThrow(TypeError);
  });
});

describe('makeMerkleTree', () => {
  it('a single timestamp returns itself unmodified', () => {
    const a = new Timestamp(new Uint8Array([0x01]));
    const root = makeMerkleTree([a]);
    expect(root).toBe(a);
    expect(a.branches.length).toBe(0);
  });

  it('two timestamps → the root is SHA256(a ++ b)', () => {
    const a = new Timestamp(new Uint8Array([0x01]));
    const b = new Timestamp(new Uint8Array([0x02]));
    const root = makeMerkleTree([a, b]);
    expect(Array.from(root.msg)).toEqual(Array.from(new OpSHA256().call(new Uint8Array([0x01, 0x02]))));
  });

  it('MMR structure for 3 leaves: root = SHA256(SHA256(a ++ b) ++ c)', () => {
    const a = new Timestamp(new Uint8Array([0x0a]));
    const b = new Timestamp(new Uint8Array([0x0b]));
    const c = new Timestamp(new Uint8Array([0x0c]));
    const root = makeMerkleTree([a, b, c]);
    const ab = new OpSHA256().call(new Uint8Array([0x0a, 0x0b]));
    const abc = new OpSHA256().call(new Uint8Array([...ab, 0x0c]));
    expect(Array.from(root.msg)).toEqual(Array.from(abc));
  });

  // Roots of python-opentimestamps for leaves 00, 01, 02… ("manually calculated w/ pen-and-paper",
  // opentimestamps/tests/core/test_timestamp.py at 8c3dc6f): the expected value is not this library's.
  it.each([
    [1, '00'],
    [2, 'b413f47d13ee2fe6c845b2ee141af81de858df4ec549a58b7970bb96645bc8d2'],
    [3, 'e6aa639123d8aac95d13d365ec3779dade4b49c083a8fed97d7bfc0d89bb6a5e'],
    [4, '7699a4fdd6b8b6908a344f73b8f05c8e1400f7253f544602c442ff5c65504b24'],
    [5, 'aaa9609d0c949fee22c1c941a4432f32dc1c2de939e4af25207f0dc62df0dbd8'],
    [6, 'ebdb4245f648b7e77b60f4f8a99a6d0529d1d372f98f35478b3284f16da93c06'],
    [7, 'ba4603a311279dea32e8958bfb660c86237157bf79e6bfee857803e811d91b8f'],
  ])('%i one-byte leaves give the root the reference gives', (count, root) => {
    const leaves = Array.from({ length: count }, (_, i) => new Timestamp(Uint8Array.of(i)));
    expect(bytesToHex(makeMerkleTree(leaves).msg)).toBe(root);
  });

  it('one attestation at the root completes ALL leaves (5 leaves, odd case)', () => {
    const leaves = [0x01, 0x02, 0x03, 0x04, 0x05].map((b) => new Timestamp(new Uint8Array([b])));
    const root = makeMerkleTree(leaves);
    root.addAttestation(makeBitcoin(42));
    for (const leaf of leaves) {
      expect(leaf.hasBitcoinAttestation()).toBe(true);
    }
  });

  it('empty list → EmptyMerkleTreeError (B4)', () => {
    expect(() => makeMerkleTree([])).toThrow(EmptyMerkleTreeError);
  });

  it('elemento que no es Timestamp → TypeError (B5)', () => {
    const ok = new Timestamp(new Uint8Array([1]));
    // @ts-expect-error deliberately invalid input
    expect(() => makeMerkleTree([ok, {}])).toThrow(TypeError);
  });

  it('no reemplaza ni reordena el array de entrada', () => {
    const a = new Timestamp(new Uint8Array([1]));
    const b = new Timestamp(new Uint8Array([2]));
    const arr = [a, b];
    makeMerkleTree(arr);
    expect(arr.length).toBe(2);
    expect(arr[0]).toBe(a);
    expect(arr[1]).toBe(b);
  });
});
