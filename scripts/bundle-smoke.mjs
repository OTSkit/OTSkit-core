// Bundles the built package the way an application does and checks what the bundler makes
// of `"sideEffects": false` in package.json. CI runs it after the build.
//
// That field is a promise: loading the package does nothing but define its exports, so a
// bundler may leave it out when nothing of it is used. A bundler obeys the promise even if it
// is false, so the second check runs a bundled, minified consumer and makes sure the parts
// that are set up while the module loads (error names, the operation table, the private link
// between Timestamp and the Merkle tree) still work.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));

async function bundle(contents) {
  const result = await build({
    stdin: { contents, resolveDir: root },
    bundle: true,
    minify: true,
    format: 'esm',
    write: false,
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

const unused = await bundle(`import '@otskit/core';`);
assert.equal(
  unused.length,
  (await bundle('')).length,
  'a package that is imported and not used leaves nothing in the bundle',
);

const consumer = await bundle(`
  import { DetachedTimestampFile, OpSHA256, Timestamp, makeMerkleTree, makeBitcoin } from '@otskit/core';
  let error;
  try {
    DetachedTimestampFile.deserialize(new Uint8Array(40));
  } catch (caught) {
    error = caught;
  }
  const op = Timestamp.deserialize(new Uint8Array([0x08, 0x00, 5, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 1, 1, 1]), new Uint8Array(32)).branches[0].op;
  const leaves = [new Timestamp(new Uint8Array(32)), new Timestamp(new Uint8Array(32).fill(1))];
  makeMerkleTree(leaves).addAttestation(makeBitcoin(5));
  export default {
    name: error.name,
    code: error.code,
    readsSha256: op instanceof OpSHA256,
    attestationsPerLeaf: leaves.map((leaf) => leaf.allAttestations().length),
  };
`);
const { default: seen } = await import(`data:text/javascript;base64,${Buffer.from(consumer).toString('base64')}`);
assert.deepEqual(
  seen,
  { name: 'BadMagicError', code: 'OTS_BAD_MAGIC', readsSha256: true, attestationsPerLeaf: [1, 1] },
  'a bundled and minified consumer keeps error names, the operation table and the Merkle cross-link',
);

console.log('bundle smoke ok');
