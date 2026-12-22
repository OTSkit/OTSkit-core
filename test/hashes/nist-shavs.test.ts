// The byte-oriented SHAVS response files of NIST, run whole: see test/fixtures/nist-shavs/README.md.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { sha1 } from '../../src/hashes/sha1.js';
import { sha256 } from '../../src/hashes/sha256.js';
import { bytesToHex, hexToBytes } from '../../src/utils.js';

const read = (name: string) => readFileSync(new URL(`../fixtures/nist-shavs/${name}`, import.meta.url), 'utf8');

/** The `Len`/`Msg`/`MD` triples of a ShortMsg or LongMsg file. A zero-length message is written `00`. */
function messages(name: string): { bytes: number; msg: Uint8Array; md: string }[] {
  return [...read(name).matchAll(/Len = (?<len>\d+)\r?\nMsg = (?<msg>[0-9a-f]+)\r?\nMD = (?<md>[0-9a-f]+)/g)].map(
    ({ groups }) => {
      const { len, msg, md } = groups as { len: string; msg: string; md: string };
      return { bytes: Number(len) / 8, msg: hexToBytes(len === '0' ? '' : msg), md };
    },
  );
}

describe.each([
  { name: 'SHA1', hash: sha1 },
  { name: 'SHA256', hash: sha256 },
])('$name against the NIST SHAVS vectors', ({ name, hash }) => {
  it.each([
    { file: `${name}ShortMsg.rsp`, count: 65 },
    { file: `${name}LongMsg.rsp`, count: 64 },
  ])('gives the digest of every message of $file', ({ file, count }) => {
    const vectors = messages(file);
    expect(vectors).toHaveLength(count);
    for (const { bytes, msg, md } of vectors) {
      expect(msg).toHaveLength(bytes);
      expect(bytesToHex(hash(msg)), `${bytes} bytes`).toBe(md);
    }
  });

  // SHAVS 6.4: each checkpoint is the last of 1000 digests, each of the three before it joined.
  it('reaches the 100 checkpoints of the Monte Carlo test', () => {
    const text = read(`${name}Monte.rsp`);
    const checkpoints = [...text.matchAll(/^MD = ([0-9a-f]+)/gm)].map((match) => match[1] as string);
    expect(checkpoints).toHaveLength(100);
    let seed = hexToBytes(/^Seed = ([0-9a-f]+)/m.exec(text)?.[1] ?? '');
    for (const [count, expected] of checkpoints.entries()) {
      let [a, b, c] = [seed, seed, seed];
      for (let i = 0; i < 1000; i++) {
        const joined = new Uint8Array(a.length * 3);
        joined.set(a);
        joined.set(b, a.length);
        joined.set(c, a.length * 2);
        [a, b, c] = [b, c, hash(joined)];
      }
      expect(bytesToHex(c), `COUNT = ${count}`).toBe(expected);
      seed = c;
    }
  });
});
