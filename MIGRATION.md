# Migrating from 0.2 to 1.0

1.0 is the first version with a stable API. The `.ots` format is the same, and the files
that real tools write are read as before; section 8 lists the unusual inputs that 0.2 treated
differently. What changes most is how you load the package and what it exports. The public API went from 58
exported values to 20. This guide is ordered by what you have to do. The code blocks are
compiled against the package on every change.

## What does not fail by itself

Most of what changed stops a TypeScript build or throws on the first call. These keep
running and give another result:

- `verifyAgainstBlockheader` with a digest or a merkle root that you reversed: a valid proof
  is reported as not verifying (section 4).
- `hasBitcoinAttestation()` in place of `isTimestampComplete()` does not count Litecoin, and
  nothing compares the height of a raw header for you (section 4).
- Writing into `timestamp.msg`, `fileDigest()` or `op.arg` no longer changes the tree, and
  `addAttestation` keeps one copy of an attestation the node already has (section 2).
- `Buffer.from(hex, 'hex')` in place of `hexToBytes` stops at the first invalid character
  (section 7).
- A file read and written back can have other bytes for the same proof (section 8).

In JavaScript without type checking, a removed method is only found when its line runs, and
a removed name taken from `require('@otskit/core')` is `undefined` until it is called. Check
the code once with `npx tsc --noEmit --allowJs --checkJs --types node` and your files, with
`typescript` and `@types/node` installed: it reports both. Do not let CI pass when the test
step fails.

## 1. Loading the package

| 0.2 | 1.0 |
|-----|-----|
| Node.js ≥ 20 | Node.js ≥ 22.12 |
| Two builds: `dist/index.js` (ESM) and `dist/index.cjs` (CommonJS) | One ESM build. `import` and `require()` load the same copy |

- CommonJS code keeps working with `require('@otskit/core')` on Node.js ≥ 22.12.
- TypeScript must be 5.7 or later.
- TypeScript compiling to CommonJS needs `module: "nodenext"` (TypeScript ≥ 5.8) or
  `module: "node20"` (≥ 5.9). With `node16`, use `await import('@otskit/core')`.
- Jest in CommonJS mode needs Node.js ≥ 24.9 and `NODE_OPTIONS=--experimental-vm-modules`.
- A bundler needs a target of `es2020` or later: the build is ES2022 and uses BigInt
  literals, which a bundler cannot rewrite for older browsers.
- A class from `import` and the same class from `require()` are now one class, so
  `instanceof` works across the two.

## 2. Reading and writing

The stream contexts are gone. Files and trees are read from bytes and written to bytes.

| 0.2 | 1.0 |
|-----|-----|
| `new StreamDeserializationContext(bytes)` + `Timestamp.deserialize(ctx, msg)` | `Timestamp.deserialize(bytes, msg)` |
| `timestamp.serialize(ctx)` + `ctx.getOutput()` | `timestamp.serializeToBytes()` |
| `DetachedTimestampFile.fromBytesWithHashOp(op, content, options)` | `DetachedTimestampFile.fromBytes(op, content, options)` |
| `op.hashFile(content)`: the hash of a whole file | `DetachedTimestampFile.fromBytes(op, content, options).fileDigest()` |

```ts
import { DetachedTimestampFile, OpSHA256, Timestamp, makePending } from '@otskit/core';

const file = DetachedTimestampFile.fromBytes(new OpSHA256(), new TextEncoder().encode('content'));
file.timestamp.addAttestation(makePending('https://calendar.example'));

// A bare tree, as a calendar answers with: write it, read it back, merge it.
const bytes: Uint8Array = file.timestamp.serializeToBytes();
file.timestamp.merge(Timestamp.deserialize(bytes, file.timestamp.msg));
```

- `Timestamp.deserialize` now requires the tree to take up the whole input: bytes left over
  are refused with `OTS_TRAILING_GARBAGE`.
- `fromHash`, `fromBytes` and the constructor refuse SHA-1 and RIPEMD-160 for a **new** proof
  unless you pass `{ allowWeakHashForLegacyInterop: true }`. In 0.2 `fromHash` did not check.
  Reading an existing file needs no option.
