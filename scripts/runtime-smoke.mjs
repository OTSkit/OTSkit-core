// Runs the built package on the Node.js that executes this file. CI calls it on
// the exact minimum version declared in package.json "engines".
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as esm from '../dist/index.js';

const cjs = createRequire(import.meta.url)('../dist/index.cjs');
const proof = new Uint8Array(
  readFileSync(new URL('../test/fixtures/ots/opentimestamps-client/hello-world.txt.ots', import.meta.url)),
);
const keccakOfEmpty = 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470';

for (const [format, core] of [
  ['ESM', esm],
  ['CommonJS', cjs],
]) {
  const file = core.DetachedTimestampFile.deserialize(proof);
  assert.deepEqual(file.serializeToBytes(), proof, `${format}: a real proof is read and written back unchanged`);
  assert.equal(file.timestamp.hasBitcoinAttestation(), true, `${format}: the Bitcoin attestation is found`);
  assert.equal(
    Buffer.from(new core.OpKECCAK256().call(new Uint8Array(0))).toString('hex'),
    keccakOfEmpty,
    `${format}: keccak256`,
  );
  assert.equal(core.randBytes(8).length, 8, `${format}: secure random bytes`);
}
console.log(`Built package works in ESM and CommonJS on ${process.version}`);
