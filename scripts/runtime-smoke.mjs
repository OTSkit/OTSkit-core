// Runs the built package on the Node.js that executes this file. CI calls it on
// the exact minimum version declared in package.json "engines".
//
// The package is loaded by its name, the way a consumer does, once with `import` and once
// with `require()`. Both must hand out the very same classes: the library relies on
// `instanceof` and on `#private` fields, so two copies in one process reject each other.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const viaImport = await import('@otskit/core');
const viaRequire = createRequire(import.meta.url)('@otskit/core');

const proof = new Uint8Array(
  readFileSync(new URL('../test/fixtures/ots/opentimestamps-client/hello-world.txt.ots', import.meta.url)),
);
const keccakOfEmpty = 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470';

const names = Object.keys(viaImport).sort();
assert.ok(names.length > 0, 'the package exports something');
assert.deepEqual(Object.keys(viaRequire).sort(), names, 'import and require() export the same names');
for (const name of names) {
  assert.equal(viaRequire[name], viaImport[name], `${name} is the same value through import and require()`);
}

const digest = new Uint8Array(32);
for (const [made, used, direction] of [
  [viaImport, viaRequire, 'import → require()'],
  [viaRequire, viaImport, 'require() → import'],
]) {
  const stamp = new made.Timestamp(digest);
  stamp.add(new used.OpSHA256()).addAttestation(used.makeBitcoin(5));
  const other = new used.Timestamp(digest);
  other.merge(stamp);
  assert.equal(other.allAttestations().length, 1, `${direction}: a merged attestation arrives`);
  assert.equal(other.equals(stamp), true, `${direction}: equal trees compare equal`);

  const file = used.DetachedTimestampFile.fromHash(new made.OpSHA256(), digest);
  assert.equal(file.timestamp instanceof made.Timestamp, true, `${direction}: a file accepts the other side's hash op`);

  const leaves = [new made.Timestamp(digest), new made.Timestamp(new Uint8Array(32).fill(1))];
  assert.equal(used.makeMerkleTree(leaves) instanceof made.Timestamp, true, `${direction}: a Merkle tree is built`);

  assert.throws(
    () => made.makeMerkleTree([]),
    (error) => error instanceof used.OtsError && error.code === 'OTS_EMPTY_MERKLE_TREE',
    `${direction}: an error is an instance of the other side's classes`,
  );
}

for (const [format, core] of [
  ['import', viaImport],
  ['require()', viaRequire],
]) {
  const file = core.DetachedTimestampFile.deserialize(proof);
  assert.deepEqual(file.serializeToBytes(), proof, `${format}: a real proof is read and written back unchanged`);
  assert.equal(file.timestamp.hasBitcoinAttestation(), true, `${format}: the Bitcoin attestation is found`);
  assert.equal(
    Buffer.from(new core.OpKECCAK256().call(new Uint8Array(0))).toString('hex'),
    keccakOfEmpty,
    `${format}: keccak256`,
  );
}
// The package has one door. A file inside it is not reachable by name.
for (const inside of ['@otskit/core/context', '@otskit/core/dist/index.js']) {
  await assert.rejects(import(inside), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' }, `${inside} is not importable`);
}
console.log(`Built package is one copy through import and require() on ${process.version}`);
