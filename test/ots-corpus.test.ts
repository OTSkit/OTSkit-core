import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DetachedTimestampFile } from '../src/detached-timestamp-file.js';
import { Timestamp } from '../src/timestamp.js';
import { verifyAgainstBlockheader, verifyAgainstRawHeader, type Attestation } from '../src/notary.js';
import { DeserializationError, VerificationError } from '../src/errors.js';
import { hexToBytes, bytesToHex } from '../src/utils.js';

// Real .ots files published by the OpenTimestamps projects (see fixtures/ots/README.md).
// Every expected value in manifest.json comes from python-opentimestamps and from raw
// Bitcoin block headers, never from this library.

interface ExpectedAttestation {
  kind: 'pending' | 'bitcoin' | 'litecoin' | 'unknown';
  msg: string;
  height?: number;
  blockTime?: number | null;
  uri?: string;
  tag?: string;
  payload?: string;
}

interface CorpusFile {
  path: string;
  bytes: number;
  sha256: string;
  valid: boolean;
  fileHashOp?: string;
  fileDigest?: string;
  roundtrip?: 'exact' | 'canonical';
  canonicalSha256?: string;
  attestations?: ExpectedAttestation[];
}

const fixture = (name: string) => new URL(`./fixtures/ots/${name}`, import.meta.url);
const manifest = JSON.parse(readFileSync(fixture('manifest.json'), 'utf8')) as { files: CorpusFile[] };
const headers = JSON.parse(readFileSync(fixture('headers.json'), 'utf8')) as Record<string, { header: string }>;

const read = (file: CorpusFile) => new Uint8Array(readFileSync(fixture(file.path)));

/** One line per attestation: what it is and the message it commits to. */
function describeAttestation(msg: Uint8Array, attestation: Attestation): string {
  const detail =
    attestation.kind === 'pending'
      ? attestation.uri
      : attestation.kind === 'unknown'
        ? `${bytesToHex(attestation.tag)}:${bytesToHex(attestation.payload)}`
        : String(attestation.height);
  return `${attestation.kind} ${detail} @ ${bytesToHex(msg)}`;
}

function describeExpected(expected: ExpectedAttestation): string {
  const detail =
    expected.kind === 'pending'
      ? expected.uri
      : expected.kind === 'unknown'
        ? `${expected.tag}:${expected.payload}`
        : String(expected.height);
  return `${expected.kind} ${detail} @ ${expected.msg}`;
}

const attestationsOf = (detached: DetachedTimestampFile) =>
  detached.timestamp
    .allAttestations()
    .map(({ msg, attestation }) => describeAttestation(msg, attestation))
    .sort();

const valid = manifest.files.filter((file) => file.valid);
const invalid = manifest.files.filter((file) => !file.valid);

