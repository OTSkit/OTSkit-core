# [1.1.0](https://github.com/OTSkit/OTSkit-core/compare/v1.0.0...v1.1.0) (2026-12-31)


### Bug Fixes

* **detached:** fromHash checks the file hash operation before the digest ([6b4e99a](https://github.com/OTSkit/OTSkit-core/commit/6b4e99ada0d916cc602d22d6d82b48c2ce24b983))
* **notary:** an unknown attestation tag that is not bytes is a TypeError ([c358907](https://github.com/OTSkit/OTSkit-core/commit/c3589074283858875907d2055a7b3ef65057749e))


### Features

* **timestamp:** writing and listing a tree cost what reading its bytes costs ([82248ee](https://github.com/OTSkit/OTSkit-core/commit/82248eebecc8774f2d0892a78cd668d2add488f2))


### Performance Improvements

* **ops:** append and prepend use their argument without copying it ([e39518f](https://github.com/OTSkit/OTSkit-core/commit/e39518f0915ac4434341b9b658e0d4f31c28c4a9))
* **timestamp:** a node merged with itself is walked without redoing its keys ([41e5878](https://github.com/OTSkit/OTSkit-core/commit/41e5878132057bac389f7ade4f196cc2216f2833))

# [1.0.0](https://github.com/OTSkit/OTSkit-core/compare/v0.2.0...v1.0.0) (2026-12-23)


### Bug Fixes

* a block height that is a symbol is refused with the range code ([74291d5](https://github.com/OTSkit/OTSkit-core/commit/74291d5088073f69f5a51e16a3dab93b6402eefb))
* a node that many paths reach is looked at once by hasBitcoinAttestation and equals ([f3cf21f](https://github.com/OTSkit/OTSkit-core/commit/f3cf21f83fa91a68c0e1cde0068e449f766d7dd0))
* a pending attestation with an empty URI is read, kept and written ([b0d75bb](https://github.com/OTSkit/OTSkit-core/commit/b0d75bb7a9f8ef00e727a69f601a8682fd0c0fa2))
* a reader only moves by whole bytes ([8403ed3](https://github.com/OTSkit/OTSkit-core/commit/8403ed35830534707cd67b56a8e052c074aeb025))
* a timestamp keeps its own copies of bytes, operations and attestations ([c47280e](https://github.com/OTSkit/OTSkit-core/commit/c47280edecdb792094b25b00a828b3b6863a9c67))
* a tree built in memory cannot loop, lose a branch or outgrow the depth limit ([651d8cf](https://github.com/OTSkit/OTSkit-core/commit/651d8cf58a17826dd563ee6ca1af4da73beac7cd))
* bytes of another realm are accepted and an operation tag cannot be written ([48b19a2](https://github.com/OTSkit/OTSkit-core/commit/48b19a281b26bf90e43921589d17cd7976c841eb))
* keep each attestation once per timestamp node ([99eafd2](https://github.com/OTSkit/OTSkit-core/commit/99eafd2472a39d0bb1922e0f23d9a6040f8d2a26))
* merge and makeMerkleTree finish or leave every timestamp as it was ([1d154b8](https://github.com/OTSkit/OTSkit-core/commit/1d154b8e726eccdfa8d232e7efb48fab50f30254))
* one read may spend 64 MiB, so crafted bytes no longer build a tree of gigabytes ([872533b](https://github.com/OTSkit/OTSkit-core/commit/872533b90a60b655efd31e50834ce1d93868b324))
* read and write the .ots major version as a single byte ([e6c3416](https://github.com/OTSkit/OTSkit-core/commit/e6c3416ab878d872b58ec9cb721043c6151bb1ec))
* reject a timestamp node that repeats an operation ([79daeac](https://github.com/OTSkit/OTSkit-core/commit/79daeac0b9850ee6b5e68c27b5e82e76b5e8717f))
* reject block heights above 2**32 - 1 ([65b0523](https://github.com/OTSkit/OTSkit-core/commit/65b052397f379b10f4ee19a68e5be90ff245c67a))
* reject unknown attestation payloads above 8192 bytes ([17c4718](https://github.com/OTSkit/OTSkit-core/commit/17c47183a0e2bddb9fc533a409d47765301dda3c))
* reverse and hexlify refuse an empty message ([43a6ff4](https://github.com/OTSkit/OTSkit-core/commit/43a6ff4e2ce1e8fe9e07f75f8a0bf0db819094fd))
* the types say what a consumer can rely on: Op is the eight operations, codes may grow, bytes out are never shared ([1d8ea17](https://github.com/OTSkit/OTSkit-core/commit/1d8ea17e1c4d2eb5fecdcd55997dc212be9e27c9))
* validate what enters through the public API ([bece964](https://github.com/OTSkit/OTSkit-core/commit/bece964956322cb323da0dabd53a33917882653a))
* verifyAgainstBlockheader refuses a block time above 32 bits ([0c4a879](https://github.com/OTSkit/OTSkit-core/commit/0c4a879ae65969d0fe1a601e39c574898635f553))
* verifyAgainstBlockheader takes the merkle root as nodes and explorers print it ([7332937](https://github.com/OTSkit/OTSkit-core/commit/733293759a89ec0b8a2bc6642ea74a0438991122))
* write sibling branches by tag, then raw argument bytes ([3c14d30](https://github.com/OTSkit/OTSkit-core/commit/3c14d30e70a78b613118ffa881ec418978f5f007))


### Features

* core no longer ships calendar lists or parseCalendarUri ([b5d93e3](https://github.com/OTSkit/OTSkit-core/commit/b5d93e3a7119cf6f3f1832d587271a3a29d88cdb))
* cut the public surface to what a 1.0 can keep ([05af78a](https://github.com/OTSkit/OTSkit-core/commit/05af78a9d7fd952c2f73c20251d3a6008c629f8c))
* every error carries a stable code and shares the OtsError base ([67d6de7](https://github.com/OTSkit/OTSkit-core/commit/67d6de71fe4fcfcc78f21192ca1972a1591fa1f8))
* publish one ESM build that import and require() both load ([589984e](https://github.com/OTSkit/OTSkit-core/commit/589984e0c172b383c0e14d5e884655496b4b7509))
* read and apply keccak256 operations (tag 0x67) ([58a143f](https://github.com/OTSkit/OTSkit-core/commit/58a143f1e659f0086c23565c82f80d843081e86b))
* remove Timestamp.directlyVerified ([208748f](https://github.com/OTSkit/OTSkit-core/commit/208748f9025062103942f8205fbfd135f5df1907))
* remove Timestamp.isTimestampComplete ([8b10cd2](https://github.com/OTSkit/OTSkit-core/commit/8b10cd24f276f066b1cf2f894d3baffc8047d6d1))
* remove Timestamp.verifyBitcoin and BlockHeaderProvider ([514f56e](https://github.com/OTSkit/OTSkit-core/commit/514f56eab5233e134a1964ed6c1be4465fc387de))
* require Node.js 22.12 or later ([96bb8e1](https://github.com/OTSkit/OTSkit-core/commit/96bb8e172fd8ecd3231aa3c5daf85ee9c77e6ece))
* tell bundlers that loading the package has no side effects ([423e9b8](https://github.com/OTSkit/OTSkit-core/commit/423e9b85ac21909fc87fa9e1b95dc22eaf4dface))


### Performance Improvements

* a document is hashed without a second copy of it and the writer copies whole blocks ([ca0cc8a](https://github.com/OTSkit/OTSkit-core/commit/ca0cc8ab8f43b2c89530da5e849b06de6a913609))
* check the minimal varuint form without re-encoding ([1c34ce5](https://github.com/OTSkit/OTSkit-core/commit/1c34ce526103d871e9567326041006b8eaf25453))
* keccak256 works on 32-bit words and takes 53 µs for 4096 bytes instead of 1.2 ms ([887e69b](https://github.com/OTSkit/OTSkit-core/commit/887e69b550ab9f805edac0285ff318b86e64ea83))


### BREAKING CHANGES

* a URI refused by `makePending()` or `addAttestation()` is no longer an
instance of `DeserializationError`; its code is still `OTS_INVALID_URI` and it is still an
`OtsError`. The declarations need TypeScript 5.7 or later. The type `Op` is a union of the
eight classes: an `interface` can no longer extend it.
* the following are no longer exported or no longer exist.

- StreamDeserializationContext / StreamSerializationContext. A bare tree (a
  calendar answer) is read with `Timestamp.deserialize(bytes, initialMsg)`,
  which refuses bytes left over, and written with `timestamp.serializeToBytes()`.
  `Timestamp.serialize(ctx)`, `DetachedTimestampFile.serialize(ctx)` and the
  `depth` argument of `Timestamp.deserialize` are gone.
- Op, OpBinary, OpUnary, CryptOp as values. `Op` and the new `FileHashOp` are
  types. `op.serialize`, `Op.deserialize`, `Op.deserializeFromTag`,
  `hashFile` and the `Op.MAX_*` statics are gone. A tree and a file refuse any
  operation that is not one of the eight of the format, also a subclass of one.
- deserializeAttestation, serializeAttestation, compareAttestations,
  attestationsEqual, verifyBitcoinAttestation (compare the heights yourself and
  call `verifyAgainstRawHeader`).
- hexToBytes, bytesToHex, textToBytes, bytesToText, bytesEqual, compareBytes,
  randBytes.
- Every error class except OtsError, DeserializationError and
  VerificationError: tell the rest apart by `error.code`. The codes
  OTS_NON_CANONICAL_VARUINT, OTS_INVALID_HEX and OTS_RANDOM_UNAVAILABLE are
  gone with what raised them.
- `DetachedTimestampFile.fromBytesWithHashOp`: `fromBytes` takes the options.
- A tree too deep to write, merge or walk still has the code OTS_TREE_TOO_DEEP
  but is no longer a DeserializationError; one too deep to read still is.
* `dist/index.cjs` and `dist/index.d.cts` are no longer
published. `require('@otskit/core')` keeps working on Node.js >= 22.12 and
returns the ES module namespace. Loaders with their own `require`
implementation must support loading ES modules: Jest in CommonJS mode needs
Node.js >= 24.9 and `--experimental-vm-modules`. TypeScript projects that
emit CommonJS need `module` `node20` or `nodenext` (`node16` was already
rejected).
* `read`, `readVarbytes` and `assertMagic` now throw on
arguments they used to coerce: a `TypeError` with code `OTS_INVALID_ARGUMENT`
for a value of the wrong type, a `RangeError` with code `OTS_OUT_OF_RANGE` for
a number that is not a safe integer >= 0 or for `minLen > maxLen`.
`read(2 ** 53)` is now `OTS_OUT_OF_RANGE` instead of `OTS_TRUNCATED_STREAM`,
and `readVarbytes(2, 5)` no longer reports the data as too short or too long.
* Timestamp.addExisting is removed; build shared trees with
makeMerkleTree. A tree with 256 operations in a row is no longer read
(python-opentimestamps already refused it), and trees deeper than 255 are
refused by serialize, merge, equals, allAttestations and allTips.
* `DetachedTimestampFile.fromHash` and the constructor throw
`WeakHashError` for SHA-1 and RIPEMD-160 unless given
`{ allowWeakHashForLegacyInterop: true }` as a third argument; reading such a
file is unchanged. `addAttestation` and `serializeAttestation` throw on an
attestation object whose fields are missing, of the wrong type, or disagree
with its `kind`. `new OpAppend(empty)` and `new OpPrepend(empty)` throw
`RangeError`. `makePending(nonString)` throws `TypeError`.
* Timestamp.verifyBitcoin() and the BlockHeaderProvider
type are removed. Walk the attestations and check each against the header
your own source gives for its height:

  for (const { msg, attestation } of timestamp.allAttestations()) {
    if (attestation.kind !== 'bitcoin') continue;
    const rawHeader = await getBlockHeader(attestation.height);
    try {
      return verifyAgainstRawHeader(msg, rawHeader); // block time
    } catch {
      // try the next attestation
    }
  }

Deciding that the header belongs to the best chain stays with the
application, as SECURITY.md states.
* Node.js 20 is no longer supported; the minimum is 22.12.0.
* Timestamp.directlyVerified() no longer exists. Walk the tree
with `branches` and `attestations`, which hand out the live nodes to merge
into. To keep the old result:

    const firstAttested = (t) =>
      t.attestations.length > 0 ? [t] : t.branches.flatMap((b) => firstAttested(b.stamp));
* parseCalendarUri, CALENDAR_ALLOWLIST,
TRUSTED_CALENDAR_DOMAINS, TRUSTED_CALENDAR_WHITELIST_PATTERNS,
DEFAULT_CALENDAR_URLS and DEFAULT_AGGREGATOR_URLS are removed. A
consumer that makes requests must keep its own list of servers and
compare the parsed host exactly, not by suffix.
* a field shorter than its minimum now throws
UndersizedDataError and a tree nested too deep throws TreeTooDeepError;
neither is an OversizedDataError any more (both remain
DeserializationError). randBytes with a negative length throws
RangeError instead of Error. Tell failures apart by `error.code`, not by
`error.message`.
* Timestamp.isTimestampComplete() no longer exists. To keep
the same answer, use
`timestamp.getAttestations().some((a) => a.kind === 'bitcoin' || a.kind === 'litecoin')`.
To ask only about Bitcoin, use `timestamp.hasBitcoinAttestation()`, which
is false for a proof that carries only a Litecoin attestation. Neither
checks the proof: `verifyBitcoin(provider)` does.
* ts.msg, op.arg and the attestation objects returned by a
Timestamp are copies: they are no longer identical between reads
(ts.msg !== ts.msg) nor to the object passed to addAttestation. Assigning to
a field of a returned attestation or branch, of a built-in operation or of a
DetachedTimestampFile now throws TypeError instead of changing the tree.
* verifyAgainstBlockheader expects the attestation message
unreversed. Callers that reversed it by hand must drop that reversal, and
callers that passed the merkle root in the byte order of the raw header must
pass it in display order or use verifyAgainstRawHeader.

# [0.2.0](https://github.com/OTSkit/OTSkit-core/compare/v0.1.7...v0.2.0) (2026-06-10)


### Features

* add canonical calendar module as single source of truth ([9dfc422](https://github.com/OTSkit/OTSkit-core/commit/9dfc422f538422e11d6abc209ae8380c0ca00484))

## [0.1.7](https://github.com/OTSkit/OTSkit-core/compare/v0.1.6...v0.1.7) (2026-06-07)


### Bug Fixes

* use contents:write permission for repository_dispatch token ([1ee0065](https://github.com/OTSkit/OTSkit-core/commit/1ee0065a154448b20deec1bb8eb5aa26302eccbb))

## [0.1.6](https://github.com/OTSkit/OTSkit-core/compare/v0.1.5...v0.1.6) (2026-06-07)


### Bug Fixes

* hardcode app client-id and guard dispatch on token availability ([760d1a6](https://github.com/OTSkit/OTSkit-core/commit/760d1a69d8757d00b5314c793b36502b9ab7a739))

## [0.1.5](https://github.com/OTSkit/OTSkit-core/compare/v0.1.4...v0.1.5) (2026-06-07)


### Bug Fixes

* add parseCalendarUri with HTTPS enforcement and allowlist (L1) ([f87673c](https://github.com/OTSkit/OTSkit-core/commit/f87673ca11a8697cdd5a706ac7c78ed562ab25ed))
* add strict mode to readVaruint to reject non-canonical overlong encodings ([8f48a68](https://github.com/OTSkit/OTSkit-core/commit/8f48a6862ffc9f783e009ec6d69245f12e49f2f4))
* add verifyAgainstRawHeader with explicit Bitcoin internal byte order (M4) ([5fb8e44](https://github.com/OTSkit/OTSkit-core/commit/5fb8e446608e7bdadee5a4cf5b7596fde70fb789))
* add verifyBitcoinAttestation to prevent backdating attack (M1) ([2476b57](https://github.com/OTSkit/OTSkit-core/commit/2476b577d43bc6eb29e2e660e9dd31354442d24a))
* block SHA-1/RIPEMD-160 in DetachedTimestampFile creation (M3) ([2cf05d6](https://github.com/OTSkit/OTSkit-core/commit/2cf05d6af22cc27c0d93b29cc1433cfaa221416e))
* make Timestamp.attestations immutable, add addAttestation() with validation (L2) ([73e5c23](https://github.com/OTSkit/OTSkit-core/commit/73e5c23cf9597c53b95643a597564b039c0f2f18)), closes [#attestations](https://github.com/OTSkit/OTSkit-core/issues/attestations)
* regenerate package-lock.json to match package.json version 0.1.4 ([c333f6d](https://github.com/OTSkit/OTSkit-core/commit/c333f6db21561130986814ee0a543633510d24e8))
* separate presence check from cryptographic verification (M2) ([7d5d44f](https://github.com/OTSkit/OTSkit-core/commit/7d5d44f1b37e4ed81d09ac45a52ac39b1aea7013))

## [0.1.4](https://github.com/OTSkit/OTSkit-core/compare/v0.1.3...v0.1.4) (2026-06-05)


### Bug Fixes

* add repository and homepage fields to package.json ([97a5761](https://github.com/OTSkit/OTSkit-core/commit/97a57613eb218f577d908195d6ad126c49c03461))

## [0.1.3](https://github.com/OTSkit/OTSkit-core/compare/v0.1.2...v0.1.3) (2026-06-05)


### Bug Fixes

* run build before semantic-release so dist/ is included in npm publish ([99e27ea](https://github.com/OTSkit/OTSkit-core/commit/99e27ead5bdd860350d254cfd300488666a14ce2))

## [0.1.2](https://github.com/OTSkit/OTSkit-core/compare/v0.1.1...v0.1.2) (2026-06-05)


### Bug Fixes

* add missing license field to package.json ([72bc735](https://github.com/OTSkit/OTSkit-core/commit/72bc7355a7ed68bf661f4430855fd5121b55df6d))
