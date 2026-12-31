// test/errors.test.ts
import { describe, it, expect } from 'vitest';
import {
  DeserializationError,
  BadMagicError,
  TruncatedStreamError,
  OversizedDataError,
  VaruintOverflowError,
  TrailingGarbageError,
} from '../src/errors.js';
import * as errors from '../src/errors.js';

describe('errors', () => {
  it('all of them extend DeserializationError and Error', () => {
    for (const Cls of [
      BadMagicError,
      TruncatedStreamError,
      OversizedDataError,
      VaruintOverflowError,
      TrailingGarbageError,
    ]) {
      const e = new Cls('boom');
      expect(e).toBeInstanceOf(Error);
      expect(e).toBeInstanceOf(DeserializationError);
      expect(e).toBeInstanceOf(Cls);
    }
  });

  it('keeps name and message', () => {
    const e = new BadMagicError('magic mismatch');
    expect(e.name).toBe('BadMagicError');
    expect(e.message).toBe('magic mismatch');
  });

  it('can be caught by its own class', () => {
    try {
      throw new TruncatedStreamError('eof');
    } catch (err) {
      expect(err).toBeInstanceOf(TruncatedStreamError);
    }
  });
});

// [class name, code, family]. Literals on purpose: the expected values do not come from the code.
const CLASSES = [
  ['DeserializationError', 'OTS_MALFORMED_DATA', 'OtsError'],
  ['BadMagicError', 'OTS_BAD_MAGIC', 'DeserializationError'],
  ['TruncatedStreamError', 'OTS_TRUNCATED_STREAM', 'DeserializationError'],
  ['OversizedDataError', 'OTS_DATA_TOO_LONG', 'DeserializationError'],
  ['UndersizedDataError', 'OTS_DATA_TOO_SHORT', 'DeserializationError'],
  ['TreeTooDeepError', 'OTS_TREE_TOO_DEEP', 'DeserializationError'],
  ['ReadBudgetError', 'OTS_READ_BUDGET_EXCEEDED', 'DeserializationError'],
  ['VaruintOverflowError', 'OTS_VARUINT_OVERFLOW', 'DeserializationError'],
  ['TrailingGarbageError', 'OTS_TRAILING_GARBAGE', 'DeserializationError'],
  ['UnknownOperationError', 'OTS_UNKNOWN_OPERATION', 'DeserializationError'],
  ['InvalidUriError', 'OTS_INVALID_URI', 'DeserializationError'],
  ['PendingUriError', 'OTS_INVALID_URI', 'OtsError'],
  ['UnsupportedVersionError', 'OTS_UNSUPPORTED_VERSION', 'DeserializationError'],
  ['OpExecutionError', 'OTS_OP_EXECUTION_FAILED', 'OtsError'],
  ['MessageTooLongError', 'OTS_MESSAGE_TOO_LONG', 'OpExecutionError'],
  ['ResultTooLongError', 'OTS_RESULT_TOO_LONG', 'OpExecutionError'],
  ['VerificationError', 'OTS_VERIFICATION_FAILED', 'OtsError'],
  ['EmptyTimestampError', 'OTS_EMPTY_TIMESTAMP', 'OtsError'],
  ['MergeError', 'OTS_MERGE_FAILED', 'OtsError'],
  ['MergeBudgetError', 'OTS_MERGE_BUDGET_EXCEEDED', 'OtsError'],
  ['ExpansionBudgetError', 'OTS_EXPANSION_BUDGET_EXCEEDED', 'OtsError'],
  ['TimestampTooDeepError', 'OTS_TREE_TOO_DEEP', 'OtsError'],
  ['TimestampCycleError', 'OTS_TIMESTAMP_CYCLE', 'OtsError'],
  ['EmptyMerkleTreeError', 'OTS_EMPTY_MERKLE_TREE', 'OtsError'],
  ['WeakHashError', 'OTS_WEAK_HASH', 'OtsError'],
] as const;

type ErrorClass = new (message: string, options?: ErrorOptions) => errors.OtsError;
const classOf = (name: string): ErrorClass => (errors as unknown as Record<string, ErrorClass>)[name]!;

describe('every error of the library carries a stable code', () => {
  it.each(CLASSES)('%s has the code %s and belongs to %s', (name, code, family) => {
    const e = new (classOf(name))('boom');
    expect(e.code).toBe(code);
    expect(e.name).toBe(name);
    expect(e.message).toBe('boom');
    expect(e).toBeInstanceOf(Error);
    expect(e).toBeInstanceOf(errors.OtsError);
    expect(e).toBeInstanceOf(classOf(family));
  });

  it.each(CLASSES)('%s keeps the error that caused it', (name) => {
    const cause = new Error('root');
    expect(new (classOf(name))('boom', { cause }).cause).toBe(cause);
  });

  it('two codes have a class for bytes being read and another for a value in memory; no other code is shared', () => {
    const sharing = (code: string) => CLASSES.filter(([, c]) => c === code).map(([name]) => name);
    expect(sharing('OTS_TREE_TOO_DEEP')).toEqual(['TreeTooDeepError', 'TimestampTooDeepError']);
    expect(sharing('OTS_INVALID_URI')).toEqual(['InvalidUriError', 'PendingUriError']);
    expect(new Set(CLASSES.map(([, code]) => code)).size).toBe(CLASSES.length - 2);
  });

  it('the table covers every exported error class', () => {
    const exported = Object.keys(errors)
      .filter((k) => k !== 'OtsError')
      .sort();
    expect(exported).toEqual(CLASSES.map(([name]) => name).sort());
  });

  it('the name does not come from the class name, which a minifier rewrites', () => {
    const Renamed = { x: class extends errors.BadMagicError {} }.x;
    Object.defineProperty(Renamed, 'name', { value: 'q' });
    expect(new Renamed('boom').name).toBe('BadMagicError');
  });

  it('families do not catch each other', () => {
    expect(new errors.VerificationError('x')).not.toBeInstanceOf(errors.DeserializationError);
    expect(new errors.MessageTooLongError('x')).not.toBeInstanceOf(errors.DeserializationError);
    expect(new errors.BadMagicError('x')).not.toBeInstanceOf(errors.OpExecutionError);
  });
});
