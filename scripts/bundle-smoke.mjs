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
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));

async function bundle(contents, options = {}) {
  const result = await build({
    stdin: { contents, resolveDir: root },
    bundle: true,
    minify: true,
    format: 'esm',
    write: false,
    logLevel: 'silent',
    ...options,
  });
  // The first bundle below is warned that its only import is left out: that is the point of it.
  if (options.target)
    assert.deepEqual(
      result.warnings.map(({ text }) => text),
      [],
      'the target has all the package needs',
    );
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

// The way a page that ships as one file takes the package: a classic script for browsers of
// 2020, run here where nothing of Node.js exists (no Buffer, no process, no require). A
// warning fails the build: the package must not need more than that target has.
const page = await bundle(
  `
  import { DetachedTimestampFile, OpAppend, OpKECCAK256, OpSHA256, makeBitcoin, verifyAgainstRawHeader } from '@otskit/core';
  const file = DetachedTimestampFile.fromHash(new OpSHA256(), new Uint8Array(32).fill(1));
  file.timestamp.add(new OpAppend(new Uint8Array([7]))).add(new OpKECCAK256()).add(new OpSHA256()).addAttestation(makeBitcoin(4294967295));
  const [{ msg, attestation }] = DetachedTimestampFile.deserialize(file.serializeToBytes()).timestamp.allAttestations();
  const header = new Uint8Array(80);
  header.set(msg, 36);
  header[68] = 9;
  export default { height: attestation.height, msg: Array.from(msg, (b) => b.toString(16).padStart(2, '0')).join(''), time: verifyAgainstRawHeader(msg, header) };
`,
  { format: 'iife', globalName: 'seen', platform: 'browser', target: 'es2020' },
);
const context = { TextEncoder, TextDecoder };
runInNewContext(`${page}; this.result = JSON.stringify(seen.default);`, context);
assert.deepEqual(
  JSON.parse(context.result),
  // The message is SHA-256(Keccak-256(digest || 07)), computed with node:crypto and @noble/hashes.
  { height: 4294967295, msg: '536d7bb4eebaba47adcc94cf57c093f56e0f350aad6ba984825c458757c01433', time: 9 },
  'a classic script for browsers of 2020 reads, hashes and verifies without anything of Node.js',
);

console.log('bundle smoke ok');
