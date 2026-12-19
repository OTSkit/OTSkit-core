// src/index.ts
export * from './errors.js';
export * from './utils.js';
export { StreamDeserializationContext, StreamSerializationContext } from './context.js';
export {
  Op,
  OpBinary,
  OpUnary,
  CryptOp,
  OpAppend,
  OpPrepend,
  OpReverse,
  OpHexlify,
  OpSHA1,
  OpRIPEMD160,
  OpSHA256,
  OpKECCAK256,
} from './ops.js';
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
  deserializeAttestation,
  serializeAttestation,
  compareAttestations,
  attestationsEqual,
  verifyAgainstBlockheader,
  verifyAgainstRawHeader,
  verifyBitcoinAttestation,
  parseCalendarUri,
  CALENDAR_ALLOWLIST,
} from './notary.js';
export type { Branch, BlockHeaderProvider } from './timestamp.js';
export { Timestamp } from './timestamp.js';
export { makeMerkleTree } from './merkle.js';
export { DetachedTimestampFile } from './detached-timestamp-file.js';
export {
  TRUSTED_CALENDAR_DOMAINS,
  TRUSTED_CALENDAR_WHITELIST_PATTERNS,
  DEFAULT_CALENDAR_URLS,
  DEFAULT_AGGREGATOR_URLS,
} from './calendars.js';
