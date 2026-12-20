import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as core from '../src/index.js';

describe('public surface of the package', () => {
  it('the package exports exactly these values and nothing else', () => {
    expect(Object.keys(core).sort()).toEqual([
      'DeserializationError',
      'DetachedTimestampFile',
      'OpAppend',
      'OpHexlify',
      'OpKECCAK256',
      'OpPrepend',
      'OpRIPEMD160',
      'OpReverse',
      'OpSHA1',
      'OpSHA256',
      'OtsError',
      'Timestamp',
      'VerificationError',
      'makeBitcoin',
      'makeLitecoin',
      'makeMerkleTree',
      'makePending',
      'makeUnknown',
      'verifyAgainstBlockheader',
      'verifyAgainstRawHeader',
    ]);
  });

  it('the approved declarations in api/index.d.ts export those same values', () => {
    const approved = readFileSync(new URL('../api/index.d.ts', import.meta.url), 'utf8');
    const values = /^export \{ (.+) \};$/m.exec(approved)?.[1]?.split(', ').sort();
    expect(values).toEqual(Object.keys(core).sort());
  });

  it('the build is checked against the approved declarations before anything is published', () => {
    const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
    expect(ci.indexOf('npm run api:check')).toBeGreaterThan(ci.indexOf('npm run build'));
    expect(ci.indexOf('npm run api:check')).toBeLessThan(ci.indexOf('semantic-release\n'));
  });
});
