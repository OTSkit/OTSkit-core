// test/calendars.test.ts
import { describe, it, expect } from 'vitest';
import * as core from '../src/index.js';
import { DetachedTimestampFile, OpSHA256, makePending } from '../src/index.js';

describe('core keeps no list of calendars', () => {
  it.each([
    'parseCalendarUri',
    'CALENDAR_ALLOWLIST',
    'TRUSTED_CALENDAR_DOMAINS',
    'TRUSTED_CALENDAR_WHITELIST_PATTERNS',
    'DEFAULT_CALENDAR_URLS',
    'DEFAULT_AGGREGATOR_URLS',
  ])('%s is gone: which server to contact is decided by whoever opens the connection', (name) => {
    expect(name in core).toBe(false);
  });

  it('a proof naming a calendar nobody has heard of is read and written back byte for byte', () => {
    const uri = 'https://archive.example.org/calendar';
    const file = DetachedTimestampFile.fromHash(new OpSHA256(), new Uint8Array(32).fill(7));
    file.timestamp.addAttestation(makePending(uri));
    const bytes = file.serializeToBytes();

    const reread = DetachedTimestampFile.deserialize(bytes);

    expect(reread.timestamp.attestations.map((a) => a.kind === 'pending' && a.uri)).toEqual([uri]);
    expect(reread.serializeToBytes()).toEqual(bytes);
  });
});