- `timestamp.msg`, `fileDigest()` and `op.arg` return copies, and the attestations a tree
  hands out are frozen copies. Code that wrote into them to change the tree must use `add`, `addAttestation` and
  `merge` instead.
- Inputs are validated. An attestation with a height out of range, a URI the format does not
  allow, or a tag that does not match its `kind` is refused when it is added, not when the
  file is read back. `OpAppend` and `OpPrepend` take 1 to 4096 bytes.
- `addAttestation` does not add an attestation the node already has; 0.2 kept every copy and
  wrote them all. A test that needs N attestations in one node must add N different ones.
- The messages a tree hands out are typed as bytes that are never on shared memory. A type
  predicate that names them as plain `Uint8Array` is wider than the row it filters, and
  TypeScript ≥ 5.9 refuses it (TS2677). Build the predicate on the row the API returns:

```ts
import type { BitcoinAttestation, Timestamp } from '@otskit/core';

type Row = ReturnType<Timestamp['allAttestations']>[number];

export const isBitcoin = (row: Row): row is Row & { attestation: BitcoinAttestation } =>
  row.attestation.kind === 'bitcoin';

export const heights = (timestamp: Timestamp): number[] =>
  timestamp
    .allAttestations()
    .filter(isBitcoin)
    .map(({ attestation }) => attestation.height);
```

## 3. Operations

`Op`, `OpBinary`, `OpUnary` and `CryptOp` are no longer exported as classes. `Op` and
`FileHashOp` are exported as types.

```ts
import { OpAppend, OpSHA256, Timestamp } from '@otskit/core';
import type { FileHashOp, Op } from '@otskit/core';

const fileHash: FileHashOp = new OpSHA256();
const steps: Op[] = [new OpAppend(Uint8Array.of(1)), fileHash];

const tip = steps.reduce((node, op) => node.add(op), new Timestamp(new Uint8Array(32)));
console.log(tip.msg.length, fileHash.tagName === 'sha256');
```

- `op instanceof Op` and `op instanceof CryptOp` → compare `op.tagName`, or use `instanceof`
  with the concrete class.
- Custom operations (subclasses of `Op`) are refused by a tree. The format has eight
  operations and the package exports the eight; `OpKECCAK256` is new.
- `op.serialize(ctx)` and `Op.deserialize(ctx)` are gone.
- `timestamp.addExisting(op, stamp)` is gone. `timestamp.add(op).merge(stamp)` does the same:
  `add` returns the node below `op`, and `merge` refuses a `stamp` that is for another message.
  This is how a proof is cut down to one path, for example to each Bitcoin attestation:

```ts
import { DetachedTimestampFile, Timestamp } from '@otskit/core';

/** Every path from `node` to one of its Bitcoin attestations, each as a new tree. */
export const bitcoinPaths = (node: Timestamp): Timestamp[] => [
  ...node.attestations.flatMap((attestation) => {
    if (attestation.kind !== 'bitcoin') return [];
    const path = new Timestamp(node.msg);
    path.addAttestation(attestation);
    return [path];
  }),
  ...node.branches.flatMap(({ op, stamp }) =>
    bitcoinPaths(stamp).map((below) => {
      const path = new Timestamp(node.msg);
      path.add(op).merge(below);
      return path;
    }),
  ),
];

/** One `.ots` file per Bitcoin attestation of `file`. */
export const pruned = (file: DetachedTimestampFile): Uint8Array[] =>
  bitcoinPaths(file.timestamp).map((path) => new DetachedTimestampFile(file.fileHashOp, path).serializeToBytes());
```

## 4. Verification

| 0.2 | 1.0 |
|-----|-----|
| `verifyAgainstBlockheader(reversedDigest, header)` | `verifyAgainstBlockheader(msg, header)`: pass the message untouched |
| `timestamp.verifyBitcoin(provider)`, `BlockHeaderProvider` | Walk `allAttestations()` and call a verifier yourself |
| `verifyBitcoinAttestation(digest, attestation, rawHeader, headerHeight)` | `verifyAgainstRawHeader(msg, rawHeader)`, with the header of the block at `attestation.height` |
| `timestamp.isTimestampComplete()` | `hasBitcoinAttestation()`, or the test below to count Litecoin too |
| `timestamp.directlyVerified()` | Walk `.branches` and `.attestations`: `firstAttested` below, or `withPending` to reach every pending attestation |

