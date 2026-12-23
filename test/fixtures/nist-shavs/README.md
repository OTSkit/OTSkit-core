# NIST test vectors for SHA-1 and SHA-256

Response files of the Secure Hash Algorithm Validation System (SHAVS), for byte-oriented
implementations, copied without changes. `test/hashes/nist-shavs.test.ts` runs every one of
them. They are test data only: the npm package ships `dist` and nothing from this folder.

| File                                     | Messages                                                |
| ---------------------------------------- | ------------------------------------------------------- |
| `SHA1ShortMsg.rsp`, `SHA256ShortMsg.rsp` | 65 each, from 0 to 64 bytes                             |
| `SHA1LongMsg.rsp`, `SHA256LongMsg.rsp`   | 64 each, up to 6400 bytes                               |
| `SHA1Monte.rsp`, `SHA256Monte.rsp`       | a seed and 100 checkpoints of 1000 chained digests each |

## Where the files come from

<https://csrc.nist.gov/projects/cryptographic-algorithm-validation-program/secure-hashing>,
"SHA Test Vectors for Hashing Byte-Oriented Messages":
<https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Algorithm-Validation-Program/documents/shs/shabytetestvectors.zip>

Acquired on 2026-12-22. SHA-256 of the archive:
`929ef80b7b3418aca026643f6f248815913b60e01741a44bba9e118067f4c9b8`.

The Monte Carlo procedure is section 6.4 of the SHAVS document:
<https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Algorithm-Validation-Program/documents/shs/SHAVS.pdf>

NIST says of these files that they "can be used to informally verify the correctness of secure
hash algorithm implementations" and that using them "does not replace validation obtained
through the CAVP". Passing them is not a FIPS validation.

RIPEMD-160 and the original Keccak-256 have no NIST vectors: their tests use the vectors of
their authors and compare every length up to 4096 bytes with an independent implementation.