describe('corpus of real .ots files', () => {
  it('holds the 17 readable and 3 invalid files of the manifest', () => {
    expect(valid.map((file) => file.path)).toHaveLength(17);
    expect(invalid.map((file) => file.path)).toHaveLength(3);
  });

  it.each(manifest.files)('$path is the file recorded in the manifest', (file) => {
    const raw = read(file);
    expect(raw.length).toBe(file.bytes);
    expect(createHash('sha256').update(raw).digest('hex')).toBe(file.sha256);
  });

  it.each(valid)('$path reads the file hash the reference reads', (file) => {
    const detached = DetachedTimestampFile.deserialize(read(file));
    expect(detached.fileHashOp.tagName).toBe(file.fileHashOp);
    expect(bytesToHex(detached.fileDigest())).toBe(file.fileDigest);
  });

  it.each(valid)('$path reaches every attestation with the message the reference computes', (file) => {
    const detached = DetachedTimestampFile.deserialize(read(file));
    expect(attestationsOf(detached)).toEqual(file.attestations!.map(describeExpected).sort());
  });

  it.each(valid.filter((file) => file.roundtrip === 'exact'))('$path is written back byte for byte', (file) => {
    const raw = read(file);
    expect(bytesToHex(DetachedTimestampFile.deserialize(raw).serializeToBytes())).toBe(bytesToHex(raw));
  });

  // An upgraded proof keeps its pending attestation and hangs the calendar's answer below it.
  it('different-blockchains.txt.ots keeps each calendar answer below the pending attestation it answers', () => {
    const file = valid.find((entry) => entry.path === 'opentimestamps-client/different-blockchains.txt.ots')!;
    const below: Record<string, string[]> = {};
    const walk = (stamp: Timestamp): void => {
      for (const attestation of stamp.attestations) {
        if (attestation.kind === 'pending') {
          below[attestation.uri] = stamp.branches.flatMap((branch) =>
            branch.stamp.getAttestations().map((found) => found.kind),
          );
        }
      }
      for (const branch of stamp.branches) walk(branch.stamp);
    };
    walk(DetachedTimestampFile.deserialize(read(file)).timestamp);
    expect(below).toEqual({
      'https://eth.ots.eternitywall.com': ['unknown'],
      'https://ots.eternitywall.it': ['bitcoin'],
    });
  });

  // Written by a library that did not sort sibling branches: the reference also reorders it,
  // and canonicalSha256 is the hash of the bytes the reference writes.
  it.each(valid.filter((file) => file.roundtrip === 'canonical'))(
    '$path is reordered once into a stable form that keeps every attestation',
    (file) => {
      const raw = read(file);
      const written = DetachedTimestampFile.deserialize(raw).serializeToBytes();
      const reread = DetachedTimestampFile.deserialize(written);
      expect(bytesToHex(written)).not.toBe(bytesToHex(raw));
      expect(createHash('sha256').update(written).digest('hex')).toBe(file.canonicalSha256);
      expect(bytesToHex(reread.serializeToBytes())).toBe(bytesToHex(written));
      expect(attestationsOf(reread)).toEqual(file.attestations!.map(describeExpected).sort());
    },
  );

  const bitcoin = valid.flatMap((file) =>
    file.attestations!.filter((expected) => expected.kind === 'bitcoin').map((expected) => ({ file, expected })),
  );

  /** The message this library computed for that row of the manifest: same height AND same message. */
  function messageOf(file: CorpusFile, expected: ExpectedAttestation): Uint8Array {
    const found = DetachedTimestampFile.deserialize(read(file))
      .timestamp.allAttestations()
      .find(
        ({ msg, attestation }) =>
          attestation.kind === 'bitcoin' && attestation.height === expected.height && bytesToHex(msg) === expected.msg,
      );
    return found!.msg;
  }

  function verify(file: CorpusFile, expected: ExpectedAttestation): number {
    return verifyAgainstRawHeader(messageOf(file, expected), hexToBytes(headers[String(expected.height)]!.header));
  }

  it.each(bitcoin.filter(({ expected }) => expected.blockTime !== null))(
    '$file.path verifies against the header of block $expected.height',
    ({ file, expected }) => {
      expect(verify(file, expected)).toBe(expected.blockTime);
    },
  );

  it.each(bitcoin.filter(({ expected }) => expected.blockTime === null))(
    '$file.path does not verify against the header of block $expected.height',
    ({ file, expected }) => {
      expect(() => verify(file, expected)).toThrow(VerificationError);
    },
  );

  /** The same check with what a node or explorer reports in JSON: display-order root and time. */
  function verifyJson(file: CorpusFile, expected: ExpectedAttestation): number {
    const header = hexToBytes(headers[String(expected.height)]!.header);
    const merkleroot = bytesToHex(header.slice(36, 68).reverse());
    const time = new DataView(header.buffer).getUint32(68, true);
    return verifyAgainstBlockheader(messageOf(file, expected), { merkleroot, time });
  }

  it.each(bitcoin.filter(({ expected }) => expected.blockTime !== null))(
    '$file.path verifies against the merkle root an explorer reports for block $expected.height',
    ({ file, expected }) => {
      expect(verifyJson(file, expected)).toBe(expected.blockTime);
    },
  );

  it.each(bitcoin.filter(({ expected }) => expected.blockTime === null))(
    '$file.path does not verify against the merkle root an explorer reports for block $expected.height',
    ({ file, expected }) => {
      expect(() => verifyJson(file, expected)).toThrow(VerificationError);
    },
  );

  // Each file is named after what is wrong with it: it must be refused for that, not for anything.
  const reasons: Record<string, { code: string; message: RegExp }> = {
    'opentimestamps-client/invalid/bad-major-version.ots': { code: 'OTS_UNSUPPORTED_VERSION', message: /version 255/ },
    'opentimestamps-client/invalid/exceeds-max-msg-length.ots': {
      code: 'OTS_MALFORMED_DATA',
      message: /4112 exceeds 4096/,
    },
    'opentimestamps-client/invalid/invalid-file-digest-type.ots': { code: 'OTS_MALFORMED_DATA', message: /file hash/ },
  };

  it.each(invalid)('$path is rejected for the reason in its name', (file) => {
    const reading = () => DetachedTimestampFile.deserialize(read(file));
    expect(reading).toThrow(DeserializationError);
    expect(reading).toThrow(expect.objectContaining({ code: reasons[file.path]!.code }));
    expect(reading).toThrow(reasons[file.path]!.message);
  });
});

