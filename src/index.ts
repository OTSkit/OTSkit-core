// src/index.ts — the whole public surface of the package. Every name is listed: no `export *`.
// A change here is a change of the contract; `npm run api:check` compares the built
// declarations with the approved copy in `api/index.d.ts`.
export type { OtsErrorCode } from './errors.js';
export { OtsError, DeserializationError, VerificationError } from './errors.js';
import type { Op as OpClass } from './ops.js';
export type { FileHashOp } from './ops.js';
/** Any of the eight operations. A type only: there is no class to extend or to build. */
export type Op = OpClass;
export { OpAppend, OpPrepend, OpReverse, OpHexlify, OpSHA1, OpRIPEMD160, OpSHA256, OpKECCAK256 } from './ops.js';
export type {
  Attestation,
  PendingAttestation,
  BitcoinAttestation,
  LitecoinAttestation,
  UnknownAttestation,
  BlockHeader,
} from './notary.js';
export {
  makePending,
  makeBitcoin,
  makeLitecoin,
  makeUnknown,
  verifyAgainstBlockheader,
  verifyAgainstRawHeader,
} from './notary.js';
export type { Branch } from './timestamp.js';
export { Timestamp } from './timestamp.js';
export { makeMerkleTree } from './merkle.js';
export type { WeakHashOptions } from './detached-timestamp-file.js';
export { DetachedTimestampFile } from './detached-timestamp-file.js';
