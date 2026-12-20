// src/notary.ts
import { coded } from './coded.js';
import { StreamDeserializationContext, StreamSerializationContext } from './context.js';
import { DeserializationError, InvalidUriError, VerificationError } from './errors.js';
import { bytesEqual, compareBytes, textToBytes, hexToBytes } from './utils.js';

const TAG_SIZE = 8;
const MAX_PAYLOAD_SIZE = 8192;
const MAX_URI_LENGTH = 1000;

const ALLOWED_URI_CHARS = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._/:');

const PENDING_TAG = new Uint8Array([0x83, 0xdf, 0xe3, 0x0d, 0x2e, 0xf9, 0x0c, 0x8e]);
const BITCOIN_TAG = new Uint8Array([0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01]);
const LITECOIN_TAG = new Uint8Array([0x06, 0x86, 0x9a, 0x0d, 0x73, 0xd7, 0x1b, 0x45]);

/** Commitment registered on a remote calendar; the URI is kept to complete it later. */
export interface PendingAttestation {
  readonly kind: 'pending';
  readonly tag: Uint8Array;
  /** Validated ASCII view of the URI. */
  readonly uri: string;
  /** Original URI bytes (canonical for serialization). */
  readonly uriBytes: Uint8Array;
}

/** The commitment is the merkleroot of the Bitcoin block header at this height. */
export interface BitcoinAttestation {
  readonly kind: 'bitcoin';
  readonly tag: Uint8Array;
  readonly height: number;
}

/** Same as Bitcoin, on the Litecoin chain. */
export interface LitecoinAttestation {
  readonly kind: 'litecoin';
  readonly tag: Uint8Array;
  readonly height: number;
}

/** Unrecognized tag; tag and payload are preserved opaquely for exact round-trips. */
export interface UnknownAttestation {
  readonly kind: 'unknown';
  readonly tag: Uint8Array;
  readonly payload: Uint8Array;
}

export type Attestation = PendingAttestation | BitcoinAttestation | LitecoinAttestation | UnknownAttestation;

/** Validates and decodes the bytes of a restricted ASCII URI. Throws when empty or on a disallowed byte. */
function decodeAndValidateUri(bytes: Uint8Array): string {
  if (bytes.length === 0) {
    throw new InvalidUriError('pending attestation URI is empty');
  }
  if (bytes.length > MAX_URI_LENGTH) {
    throw new InvalidUriError(`pending attestation URI exceeds ${MAX_URI_LENGTH} bytes`);
  }
  let uri = '';
  for (const byte of bytes) {
    const char = String.fromCharCode(byte);
    if (!ALLOWED_URI_CHARS.has(char)) {
      throw new InvalidUriError(
        `pending attestation URI contains invalid byte 0x${byte.toString(16).padStart(2, '0')}`,
      );
    }
    uri += char;
  }
  return uri;
}

/** Highest block height an attestation can carry, as in python-opentimestamps 0.5.0. */
const MAX_HEIGHT = 2 ** 32 - 1;

/** Reads the block height of a blockchain attestation. */
function readHeight(ctx: StreamDeserializationContext): number {
  const height = ctx.readVaruint();
  if (height > MAX_HEIGHT) {
    throw new DeserializationError(`block height too large; ${height} > ${MAX_HEIGHT}`);
  }
  return height;
}

function checkHeight(height: number): void {
  if (!Number.isInteger(height) || height < 0 || height > MAX_HEIGHT) {
    throw coded(
      new RangeError(`block height must be an integer from 0 to ${MAX_HEIGHT}; got ${height}`),
      'OTS_OUT_OF_RANGE',
    );
  }
}

/** The reader refuses a longer payload, so nothing longer is built or written. */
function checkPayloadSize(payload: Uint8Array): void {
  if (payload.length > MAX_PAYLOAD_SIZE) {
    throw coded(
      new RangeError(`attestation payload must be at most ${MAX_PAYLOAD_SIZE} bytes; got ${payload.length}`),
      'OTS_OUT_OF_RANGE',
    );
  }
}

/** Creates a PendingAttestation, validating the URI. `uriBytes` derive from `uri` (UTF-8/ASCII). */
export function makePending(uri: string): PendingAttestation {
  if (typeof uri !== 'string') {
    throw coded(new TypeError('pending attestation URI must be a string'), 'OTS_INVALID_ARGUMENT');
  }
  const uriBytes = textToBytes(uri);
  const validated = decodeAndValidateUri(uriBytes);
  return { kind: 'pending', tag: PENDING_TAG.slice(), uri: validated, uriBytes };
}

