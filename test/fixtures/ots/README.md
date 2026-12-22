# Corpus of real `.ots` files

Timestamp files published as examples by the OpenTimestamps projects, copied without changes.
`test/ots-corpus.test.ts` reads every one of them. They are test data only: the npm package
ships `dist` and nothing from this folder.

## Where the files come from

| Folder | Repository | Commit | Files |
| --- | --- | --- | --- |
| `opentimestamps-client/` | <https://github.com/opentimestamps/opentimestamps-client> | `f3a9e92e4dcb89ed93396d71ec808b3290a438c4` | everything in `examples/`, `examples/sha1/` and `examples/invalid/` (17) |
| `java-opentimestamps/` | <https://github.com/opentimestamps/java-opentimestamps> | `81863915ea218354e9c84cae0c522b85d1dc9f91` | `examples/hello-world.txt.eth.ots`, the only one not in the client |
| `javascript-opentimestamps/` | <https://github.com/opentimestamps/javascript-opentimestamps> | `c07ba8be0dae4e8721a84f32820abf7b2547a6ce` | `examples/osdsp.txt.ots` and `examples/ripemd160/README.md.ots`, the only ones not in the client |

Acquired on 2026-12-19. `manifest.json` records the upstream path, the length and the SHA-256 of each file.

## Licence

The three repositories are licensed under the GNU Lesser General Public License, version 3 or
later. `LICENSE` in this folder is the licence file of those repositories (the same file in the
three). It applies to the `.ots` files here, not to the rest of this repository, which is MIT.

## Where the expected values come from

Never from this library:

- `manifest.json` is written by `generate-manifest.py` with
  [python-opentimestamps](https://github.com/opentimestamps/python-opentimestamps) at commit
  `8c3dc6fbdf6fcba054e78643e9df5eccd8c9fce4`: whether the file is valid, its file hash, every
  attestation with the message it commits to, and whether the reference writes the same bytes back
  (`exact`) or reorders them (`canonical`, with the hash of the bytes it writes in `canonicalSha256`).
  The `tag` and `payload` of an attestation this library reads as unknown are the ones the reference
  writes back, not the bytes of the file: for Ethereum, which the reference parses, they would not
  show padding nor the order of two siblings. That part of the contract is pinned with literal
  bytes in `test/timestamp.test.ts` ("Ethereum attestations").
- `headers.json` holds the 80-byte Bitcoin block headers of the attested heights, fetched from
  <https://blockstream.info/api> on 2026-12-19. The generator checks that each header hashes to its
  block hash, and takes from it whether the attested message is the merkle root (`blockTime`, or
  `null` when it is not, as in `bad-stamp.txt.ots`).

To add a file: copy it into the folder of its repository, add its block header to `headers.json`
if it has a Bitcoin attestation, and run the generator.

## What this corpus does not cover

Valid files do not exercise truncation, trailing bytes, size and depth limits, repeated operations
or duplicated attestations; those rules have their own tests. None of these files has sibling
`append` branches of different lengths, so the sibling order is covered by `test/timestamp.test.ts`.
