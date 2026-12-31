// Compiles TypeScript consumers against the packed package, the files npm would publish.
// CI runs it after the build.
//
// The package ships one ESM build with one declaration file. An ES module consumer imports
// it; a CommonJS consumer loads the same file with require(), which TypeScript accepts under
// `module: node20` and `module: nodenext`. Each consumer holds a valid use and a wrong one
// marked `@ts-expect-error`: if the types resolved to `any`, the wrong use would compile and
// the marker itself would be the error.
//
// Every TypeScript the README names compiles them, not only the one this package is built
// with: the oldest supported, and the first that accepts each way of loading the package
// from CommonJS.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
// The older compilers live in their own package with its own lockfile: installed next to the
// project's, each would replace its `tsc` command.
const older = join(root, 'scripts', 'types-smoke-compilers');
const tsc = (name) => join(name === 'typescript' ? root : older, 'node_modules', name, 'bin', 'tsc');

const consumers = {
  // CommonJS by extension. `import x = require()` is the typed form; a bare `require()` is `any`.
  'cjs.cts': `
    import core = require('@otskit/core');
    export function stampOf(file: core.DetachedTimestampFile): core.Timestamp {
      return file.timestamp;
    }
    export const code: core.OtsErrorCode = 'OTS_BAD_MAGIC';
    // @ts-expect-error the message of a timestamp is bytes, not text
    new core.Timestamp('not bytes');
  `,
  // ES module by extension. The Timestamp crosses to the CommonJS file and back: both sides
  // must see the same class, which has #private fields.
  'esm.mts': `
    import { DetachedTimestampFile, OpSHA256, type Timestamp } from '@otskit/core';
    import { stampOf } from './cjs.cjs';
    const stamp: Timestamp = stampOf(DetachedTimestampFile.fromHash(new OpSHA256(), new Uint8Array(32)));
    export const length: number = stamp.msg.length;
    // What a client does with a calendar answer: bytes in, a tree out, bytes back.
    const answer: Timestamp = (stamp.constructor as typeof Timestamp).deserialize(new Uint8Array(1), stamp.msg);
    export const bytes: Uint8Array = answer.serializeToBytes();
    // @ts-expect-error the message is read-only
    stamp.msg = new Uint8Array(1);
  `,
  // An ES module on its own: what the oldest supported TypeScript must compile, since it
  // refuses the CommonJS consumers under the Node.js modes.
  'alone.mts': `
    import { DetachedTimestampFile, OpSHA256 } from '@otskit/core';
    export const digest: ArrayBuffer = DetachedTimestampFile.fromHash(new OpSHA256(), new Uint8Array(32)).fileDigest().buffer;
    // @ts-expect-error a digest is bytes, not text
    DetachedTimestampFile.fromHash(new OpSHA256(), 'not bytes');
  `,
  // CommonJS because the consumer's package.json has no "type".
  'plain.ts': `
    import { Timestamp, OpPrepend, OpSHA256, OpKECCAK256, DetachedTimestampFile, DeserializationError } from '@otskit/core';
    import type { Op, FileHashOp, Branch, BitcoinAttestation, OtsError, OtsErrorCode } from '@otskit/core';
    export const stamp: Timestamp = new Timestamp(new Uint8Array(32));
    export const op: Op = new OpSHA256();
    export const fileHash: FileHashOp = new OpSHA256();
    export const ops: Op[] = stamp.branches.map((branch: Branch) => branch.op);
    export const caught = (e: unknown): boolean => e instanceof DeserializationError;
    // The name of an operation tells which of the eight it is, and the list is complete.
    export function byName({ op }: Branch): Uint8Array | number {
      switch (op.tagName) {
        case 'append':
        case 'prepend':
          return op.arg;
        case 'sha1':
        case 'ripemd160':
          return op.digestLength;
        case 'sha256': {
          const length: 32 = op.digestLength;
          return length;
        }
        case 'reverse':
        case 'hexlify':
        case 'keccak256':
          return op.tag;
        default:
          return op satisfies never;
      }
    }
    // So does its tag.
    export const byTag = (op: Op): Uint8Array | undefined => (op.tag === OpPrepend.TAG ? op.arg : undefined);
    // @ts-expect-error reverse takes no argument
    export const noArgument = (op: Op): unknown => (op.tagName === 'reverse' ? op.arg : undefined);
    // Bytes that come out are never on shared memory, so they go where an ArrayBuffer is asked
    // for (Web Crypto, Blob, fetch) without a cast.
    export function buffers(file: DetachedTimestampFile, append: Extract<Op, { tagName: 'append' }>): ArrayBuffer[] {
      return [
        file.serializeToBytes().buffer,
        file.fileDigest().buffer,
        file.timestamp.serializeToBytes().buffer,
        file.timestamp.msg.buffer,
        file.timestamp.getDigest().buffer,
        ...file.timestamp.allTips().map((tip) => tip.buffer),
        ...file.timestamp.allAttestations().map(({ msg }) => msg.buffer),
        append.arg.buffer,
        append.call(new Uint8Array(1)).buffer,
        file.fileHashOp.call(new Uint8Array(1)).buffer,
      ];
    }
    // Filtering the attestations of a tree: a predicate built on the row the API returns keeps
    // the height of the attestation and the kind of bytes of its message.
    type Row = ReturnType<Timestamp['allAttestations']>[number];
    const isBitcoin = (row: Row): row is Row & { attestation: BitcoinAttestation } => row.attestation.kind === 'bitcoin';
    export function lowest(tree: Timestamp): { height: number; root: ArrayBuffer } | undefined {
      const [first] = tree.allAttestations().filter(isBitcoin).sort((a, b) => a.attestation.height - b.attestation.height);
      return first && { height: first.attestation.height, root: first.msg.buffer };
    }
    // @ts-expect-error an attestation has a height only once its kind says so
    export const anyHeight = (row: Row): number => row.attestation.height;
    // A later version may add codes: one this version does not list is still a code.
    export const later: OtsErrorCode = 'OTS_ADDED_LATER';
    // @ts-expect-error every code starts with OTS_
    export const foreign: OtsErrorCode = 'ENOENT';
    export function known(error: OtsError | DeserializationError): boolean {
      switch (error.code) {
        case 'OTS_MALFORMED_DATA':
        case 'OTS_BAD_MAGIC':
        case 'OTS_TRUNCATED_STREAM':
        case 'OTS_DATA_TOO_LONG':
        case 'OTS_DATA_TOO_SHORT':
        case 'OTS_TREE_TOO_DEEP':
        case 'OTS_READ_BUDGET_EXCEEDED':
        case 'OTS_VARUINT_OVERFLOW':
        case 'OTS_TRAILING_GARBAGE':
        case 'OTS_UNKNOWN_OPERATION':
        case 'OTS_INVALID_URI':
        case 'OTS_UNSUPPORTED_VERSION':
        case 'OTS_OP_EXECUTION_FAILED':
        case 'OTS_MESSAGE_TOO_LONG':
        case 'OTS_RESULT_TOO_LONG':
        case 'OTS_VERIFICATION_FAILED':
        case 'OTS_EMPTY_TIMESTAMP':
        case 'OTS_MERGE_FAILED':
        case 'OTS_MERGE_BUDGET_EXCEEDED':
        case 'OTS_EXPANSION_BUDGET_EXCEEDED':
        case 'OTS_TIMESTAMP_CYCLE':
        case 'OTS_EMPTY_MERKLE_TREE':
        case 'OTS_WEAK_HASH':
        case 'OTS_INVALID_ARGUMENT':
        case 'OTS_OUT_OF_RANGE':
        case 'OTS_INTERNAL_ERROR':
          return true;
        default:
          // @ts-expect-error the codes of this version are not the whole list: keep a default branch
          return error.code satisfies never;
      }
    }
    // @ts-expect-error the depth counter is not an argument
    Timestamp.deserialize(new Uint8Array(1), new Uint8Array(32), 0);
    // @ts-expect-error a tree is written to bytes, not into a writer of the caller
    stamp.serialize({ writeByte() {}, writeBytes() {} });
    // @ts-expect-error Op is a type: there is no class to extend or build
    export const base: unknown = Op;
    // @ts-expect-error an object that looks like an operation is not one
    stamp.add({ tag: 8, tagName: 'sha256', digestLength: 32, call: (m: Uint8Array) => m, equals: () => false });
    // @ts-expect-error keccak256 is a tree operation, not a file hash
    DetachedTimestampFile.fromHash(new OpKECCAK256(), new Uint8Array(32));
    // @ts-expect-error the readers and writers are not exported
    import('@otskit/core').then((core) => core.StreamDeserializationContext);
    // @ts-expect-error only three error classes are exported; the rest are told apart by code
    import('@otskit/core').then((core) => core.BadMagicError);
    // @ts-expect-error the message of a timestamp is bytes, not text
    new Timestamp('not bytes');
  `,
};

