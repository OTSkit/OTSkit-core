<p align="center">
  <img src="https://raw.githubusercontent.com/OTSkit/OTSkit-core/main/.github/assets/logo.png" alt="OTSkit Core" width="400" />
</p>

# @otskit/core

[![CI](https://github.com/OTSkit/OTSkit-core/actions/workflows/ci.yml/badge.svg)](https://github.com/OTSkit/OTSkit-core/actions/workflows/ci.yml)
[![CodeQL](https://github.com/OTSkit/OTSkit-core/actions/workflows/codeql.yml/badge.svg)](https://github.com/OTSkit/OTSkit-core/actions/workflows/codeql.yml)
[![npm version](https://img.shields.io/npm/v/@otskit/core.svg)](https://www.npmjs.com/package/@otskit/core)
[![npm downloads](https://img.shields.io/npm/dt/@otskit/core.svg)](https://www.npmjs.com/package/@otskit/core)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-blue.svg)](https://www.typescriptlang.org/)
[![Node ≥22.12](https://img.shields.io/badge/node-%3E%3D22.12-brightgreen)](https://nodejs.org)
[![Coverage](https://codecov.io/gh/OTSkit/OTSkit-core/branch/main/graph/badge.svg)](https://codecov.io/gh/OTSkit/OTSkit-core)
[![Quality Gate](https://sonarcloud.io/api/project_badges/measure?project=OTSkit_OTSkit-core&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=OTSkit_OTSkit-core)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

The OpenTimestamps proof format in TypeScript: read and write `.ots` files, build and merge
proof trees, and check their attestations against block headers. No runtime dependencies and
no network access.

The next generation of [`@alexalves87/opentimestamps`](https://www.npmjs.com/package/@alexalves87/opentimestamps), rewritten from the protocol.

> This is an independent implementation of the OpenTimestamps protocol. It is not affiliated with, endorsed by, or maintained by the OpenTimestamps project.

## What it does, and what it leaves to you

[OpenTimestamps](https://opentimestamps.org) proves that a file existed before a point in
time, by linking its hash to a block of a blockchain. The proof travels in a small `.ots` file.

`@otskit/core` is the part that needs no network:

- **Reads and writes** `.ots` files and the bare trees a calendar server answers with.
- **Builds** proof trees: operations, attestations, Merkle trees over many files, merging.
- **Checks** an attestation against a block header that your application supplies.

It does **not** contact calendar servers, so it cannot stamp a file or upgrade a pending proof
by itself, and it does not fetch block headers. For those, use
[`@otskit/client`](https://www.npmjs.com/package/@otskit/client), which is built on this
package, or bring your own network code.

## Installation

```bash
npm install @otskit/core
```

- Node.js ≥ 22.12 (tested on 22, 24 and 26). No runtime dependencies.
- One ESM build. `import` and `require()` both load it; see [Module format](#module-format).
- Coming from 0.x? Read the [migration guide](https://github.com/OTSkit/OTSkit-core/blob/main/MIGRATION.md).

## Examples

The examples use the [`hello-world.txt`](https://github.com/opentimestamps/opentimestamps-client/tree/master/examples)
example of the OpenTimestamps project and its proof. They are compiled and run on every
change, and the output shown is what they print.

### Read a proof

```ts
import { DetachedTimestampFile } from '@otskit/core';
import { readFileSync } from 'node:fs';

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

const proof = DetachedTimestampFile.deserialize(readFileSync('hello-world.txt.ots'));
console.log(`File hash: ${proof.fileHashOp.tagName} ${hex(proof.fileDigest())}`);

for (const { msg, attestation } of proof.timestamp.allAttestations()) {
  switch (attestation.kind) {
    case 'bitcoin':
    case 'litecoin':
      console.log(`Claims ${attestation.kind} block ${attestation.height}, merkle root ${hex(msg)} (internal byte order)`);
      break;
    case 'pending':
      console.log(`Pending at ${attestation.uri}`);
      break;
    default:
      console.log(`Attestation this version does not know, tag ${hex(attestation.tag)}`);
  }
}
```

```text
File hash: sha256 03ba204e50d126e4674c005e04d82e84c21366780af1f43bd54a37816b6ab340
Claims bitcoin block 358391, merkle root 007ee445d23ad061af4a36b809501fab1ac4f2d7e7a739817dd0cbb7ec661b8a (internal byte order)
```

Reading a proof verifies nothing: the attestation is a claim until you check it against the
block it names.

### Verify a proof

Three steps, and the library does the first and the last. The middle one is yours: getting
the header of the block from a source you trust.

```ts
import { DetachedTimestampFile, VerificationError, verifyAgainstBlockheader } from '@otskit/core';
import { readFileSync } from 'node:fs';

const content = readFileSync('hello-world.txt');
const proof = DetachedTimestampFile.deserialize(readFileSync('hello-world.txt.ots'));

// 1. The proof must be about this file: hash the whole content the way the proof did.
//    (`fileHashOp.call` would not do: an operation takes at most 4096 bytes.)
const digest = DetachedTimestampFile.fromBytes(proof.fileHashOp, content).fileDigest();
if (!Buffer.from(digest).equals(proof.fileDigest())) {
  throw new Error('This proof is for another file');
}

// 2. Block headers, by height, from your own node or an explorer you trust. These are the
//    `merkleroot` and `time` that `bitcoin-cli getblockheader` prints for block 358391.
const headers = new Map([
  [358391, { merkleroot: '8a1b66ecb7cbd07d8139a7e7d7f2c41aab1f5009b8364aaf61d03ad245e47e00', time: 1432827678 }],
]);

// 3. An attestation must lead to the merkle root of the block it names. One that does is
//    enough; one that does not says nothing about the others. The lowest block comes first:
//    it gives the earliest date.
const attested = proof.timestamp
  .allAttestations()
  .flatMap(({ msg, attestation }) => (attestation.kind === 'bitcoin' ? [{ msg, height: attestation.height }] : []))
  .sort((a, b) => a.height - b.height);
for (const { msg, height } of attested) {
  const header = headers.get(height);
  if (header === undefined) {
    console.log(`Bitcoin block ${height} was not checked: its header is missing`);
    continue;
  }
  try {
    const time = verifyAgainstBlockheader(msg, header);
    const day = new Date(time * 1000).toISOString().slice(0, 10);
    console.log(`Bitcoin block ${height} attests existence as of ${day} UTC`);
  } catch (error) {
    if (!(error instanceof VerificationError)) throw error;
    console.log(`Bitcoin block ${height} does not confirm this proof`);
  }
}
```

```text
Bitcoin block 358391 attests existence as of 2015-05-28 UTC
```

Only a line that says "attests existence" is a verification. If none is printed, this example verified
nothing: the proof may still be pending, be attested only on another chain, or name a block
whose header you did not supply. When several lines say it, the first gives the
earliest date; a block that "was not checked" above it might give an earlier one.
The time of a block is the one its miner declared. Bitcoin only requires it to be later than
the median of the eleven blocks before it and at most two hours ahead of the clock of the node
that receives it, so it dates a proof to the day, not to the second. That is why the example
prints the day, as the OpenTimestamps client does.
An old proof whose file was hashed with SHA-1 or RIPEMD-160 is refused at step 1 with
`OTS_WEAK_HASH`, unless you pass `{ allowWeakHashForLegacyInterop: true }` to `fromBytes`.
`verifyAgainstRawHeader` does the same with the 80 raw bytes of a header. Neither checks
proof of work or that the block is in the best chain: that is what trusting the source of the
header means. See [where the guarantee ends](https://github.com/OTSkit/OTSkit-core/blob/main/SECURITY.md#where-the-guarantee-ends).

### Build proofs for many files

One Merkle tree gives every file its own path to a single root, so one calendar request
covers them all. This example builds the tree and merges a calendar answer; the request
itself is not part of this package, so the answer is made up locally.

```ts
import { DetachedTimestampFile, OpAppend, OpSHA256, Timestamp, makeMerkleTree, makePending } from '@otskit/core';

const contents = ['first file', 'second file', 'third file'].map((text) => new TextEncoder().encode(text));
const files = contents.map((content) => DetachedTimestampFile.fromBytes(new OpSHA256(), content));

// The leaves are changed in place: each one gains the branches that lead to the root.
const root = makeMerkleTree(files.map((file) => file.timestamp));

// A client would now send `root.msg` to a calendar, which answers with a bare tree:
// operations on that message, ending in a pending attestation. A stand-in for that answer:
const calendar = new Timestamp(root.msg);
calendar
  .add(new OpAppend(Uint8Array.of(1, 2, 3)))
  .add(new OpSHA256())
  .addAttestation(makePending('https://calendar.example'));
const answer: Uint8Array = calendar.serializeToBytes();

// A bare tree does not carry the message it starts from, so reading it needs that message.
root.merge(Timestamp.deserialize(answer, root.msg));

for (const file of files) {
  const kinds = file.timestamp.getAttestations().map((attestation) => attestation.kind);
  console.log(`${file.serializeToBytes().length} bytes, attestations: ${kinds.join(', ')}`);
}
```

```text
176 bytes, attestations: pending
176 bytes, attestations: pending
141 bytes, attestations: pending
```

### Handle errors

```ts
import { DeserializationError, DetachedTimestampFile, OtsError } from '@otskit/core';

try {
  DetachedTimestampFile.deserialize(new TextEncoder().encode('This text is long enough, but it is not a proof'));
} catch (error) {
  if (!(error instanceof OtsError)) throw error;
  console.log(error.code, error instanceof DeserializationError);
}
```

```text
OTS_BAD_MAGIC true
```

## API

The complete, typed reference is the declaration file:
[`api/index.d.ts`](https://github.com/OTSkit/OTSkit-core/blob/main/api/index.d.ts) in the
repository, `dist/index.d.ts` in the installed package. Everything is imported from
`@otskit/core`; there are no subpaths.

Bytes are always `Uint8Array` (a Node.js `Buffer` is one; an `ArrayBuffer` or an array is
refused). One created in another realm, such as an iframe or a jsdom test sandbox, is accepted.
Bytes you pass in are copied, and bytes you get back are copies.

### `DetachedTimestampFile`

A `.ots` file: the hash of the stamped file and the proof tree. The object is frozen; its
`.timestamp` is a live tree that can grow.

| Member | Description |
|--------|-------------|
| `DetachedTimestampFile.deserialize(bytes)` | Read a `.ots` file |
| `DetachedTimestampFile.fromBytes(op, content, options?)` | Start a proof by hashing the content of a file |
| `DetachedTimestampFile.fromHash(op, digest, options?)` | Start a proof from a digest you already have |
| `new DetachedTimestampFile(op, timestamp, options?)` | Wrap an existing tree |
| `.serializeToBytes()` | The `.ots` file as bytes |
| `.fileDigest()` | The hash of the stamped file |
| `.fileHashOp` | The operation that hashed the file: a `FileHashOp` |
| `.timestamp` | The root `Timestamp` of the proof tree |
| `.equals(other)` | Same file hash and same tree |

`FileHashOp` is `OpSHA256`, `OpSHA1` or `OpRIPEMD160`. Reading a file accepts the three.
Creating a new proof with SHA-1 or RIPEMD-160 needs `options` (a `WeakHashOptions`) set to
`{ allowWeakHashForLegacyInterop: true }`.

### `Timestamp`

A node of the proof tree: a message, the attestations made directly on it, and branches.
Each `Branch` is `{ op, stamp }`: an operation applied to the message, and the node of the result.

| Member | Description |
|--------|-------------|
| `new Timestamp(msg)` | A node with no attestations and no branches |
| `Timestamp.deserialize(bytes, initialMsg)` | Read a bare tree, such as a calendar answer. The bytes do not include the message, so you supply it |
| `.serializeToBytes()` | The bare tree as bytes, without the message |
| `.msg` / `.getDigest()` | The message of this node |
| `.attestations` | The attestations on this node |
| `.branches` | The branches of this node |
| `.add(op)` | Apply an operation; returns the node of the result (the existing one if the branch is already there) |
| `.addAttestation(attestation)` | Add an attestation to this node. Validated; a repeated one is not added twice |
| `.merge(other)` | Take in the attestations and branches of another tree with the same message. If it fails, this tree is left as it was |
| `.allAttestations()` | Every `{ msg, attestation }` pair in the tree |
| `.getAttestations()` | Every attestation in the tree |
| `.hasBitcoinAttestation()` | Whether the tree holds a Bitcoin attestation. Presence only: it verifies nothing, and it is `false` for a Litecoin-only proof |
| `.allTips()` | The messages of the leaves |
| `.equals(other)` | Same message, attestations and branches, all the way down |

### Operations

The eight operations of the format, all immutable. `Op` is their common type, exported as a
type only: there is no base class to extend, and a tree refuses any other object.

| Class | Tag | Description |
|-------|-----|-------------|
| `OpSHA256` | `0x08` | SHA-256 |
| `OpSHA1` | `0x02` | SHA-1 |
| `OpRIPEMD160` | `0x03` | RIPEMD-160 |
| `OpKECCAK256` | `0x67` | Keccak-256 (the original, as in Ethereum; not SHA3-256). A tree operation only, not a file hash |
| `OpAppend(bytes)` | `0xf0` | Append 1 to 4096 bytes |
| `OpPrepend(bytes)` | `0xf1` | Prepend 1 to 4096 bytes |
| `OpReverse` | `0xf2` | Reverse the bytes |
| `OpHexlify` | `0xf3` | Encode as ASCII hex |

Every operation has `.tag`, `.tagName`, `.call(msg)` and `.equals(other)`; `OpAppend` and
`OpPrepend` also have `.arg`. Messages and results are limited to 4096 bytes.

The type `Op` is the union of the eight classes: after comparing `.tagName` or `.tag`, the
compiler knows which one it is, and a `switch` over them can be checked for completeness.

### Attestations

An `Attestation` is a plain object told apart by `kind`: `PendingAttestation`,
`BitcoinAttestation`, `LitecoinAttestation` or `UnknownAttestation`.

| Function | Description |
|----------|-------------|
| `makePending(uri)` | A claim that the calendar at `uri` has the message and will attest it later. Creating one contacts nobody and checks nothing |
| `makeBitcoin(height)` | A claim that the message is the merkle root of the Bitcoin block at `height`, until you verify it |
| `makeLitecoin(height)` | The same, on Litecoin |
| `makeUnknown(tag, payload)` | An attestation of a kind this version does not know, kept byte for byte |

### Merkle tree

| Function | Description |
|----------|-------------|
| `makeMerkleTree(timestamps)` | Join timestamps under one root and return it. The timestamps passed in gain the branches that lead to the root; if it fails, none of them changes |

### Verification

| Function | Description |
|----------|-------------|
| `verifyAgainstBlockheader(digest, header)` | Check the message of an attestation against a `BlockHeader`: `{ merkleroot, time }` as a node or an explorer prints them (hex in display order). Returns `time`: the time the miner declared, good to the day |
| `verifyAgainstRawHeader(digest, rawHeader)` | The same against the 80 raw bytes of a header. Returns its time |

Both throw `VerificationError` on any mismatch, and when the digest or the header is not
what they take. `digest` is the `msg` that
`allAttestations()` gives, untouched.

### Errors

The package exports three classes to catch by: `OtsError` (the base of all of them),
`DeserializationError` (the bytes are not a valid proof) and `VerificationError`. Everything
else is told apart by `error.code`, an `OtsErrorCode`. The code is the contract; `message` is
for people and may change in any release.

| Code | Meaning |
|------|---------|
| `OTS_MALFORMED_DATA` | The bytes break a rule of the format not listed below |
| `OTS_BAD_MAGIC` | The file does not start with the `.ots` header |
| `OTS_TRUNCATED_STREAM` | The bytes end too soon |
| `OTS_TRAILING_GARBAGE` | Bytes are left over after the proof |
| `OTS_UNSUPPORTED_VERSION` | The file declares a version other than 1 |
| `OTS_UNKNOWN_OPERATION` | An operation tag that is not one of the eight |
| `OTS_DATA_TOO_LONG` | A field is longer than the format allows |
| `OTS_DATA_TOO_SHORT` | A field is shorter than the format allows |
| `OTS_VARUINT_OVERFLOW` | A number in the file is too large |
| `OTS_INVALID_URI` | The URI of a pending attestation has forbidden characters or, when you create one, is longer than 1000 bytes (read from a file, a longer one is `OTS_DATA_TOO_LONG`) |
| `OTS_TREE_TOO_DEEP` | More than 255 operations in a row, in a file or in a tree in memory |
| `OTS_READ_BUDGET_EXCEEDED` | Reading the proof would take far more memory or work than its size accounts for |
| `OTS_OP_EXECUTION_FAILED` | An operation could not be applied: `OpReverse` and `OpHexlify` refuse an empty message |
| `OTS_MESSAGE_TOO_LONG` | The message is longer than the operation takes: 4096 bytes, or 2048 for `OpHexlify`, whose result is twice as long |
| `OTS_RESULT_TOO_LONG` | The result of an operation exceeds 4096 bytes |
| `OTS_VERIFICATION_FAILED` | The digest is not the merkle root of the header, or the digest or the header is not valid |
| `OTS_EMPTY_TIMESTAMP` | A node with no attestations and no branches cannot be written |
| `OTS_MERGE_FAILED` | The other value is not a `Timestamp`, or its message is not the same |
| `OTS_MERGE_BUDGET_EXCEEDED` | The merge would build far more than a read may: the other tree repeats shared nodes along millions of paths |
| `OTS_EXPANSION_BUDGET_EXCEEDED` | Writing or listing the tree would cost more than reading its bytes may: it repeats shared nodes along too many paths, or holds more than one read admits |
| `OTS_TIMESTAMP_CYCLE` | A branch would lead back to one of its own ancestors |
| `OTS_EMPTY_MERKLE_TREE` | `makeMerkleTree` got an empty list |
| `OTS_WEAK_HASH` | A new proof with SHA-1 or RIPEMD-160 without the explicit option |
| `OTS_INVALID_ARGUMENT` | An argument that is not what the function takes: usually the wrong type, also a message or a digest of the wrong length. Thrown as a native `TypeError` |
| `OTS_OUT_OF_RANGE` | A value outside what the function takes: a block height that is not an integer from 0 to 2³² − 1, an attestation tag that is not 8 bytes, an argument or a payload too long. Thrown as a native `RangeError` |
| `OTS_INTERNAL_ERROR` | A bug in this library. Thrown as a native `Error` |

The last three are not an `OtsError`: the first two report a wrong call, not a wrong file,
and the third a bug here. Read `.code` on whatever you catch.

## Behaviour to rely on

- **Writing is deterministic, reading is tolerant.** A proof written by another tool can come
  back with different bytes after reading and writing it here: same proof, canonical order
  and minimal number encoding. If you identify a `.ots` file by its hash, keep the original bytes.
- **Ethereum attestations.** The tag `30fe8087b5c7ead7` is read as an unknown attestation
  and its payload is kept byte for byte. python-opentimestamps 0.5.0 parses it as a block
  height, so for a proof carrying one it can write different bytes or refuse a payload that
  is accepted here.
- **Depth.** A path holds at most 255 operations in a row, when reading and when writing.
  `add` and `merge` on a node count from that node, not from the root it hangs from: a
  merge deep inside a proof can succeed and leave the proof over the limit, and then the
  proof refuses to be written with `OTS_TREE_TOO_DEEP`. Before merging what someone else
  sent into a proof you keep, try it on a copy read from the proof's bytes.
- **All or nothing.** `merge` and `makeMerkleTree` either finish or leave every timestamp
  as it was. A merge makes one node per path and may spend what one read may, so a tree
  that was read can always be merged.
- **Cost of reading.** One read may spend 64 MiB: the bytes of every message its operations
  take and give, plus 512 for each operation and attestation. A proof made by a real tool
  spends about forty times its size, so one of 1 MiB fits; bytes crafted to build a tree of
  gigabytes are refused with `OTS_READ_BUDGET_EXCEEDED`. python-opentimestamps has no such
  limit and reads them.
- **Shared nodes.** A node that several branches reach is written once per path, and
  `allAttestations()`, `getAttestations()` and `allTips()` list it once per path too: the
  same as the copy read back from those bytes. A batch that pairs a node with itself or
  with one of its own branches, round after round, doubles the paths each time.
- **Cost of writing and listing.** Writing a tree and those three listings are charged what
  reading the written bytes is charged, against the same 64 MiB. Over it they are refused
  with `OTS_EXPANSION_BUDGET_EXCEEDED` and give nothing, so whatever is written can be read
  back, and a tree that was read can always be written and listed. `hasBitcoinAttestation()`
  and `equals()` look at each node once and have no such limit.
- **Stability.** The exported names, their signatures and the meaning of each error code
  follow [semantic versioning](https://semver.org). A minor version may add error codes, and
  the type of `code` admits them, so keep a `default` branch when you switch on it. The eight
  operations and the four attestation kinds are the whole list for every 1.x version.
- **One copy.** `instanceof` works between `import` and `require()`. Two installed copies of
  the package are different classes; `error.code` works across them.

## Module format

The package is ESM only, and CommonJS code can still `require()` it:

| Consumer | Needs |
|----------|-------|
| ES modules | Nothing |
| Bundlers | A target of `es2020` or later: the build is ES2022 and uses BigInt literals |
| CommonJS on Node.js | Nothing (Node.js 22.12 prints an experimental warning until 22.13) |
| TypeScript | Version 5.7 or later: the bytes this package returns are declared as never being on shared memory, so they go into Web Crypto or a blob without a cast. The byte fields of an attestation are the exception: copy them first |
| TypeScript compiling to CommonJS | `module: "nodenext"` with TypeScript ≥ 5.8, or `module: "node20"` with ≥ 5.9. With `node16`, use `await import()` |
| Jest in CommonJS mode | Node.js ≥ 24.9 and `NODE_OPTIONS=--experimental-vm-modules` |

## Contributing

```bash
git clone https://github.com/OTSkit/OTSkit-core.git
cd OTSkit-core
npm ci
npm test            # the test suite
npm run coverage    # the suite with coverage (100 % required)
npm run typecheck && npm run lint && npm run format:check
npm run build && npm run api:check
```

`api:check` compares the built declarations with the approved copy in `api/index.d.ts`. A
change to the public API is made on purpose: `npm run api:update`, and review the diff.

Report bugs and ask questions in the [issue tracker](https://github.com/OTSkit/OTSkit-core/issues).

## Security

To report a vulnerability, follow the [security policy](https://github.com/OTSkit/OTSkit-core/blob/main/SECURITY.md). Do not open a public issue.

## Support

For bug reports and questions, open a [GitHub issue](https://github.com/OTSkit/OTSkit-core/issues). For commercial support or integration consulting, contact [alex@alexalves87.dev](mailto:alex@alexalves87.dev?subject=OTSkit%20integration).

## License

MIT © OTSkit — see [LICENSE](LICENSE).