export function makeBitcoin(height: number): BitcoinAttestation {
  checkHeight(height);
  return { kind: 'bitcoin', tag: BITCOIN_TAG.slice(), height };
}

export function makeLitecoin(height: number): LitecoinAttestation {
  checkHeight(height);
  return { kind: 'litecoin', tag: LITECOIN_TAG.slice(), height };
}

export function makeUnknown(tag: Uint8Array, payload: Uint8Array): UnknownAttestation {
  if (!(tag instanceof Uint8Array) || tag.length !== TAG_SIZE) {
    throw coded(new RangeError('unknown attestation tag must be exactly 8 bytes'), 'OTS_OUT_OF_RANGE');
  }
  // Invariant `compareAttestations` relies on: a known tag never belongs to an
  // 'unknown'. Without this guard, comparing an unknown-with-known-tag against the
  // real known type would enter the wrong switch case and blow up.
  if (bytesEqual(tag, PENDING_TAG) || bytesEqual(tag, BITCOIN_TAG) || bytesEqual(tag, LITECOIN_TAG)) {
    throw coded(new RangeError('unknown attestation tag must not be a known attestation tag'), 'OTS_OUT_OF_RANGE');
  }
  if (!(payload instanceof Uint8Array)) {
    throw coded(new TypeError('unknown attestation payload must be a Uint8Array'), 'OTS_INVALID_ARGUMENT');
  }
  checkPayloadSize(payload);
  return { kind: 'unknown', tag: new Uint8Array(tag), payload: new Uint8Array(payload) };
}

/**
 * A frozen copy that shares no memory with `att`. A Timestamp keeps one of these
 * and hands out another, so no one outside can change what the tree holds.
 * @internal
 */
export function copyAttestation(att: Attestation): Attestation {
  const tag = new Uint8Array(att.tag);
  switch (att.kind) {
    case 'pending':
      return Object.freeze({ kind: att.kind, tag, uri: att.uri, uriBytes: new Uint8Array(att.uriBytes) });
    case 'bitcoin':
    case 'litecoin':
      return Object.freeze({ kind: att.kind, tag, height: att.height });
    case 'unknown':
      return Object.freeze({ kind: att.kind, tag, payload: new Uint8Array(att.payload) });
  }
}

/** The tag of a known kind is fixed: the reader tells kinds apart by these 8 bytes alone. */
function checkTag(tag: Uint8Array, expected: Uint8Array, kind: string): void {
  if (!(tag instanceof Uint8Array) || !bytesEqual(tag, expected)) {
    throw coded(new TypeError(`a ${kind} attestation must carry the ${kind} tag`), 'OTS_INVALID_ARGUMENT');
  }
}

/**
 * The single door for an attestation that comes from outside (a factory result or an
 * object written by hand): checks every field against what the reader accepts and
 * returns the frozen copy to keep. Refuses instead of repairing, so nothing is ever
 * written that cannot be read back, or that reads back as another kind.
 * @internal
 */
export function parseAttestation(att: Attestation): Attestation {
  if (att == null || typeof att !== 'object') {
    throw coded(new TypeError('an attestation must be an object'), 'OTS_INVALID_ARGUMENT');
  }
  switch (att.kind) {
    case 'pending': {
      checkTag(att.tag, PENDING_TAG, att.kind);
      if (!(att.uriBytes instanceof Uint8Array)) {
        throw coded(new TypeError('pending attestation uriBytes must be a Uint8Array'), 'OTS_INVALID_ARGUMENT');
      }
      if (decodeAndValidateUri(att.uriBytes) !== att.uri) {
        throw coded(new TypeError('pending attestation uri does not match its uriBytes'), 'OTS_INVALID_ARGUMENT');
      }
      break;
    }
    case 'bitcoin':
      checkTag(att.tag, BITCOIN_TAG, att.kind);
      checkHeight(att.height);
      break;
    case 'litecoin':
      checkTag(att.tag, LITECOIN_TAG, att.kind);
      checkHeight(att.height);
      break;
    case 'unknown':
      makeUnknown(att.tag, att.payload);
      break;
    default:
      throw coded(
        new TypeError(`unknown attestation kind '${String((att as { kind?: unknown }).kind)}'`),
        'OTS_INVALID_ARGUMENT',
      );
  }
  return copyAttestation(att);
}