const nodenext = { module: 'nodenext' };
const node20 = { module: 'node20' };
const bundler = { module: 'preserve', moduleResolution: 'bundler' };
const everything = Object.keys(consumers);

// The rows of "Requirements" in the README. `typescript` is the version in the lockfile.
const runs = [
  { compiler: 'typescript-5.7', mode: nodenext, files: ['alone.mts'] },
  { compiler: 'typescript-5.7', mode: bundler, files: everything },
  { compiler: 'typescript-5.8', mode: nodenext, files: everything },
  { compiler: 'typescript-5.9', mode: node20, files: everything },
  { compiler: 'typescript', mode: nodenext, files: everything },
  { compiler: 'typescript', mode: node20, files: everything },
  { compiler: 'typescript', mode: bundler, files: everything },
];

// Outside the repository, so nothing resolves through the working tree.
const dir = mkdtempSync(join(tmpdir(), 'otskit-core-types-'));
try {
  if (!existsSync(join(older, 'node_modules'))) {
    execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: older, stdio: 'ignore' });
  }
  execFileSync('npm', ['pack', '--pack-destination', dir], { cwd: root, stdio: 'ignore' });
  const [filename] = readdirSync(dir);
  const installed = join(dir, 'node_modules', '@otskit', 'core');
  mkdirSync(installed, { recursive: true });
  execFileSync('tar', ['-xzf', join(dir, filename), '-C', installed, '--strip-components=1']);

  writeFileSync(join(dir, 'package.json'), '{}');
  for (const [name, source] of Object.entries(consumers)) writeFileSync(join(dir, name), source);

  for (const { compiler, mode, files } of runs) {
    const compilerOptions = {
      ...mode,
      noEmit: true,
      strict: true,
      skipLibCheck: false,
      target: 'es2022',
      lib: ['es2022'],
      types: [],
    };
    writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions, files }));
    try {
      execFileSync(process.execPath, [tsc(compiler), '-p', dir], { encoding: 'utf8', stdio: 'pipe' });
    } catch (error) {
      // Any failure counts, also a compiler that dies without printing a diagnostic.
      assert.fail(`${compiler} with ${JSON.stringify(mode)}: ${error.message}\n${error.stdout}${error.stderr}`);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log('types smoke ok');