**`verifyAgainstBlockheader` changed meaning without changing its signature.** `merkleroot`
is the hex string as nodes and explorers print it, and the function reverses it. If you
reversed the digest, or the merkle root, before calling it, remove that: with the reversal, a
valid proof now fails.

**Nothing checks the height for you.** `verifyBitcoinAttestation` compared the attestation's
height with a number you passed in; a raw header carries no height. Fetch the header of the
block at `attestation.height` from a source you trust, as `verifyBitcoin` does below.

**The replacement of `verifyBitcoin` below does not throw.** The old method threw when the
first Bitcoin attestation did not verify, or when there was none. The function below tries
every one and returns `undefined` when none verifies: throw there if your code relied on it.
The time it returns is the one the miner declared, good to the day and not to the second; a
header whose `time` is above 2³² − 1 is now refused.

```ts
import { VerificationError, verifyAgainstRawHeader } from '@otskit/core';
import type { Timestamp } from '@otskit/core';

/** Replaces `verifyBitcoin`: the time of the first Bitcoin attestation that verifies. */
export async function verifyBitcoin(
  timestamp: Timestamp,
  rawHeaderAt: (height: number) => Promise<Uint8Array>,
): Promise<number | undefined> {
  for (const { msg, attestation } of timestamp.allAttestations()) {
    if (attestation.kind !== 'bitcoin') continue;
    try {
      return verifyAgainstRawHeader(msg, await rawHeaderAt(attestation.height));
    } catch (error) {
      if (!(error instanceof VerificationError)) throw error;
    }
  }
  return undefined;
}

/** Replaces `isTimestampComplete`, which also counted Litecoin. */
export const isComplete = (timestamp: Timestamp): boolean =>
  timestamp.getAttestations().some(({ kind }) => kind === 'bitcoin' || kind === 'litecoin');

/**
 * Replaces `directlyVerified`: the first nodes, from the root down, that hold an attestation.
 * Like the old method it stops there, so it never reaches a pending attestation that sits
 * below another attestation. To find every calendar still to ask, use `withPending`.
 */
export const firstAttested = (timestamp: Timestamp): Timestamp[] =>
  timestamp.attestations.length > 0 ? [timestamp] : timestamp.branches.flatMap(({ stamp }) => firstAttested(stamp));

/** Every node that holds a pending attestation, at any depth: `merge` the calendar's reply into it. */
export const withPending = (timestamp: Timestamp): Timestamp[] => [
  ...(timestamp.attestations.some(({ kind }) => kind === 'pending') ? [timestamp] : []),
  ...timestamp.branches.flatMap(({ stamp }) => withPending(stamp)),
];
```

## 5. Calendars