/** Deserializes an attestation: `tag[8] + varbytes(payload)`, payload parsed in an isolated sub-context. */
export function deserializeAttestation(ctx: StreamDeserializationContext): Attestation {
  // `new Uint8Array(view)` and not `.slice()`: on a Node Buffer, slice() is a view of the input.
  const tag = new Uint8Array(ctx.read(TAG_SIZE));
  const payload = ctx.readVarbytes(MAX_PAYLOAD_SIZE);
  const payloadCtx = new StreamDeserializationContext(payload);

  let attestation: Attestation;
  if (bytesEqual(tag, PENDING_TAG)) {
    const uriBytes = new Uint8Array(payloadCtx.readVarbytes(MAX_URI_LENGTH));
    attestation = { kind: 'pending', tag, uri: decodeAndValidateUri(uriBytes), uriBytes };
  } else if (bytesEqual(tag, BITCOIN_TAG)) {
    attestation = { kind: 'bitcoin', tag, height: readHeight(payloadCtx) };
  } else if (bytesEqual(tag, LITECOIN_TAG)) {
    attestation = { kind: 'litecoin', tag, height: readHeight(payloadCtx) };
  } else {
    // Unknown tag: the whole payload is opaque; not parsed, no internal format required.
    return { kind: 'unknown', tag, payload: new Uint8Array(payload) };
  }

  // Known types: no leftover bytes allowed in the sub-context (fail-closed).
  payloadCtx.assertEof();
  return attestation;
}

/** Writes the inner payload (without the tag or the outer varbytes wrapper). */
function serializePayload(ctx: StreamSerializationContext, att: Attestation): void {
  switch (att.kind) {
    case 'pending':
      ctx.writeVarbytes(att.uriBytes);
      return;
    case 'bitcoin':
    case 'litecoin':
      ctx.writeVaruint(att.height);
      return;
    case 'unknown':
      ctx.writeBytes(att.payload);
      return;
  }
}

/**
 * Writes an attestation that already went through `parseAttestation` or the reader.
 * @internal
 */
export function writeAttestation(ctx: StreamSerializationContext, att: Attestation): void {
  const payloadCtx = new StreamSerializationContext();
  serializePayload(payloadCtx, att);
  ctx.writeBytes(att.tag);
  ctx.writeVarbytes(payloadCtx.getOutput());
}

/** Serializes an attestation: `tag[8] + varbytes(payload)`. One the reader would refuse is not written. */
export function serializeAttestation(ctx: StreamSerializationContext, att: Attestation): void {
  writeAttestation(ctx, parseAttestation(att));
}

/**
 * Total order of attestations: first by tag bytes; on equal tags, by content.
 * An equal tag implies the same `kind` (known tags are reserved, so an `unknown`
 * never matches a known tag), which makes the per-kind accesses safe.
 */
export function compareAttestations(a: Attestation, b: Attestation): number {
  const deltaTag = compareBytes(a.tag, b.tag);
  if (deltaTag !== 0) {
    return deltaTag;
  }
  switch (a.kind) {
    case 'pending':
      return compareBytes(a.uriBytes, (b as PendingAttestation).uriBytes);
    case 'bitcoin':
    case 'litecoin':
      return a.height - (b as BitcoinAttestation | LitecoinAttestation).height;
    case 'unknown':
      return compareBytes(a.payload, (b as UnknownAttestation).payload);
  }
}

/** Structural equality: same `kind`, same tag and same content. */
export function attestationsEqual(a: Attestation, b: Attestation): boolean {
  if (a.kind !== b.kind || !bytesEqual(a.tag, b.tag)) {
    return false;
  }
  switch (a.kind) {
    case 'pending':
      return bytesEqual(a.uriBytes, (b as PendingAttestation).uriBytes);
    case 'bitcoin':
    case 'litecoin':
      return a.height === (b as BitcoinAttestation | LitecoinAttestation).height;
    case 'unknown':
      return bytesEqual(a.payload, (b as UnknownAttestation).payload);
  }
}

const BLOCK_HEADER_SIZE = 80;
const MERKLEROOT_OFFSET = 36;
const MERKLEROOT_SIZE = 32;
const TIME_OFFSET = 68;
const TIME_SIZE = 4;