// What an application does to keep one calendar's path: it rebuilds the proof, node by node,
// down to a single Bitcoin attestation. Only what the package exports is used.
describe('a proof pruned to one Bitcoin attestation', () => {
  interface Path {
    height: number;
    stamp: Timestamp;
  }

  /** Every path from `node` to one of its Bitcoin attestations, each as a new tree. */
  const paths = (node: Timestamp): Path[] => [
    ...node.attestations.flatMap((attestation) => {
      if (attestation.kind !== 'bitcoin') return [];
      const stamp = new Timestamp(node.msg);
      stamp.addAttestation(attestation);
      return [{ height: attestation.height, stamp }];
    }),
    ...node.branches.flatMap(({ op, stamp: below }) =>
      paths(below).map((path) => {
        const stamp = new Timestamp(node.msg);
        stamp.add(op).merge(path.stamp);
        return { height: path.height, stamp };
      }),
    ),
  ];

  const prune = (raw: Uint8Array) => {
    const file = DetachedTimestampFile.deserialize(raw);
    return paths(file.timestamp).map(({ height, stamp }) => ({
      height,
      bytes: new DetachedTimestampFile(file.fileHashOp, stamp, {
        allowWeakHashForLegacyInterop: file.fileHashOp.tagName !== 'sha256',
      }).serializeToBytes(),
    }));
  };

  const withBitcoin = valid.filter((file) => file.attestations!.some(({ kind }) => kind === 'bitcoin'));

  it.each(withBitcoin.filter((file) => file.attestations!.length === 1))(
    '$path has nothing else, so pruning it gives the file back byte for byte',
    (file) => {
      const raw = read(file);
      expect(prune(raw).map(({ bytes }) => bytesToHex(bytes))).toEqual([bytesToHex(raw)]);
    },
  );

  it.each(withBitcoin.filter((file) => file.attestations!.length > 1))(
    '$path keeps its digest and only the Bitcoin attestation, which still verifies',
    (file) => {
      const raw = read(file);
      const expected = file.attestations!.filter(({ kind }) => kind === 'bitcoin');
      const pruned = prune(raw);

      expect(pruned).toHaveLength(expected.length);
      for (const [index, { height, bytes }] of pruned.entries()) {
        const reread = DetachedTimestampFile.deserialize(bytes);
        expect(bytes.length).toBeLessThan(raw.length);
        expect(reread.fileHashOp.tagName).toBe(file.fileHashOp);
        expect(bytesToHex(reread.fileDigest())).toBe(file.fileDigest);
        expect(attestationsOf(reread)).toEqual([describeExpected(expected[index]!)]);
        const { msg } = reread.timestamp.allAttestations()[0]!;
        expect(verifyAgainstRawHeader(msg, hexToBytes(headers[String(height)]!.header))).toBe(
          expected[index]!.blockTime,
        );
      }
    },
  );

  it.each(withBitcoin)('$path: pruning what was pruned changes nothing, and the proof read stays whole', (file) => {
    const raw = read(file);
    const whole = DetachedTimestampFile.deserialize(raw);
    const before = bytesToHex(whole.serializeToBytes());

    for (const { bytes } of prune(raw)) {
      expect(prune(bytes).map((again) => bytesToHex(again.bytes))).toEqual([bytesToHex(bytes)]);
    }
    paths(whole.timestamp);
    expect(bytesToHex(whole.serializeToBytes())).toBe(before);
  });
});