`parseCalendarUri`, `CALENDAR_ALLOWLIST`, `TRUSTED_CALENDAR_DOMAINS`,
`TRUSTED_CALENDAR_WHITELIST_PATTERNS`, `DEFAULT_CALENDAR_URLS` and `DEFAULT_AGGREGATOR_URLS`
are gone. This package does no network access, so which calendars to contact and which URIs
are safe is decided where the requests are made: in
[`@otskit/client`](https://www.npmjs.com/package/@otskit/client) or in your own code. Copy
the lists you used into your application.

## 6. Errors

Three classes are exported: `OtsError`, `DeserializationError` and `VerificationError`.
Every error now carries a stable `code`. Replace `instanceof` on the other classes with the code:

| 0.2 class | 1.0 `error.code` |
|-----------|------------------|
| `BadMagicError` | `OTS_BAD_MAGIC` |
| `TruncatedStreamError` | `OTS_TRUNCATED_STREAM` |
| `OversizedDataError` | `OTS_DATA_TOO_LONG`; below a minimum, `OTS_DATA_TOO_SHORT`; a tree too deep, `OTS_TREE_TOO_DEEP` |
| `VaruintOverflowError` | `OTS_VARUINT_OVERFLOW` |
| `TrailingGarbageError` | `OTS_TRAILING_GARBAGE` |
| `UnknownOperationError` | `OTS_UNKNOWN_OPERATION` |
| `InvalidUriError` | `OTS_INVALID_URI` |
| `UnsupportedVersionError` | `OTS_UNSUPPORTED_VERSION` |
| `OpExecutionError` | `OTS_OP_EXECUTION_FAILED` |
| `MessageTooLongError` | `OTS_MESSAGE_TOO_LONG` |
| `ResultTooLongError` | `OTS_RESULT_TOO_LONG` |
| `EmptyTimestampError` | `OTS_EMPTY_TIMESTAMP` |
| `MergeError` | `OTS_MERGE_FAILED` |
| `EmptyMerkleTreeError` | `OTS_EMPTY_MERKLE_TREE` |
| `WeakHashError` | `OTS_WEAK_HASH` |
| `NonCanonicalVaruintError` | Gone with the `strict` option of the stream reader, the only thing that raised it |

```ts
import { DetachedTimestampFile, OtsError } from '@otskit/core';

export function readProof(bytes: Uint8Array): DetachedTimestampFile | undefined {
  try {
    return DetachedTimestampFile.deserialize(bytes);
  } catch (error) {
    if (error instanceof OtsError && error.code === 'OTS_BAD_MAGIC') return undefined; // not a .ots file
    throw error;
  }
}
```

A wrong argument is still a native `TypeError` or `RangeError`, now with a `code`
(`OTS_INVALID_ARGUMENT`, `OTS_OUT_OF_RANGE`). Those are not an `OtsError`.

A URI that `makePending` or `addAttestation` refuses still has the code `OTS_INVALID_URI` and
is still an `OtsError`, but it is no longer a `DeserializationError`: that class now only
means bytes that could not be read as a proof.

## 7. Byte utilities

`hexToBytes`, `bytesToHex`, `textToBytes`, `bytesToText`, `bytesEqual`, `compareBytes` and
`randBytes` are gone. The platform has them:

| 0.2 | Platform |
|-----|----------|
| `bytesToHex(bytes)` | `Buffer.from(bytes).toString('hex')` |
| `hexToBytes(hex)` | `Uint8Array.from(Buffer.from(hex, 'hex'))`. It stops at the first invalid character instead of throwing: validate first |
| `textToBytes(text)` / `bytesToText(bytes)` | `new TextEncoder().encode(text)` / `new TextDecoder('utf-8', { fatal: true }).decode(bytes)` |
| `bytesEqual(a, b)` | `Buffer.from(a).equals(b)` |
| `compareBytes(a, b)` | `Buffer.compare(a, b)` |
| `randBytes(n)` | `crypto.getRandomValues(new Uint8Array(n))` |

`Buffer` is Node.js only. In a browser or a worker:

```ts
export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export function fromHex(hex: string): Uint8Array {
  if (!/^(?:[0-9a-fA-F]{2})*$/.test(hex)) throw new TypeError('not hexadecimal');
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));
}
```

`serializeAttestation`, `deserializeAttestation`, `compareAttestations` and
`attestationsEqual` are gone too: attestations are read and written as part of a tree.

## 8. Files that 0.2 read differently

- **A repeated operation in one node** is refused (`OTS_MALFORMED_DATA`); 0.2 kept the last
  branch silently. A repeated attestation is read once.
- **Depth**: at most 255 operations in a row; 0.2 accepted 256.
- **Block heights** above 2³² − 1 are refused.
- **The version byte** is one byte; 0.2 read it as a variable-length number.
- **`keccak256`** (tag `0x67`) is now understood; 0.2 refused files that used it.
- **Byte order when writing.** Branches are written in the order python-opentimestamps uses.
  A file with sibling `append` or `prepend` branches of different lengths may be written with
  different bytes than 0.2 wrote; both are valid and equal as proofs.
- **A pending attestation with an empty URI** is read; 0.2 refused the file.
- **Cost of reading.** A file crafted to build a tree of gigabytes is refused with
  `OTS_READ_BUDGET_EXCEEDED`; 0.2 read it. Files made by real tools are far below the limit.
- **Bare trees.** `reverse` or `hexlify` applied to an empty message is refused
  (`OTS_MALFORMED_DATA`); 0.2 read it. A `.ots` file never starts from an empty message.