const MERKLEROOT_RE = /^[0-9a-fA-F]{64}$/;

/** Minimal block header needed to verify an attestation. */
export interface BlockHeader {
  /**
   * Merkle root as a 64-char hex string, in the display order of Bitcoin APIs: the
   * `merkleroot` of Bitcoin Core's `getblockheader`/`getblock`, the `merkle_root` of Esplora
   * and mempool.space. It is the REVERSE of bytes 36..68 of the raw header.
   */
  readonly merkleroot: string;
  /** Block timestamp (positive integer). */
  readonly time: number;
}

/** A verifier only ever fails with `VerificationError`, also when it is handed the wrong type. */
function checkDigest(digest: Uint8Array): void {
  if (!(digest instanceof Uint8Array) || digest.length !== MERKLEROOT_SIZE) {
    throw new VerificationError(
      `expected digest of ${MERKLEROOT_SIZE} bytes; got ${digest instanceof Uint8Array ? digest.length : 'non-Uint8Array'}`,
    );
  }
}

/**
 * Verifies a 32-byte digest against the merkle root of a raw block header (80 bytes).
 * The merkle root is extracted from bytes 36..68 in Bitcoin's INTERNAL byte order (the
 * same one the OTS protocol uses internally), which is the REVERSE of the display order
 * of Bitcoin APIs (block explorers, `getblock` RPC). Returns the block timestamp on success.
 */
export function verifyAgainstRawHeader(digest: Uint8Array, rawHeader: Uint8Array): number {
  checkDigest(digest);
  if (!(rawHeader instanceof Uint8Array) || rawHeader.length !== BLOCK_HEADER_SIZE) {
    throw new VerificationError(
      `expected raw block header of ${BLOCK_HEADER_SIZE} bytes; got ${rawHeader instanceof Uint8Array ? rawHeader.length : 'non-Uint8Array'}`,
    );
  }
  const merkleRootInternal = rawHeader.subarray(MERKLEROOT_OFFSET, MERKLEROOT_OFFSET + MERKLEROOT_SIZE);
  if (!bytesEqual(digest, merkleRootInternal)) {
    throw new VerificationError('digest does not match block merkleroot (internal byte order)');
  }
  const t = rawHeader.subarray(TIME_OFFSET, TIME_OFFSET + TIME_SIZE);
  const time = (t[0]! | (t[1]! << 8) | (t[2]! << 16) | (t[3]! << 24)) >>> 0;
  if (time === 0) {
    throw new VerificationError('block time is zero');
  }
  return time;
}

/**
 * Verifies a digest against a raw block header, additionally requiring the header
 * height to match the attestation's. Prevents the backdating attack where verification
 * runs against a different block than the one the attestation declares.
 */
export function verifyBitcoinAttestation(
  digest: Uint8Array,
  attestation: BitcoinAttestation,
  rawHeader: Uint8Array,
  headerHeight: number,
): number {
  if (attestation?.kind !== 'bitcoin') {
    throw new VerificationError('expected a bitcoin attestation');
  }
  if (headerHeight !== attestation.height) {
    throw new VerificationError(
      `header height ${headerHeight} does not match attestation height ${attestation.height}`,
    );
  }
  return verifyAgainstRawHeader(digest, rawHeader);
}

/**
 * Verifies a 32-byte digest against the merkle root of a block header as a node or block
 * explorer reports it in JSON. `digest` is the attestation message exactly as
 * `allAttestations()` returns it (internal byte order, the one `verifyAgainstRawHeader`
 * takes); `block.merkleroot` is the hex string in display order, and is reversed here.
 * Returns `block.time` on success; throws `VerificationError` on any mismatch.
 */
export function verifyAgainstBlockheader(digest: Uint8Array, block: BlockHeader): number {
  checkDigest(digest);
  if (block == null || typeof block.merkleroot !== 'string' || !MERKLEROOT_RE.test(block.merkleroot)) {
    throw new VerificationError('block merkleroot is not a 64-char hex string');
  }
  if (!Number.isInteger(block.time) || block.time <= 0) {
    throw new VerificationError('block time is not a positive integer');
  }
  if (!bytesEqual(digest, hexToBytes(block.merkleroot).reverse())) {
    throw new VerificationError('digest does not match block merkleroot');
  }
  return block.time;
}
